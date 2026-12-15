// The person's encryption key; its public half is published on chain.
// Curators, observers and applicants all need one (ballots and Q&A are encrypted to it).
//
// Inside the Polkadot App (phone, desktop, dot.li) the key is derived from the user's wallet with the host's
// deriveEntropy (RFC-0007): the same wallet always gets the same key, on every reload and every device, so there
// is nothing to back up or lose. Page storage inside the host does not survive a reload, so a random key kept
// there would be lost. Outside a host (local dev) the key is random and kept in this browser's localStorage.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { deriveEntropy, getHostLocalStorage } from '@parity/product-sdk-host'
import { bytesToHex, keccak256 } from 'viem'
import { useAccount, insideHost } from '../lib/signer'
import { PRODUCT_ID } from '../config'
import { useEncKey, useWrite, fetchGrants } from '../lib/bounty'
import { useQuery } from '@tanstack/react-query'
import { CONTRACT } from '../config'
import { loadKeyPair, createKeyPair, importSeed, exportSeed, pubKeyHex, setGrants, type KeyPair } from '../lib/crypto'
import { Button, Card, ErrorText } from './ui'

interface KeyState {
  kp: KeyPair | null
  /** Local key exists and matches the one on chain. */
  ready: boolean
  onChain: `0x${string}` | undefined
  refresh: () => void
  /** Inside a host: 'pending' while the wallet derives the key, 'ok', or 'failed'. Outside a host: 'local'. */
  source: 'pending' | 'ok' | 'stored' | 'failed' | 'local'
  /** Why no key could be made (inside a host). */
  keyErr: string | null
  /** Changes when history grants for me arrive, so readers re-decrypt. */
  grants: number
  /** Inside a host: keep a key backup in the host's storage for this account and use it from now on. */
  restoreHost: (seed: string) => Promise<void>
}
const Ctx = createContext<KeyState>({ kp: null, ready: false, onChain: undefined, refresh: () => {}, source: 'local', keyErr: null, grants: 0, restoreHost: async () => {} })
export const useMyKey = () => useContext(Ctx)

export function KeyProvider({ children }: { children: ReactNode }) {
  const acct = useAccount()
  const [tick, setTick] = useState(0)
  const onChain = useEncKey(acct?.h160)
  const [source, setSource] = useState<KeyState['source']>(insideHost ? 'pending' : 'local')
  const [keyErr, setKeyErr] = useState<string | null>(null)
  useEffect(() => {
    if (!insideHost || !acct) return
    let live = true
    setSource('pending')
    void (async () => {
      const slot = `cvf:enc-seed:${acct.h160.toLowerCase()}`
      const store = await getHostLocalStorage().catch(() => null)
      // 1. A key this account already keeps in the Polkadot App's own storage (survives reloads) wins.
      const kept = store ? await store.readString(slot).catch(() => '') : ''
      if (/^0x[0-9a-f]{64}$/i.test(kept)) { importSeed(acct.h160, kept); return 'stored' as const }
      // 2. Otherwise derive it from the wallet (RFC-0007): the same on every device.
      const r = await deriveEntropy(new TextEncoder().encode(`${PRODUCT_ID}:encryption-key:v1`)).catch((e) => ({ ok: false as const, error: e }))
      if (r.ok) { importSeed(acct.h160, keccak256(bytesToHex(r.value))); return 'ok' as const }
      const why = String((r.error as { message?: string })?.message ?? r.error)
      console.warn('[cvf] key derivation failed', r.error)
      // 3. The wallet can't derive one: make a key and keep it in the Polkadot App's storage instead.
      if (!store) throw new Error(`${why}; and the Polkadot App's storage isn't available`)
      const seed = bytesToHex(crypto.getRandomValues(new Uint8Array(32)))
      await store.writeString(slot, seed)
      if ((await store.readString(slot)) !== seed) throw new Error(`${why}; and the Polkadot App didn't keep the key`)
      importSeed(acct.h160, seed)
      return 'stored' as const
    })().then((src) => { if (live) { setKeyErr(null); setSource(src); setTick((t) => t + 1) } },
      (e) => { if (live) { console.warn('[cvf] no encryption key', e); setKeyErr(String(e?.message ?? e)); setSource('failed') } })
    return () => { live = false }
  }, [acct?.h160]) // eslint-disable-line react-hooks/exhaustive-deps
  const kp = useMemo(() => (acct && source !== 'pending' ? loadKeyPair(acct.h160) : null), [acct, tick, source]) // eslint-disable-line react-hooks/exhaustive-deps
  const g = useQuery({
    queryKey: ['grants', acct?.h160],
    queryFn: async () => { const m = await fetchGrants(acct!.h160); setGrants(acct!.h160, m); return m.size },
    enabled: !!acct && !!CONTRACT, refetchInterval: 60_000,
  })
  const chainKey = onChain.data
  const ready = !!kp && !!chainKey && chainKey.toLowerCase() === pubKeyHex(kp).toLowerCase()
  const restoreHost = async (seed: string) => {
    if (!acct) return
    importSeed(acct.h160, seed) // validates the format
    const clean = (seed.trim().startsWith('0x') ? seed.trim() : `0x${seed.trim()}`).toLowerCase()
    const store = await getHostLocalStorage()
    if (!store) throw new Error("This app's storage isn't available here.")
    const slot = `cvf:enc-seed:${acct.h160.toLowerCase()}`
    await store.writeString(slot, clean)
    if ((await store.readString(slot)) !== clean) throw new Error("The app didn't keep the key; try again.")
    setSource('stored'); setTick((t) => t + 1)
  }
  return <Ctx.Provider value={{ kp, ready, onChain: chainKey, source, keyErr, grants: g.data ?? 0, restoreHost, refresh: () => { setTick((t) => t + 1); void onChain.refetch() } }}>{children}</Ctx.Provider>
}

/** A card that walks someone through creating / registering / restoring their key. */
export function KeySetup({ reason }: { reason: string }) {
  const acct = useAccount()
  const { kp, ready, onChain, refresh, source, keyErr, restoreHost } = useMyKey()
  const w = useWrite()
  const [backup, setBackup] = useState('')
  const [showBackup, setShowBackup] = useState(false)
  const [ack, setAck] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  if (!acct) return null
  const hasChainKey = !!onChain && !/^0x0*$/.test(onChain)

  const register = async (k: KeyPair) => {
    setErr(null)
    try { await w.mutateAsync({ fn: 'registerEncKey', args: [pubKeyHex(k)] }); refresh() } catch (e) { setErr(e) }
  }

  // Inside a host (the Polkadot App, or a browser via dot.li) the key comes from the wallet, or else is kept in the host's storage.
  if (insideHost) {
    if (ready) return (
      <div className="flex flex-wrap items-center gap-3 text-xs muted">
        <span>🔑 Encryption key active. {source === 'stored' ? 'It is stored only where you opened this app (the Polkadot App on this phone, or this browser), not in your wallet. Save the backup to use the panel anywhere else.' : 'It comes from your wallet, so it is the same on every device and survives reloads.'}</span>
        {source === 'stored' && <button className="underline" onClick={() => setShowBackup((s) => !s)}>{showBackup ? 'Hide backup' : 'Show key backup'}</button>}
        {source === 'stored' && showBackup && <code className="break-all rounded bg-[var(--surface-2)] px-2 py-1">{exportSeed(acct.h160)}</code>}
      </div>
    )
    if (source === 'pending') return <Card><p className="text-sm muted">Deriving your encryption key from your wallet…</p></Card>
    if (source === 'failed' || !kp) {
      return (
        <Card className="border-[var(--warning)]">
          <h3 className="font-semibold">Couldn't get your encryption key</h3>
          <p className="mt-1 text-sm muted">The Polkadot App didn't give this app a key. Make sure the app is up to date, then reload this page.</p>
          {keyErr && <p className="mt-2 break-all font-mono text-xs text-[var(--critical)]">{keyErr}</p>}
        </Card>
      )
    }
    if (!hasChainKey) {
      return (
        <Card className="border-[var(--warning)]">
          <h3 className="font-semibold">Publish your encryption key</h3>
          <p className="mt-1 text-sm muted">{reason} {source === 'stored' ? 'Your key is stored only where you opened this app (the Polkadot App on this phone, or this browser); save the backup afterwards.' : 'Your key comes from your wallet, so there is nothing to back up.'} Publishing puts its public half on chain so others can encrypt to you.</p>
          <Button className="mt-4" busy={w.isPending} onClick={() => register(kp)}>Publish my public key</Button>
          <ErrorText error={err} />
        </Card>
      )
    }
    return (
      <Card className="border-[var(--warning)]">
        <h3 className="font-semibold">Use your encryption key here</h3>
        <p className="mt-1 text-sm muted">
          Your account's registered key was set up somewhere else (another browser, phone or earlier version of the app), so
          it isn't here. Open the app where it works, choose <b>Show key backup</b>, and paste the backup below. It is then kept
          here too.
        </p>
        <div className="mt-4 flex gap-2">
          <input className="input font-mono text-xs" placeholder="Paste your key backup (0x… 64 hex characters)" value={backup} onChange={(e) => setBackup(e.target.value)} />
          <Button disabled={!backup.trim()} onClick={async () => {
            setErr(null)
            try {
              const k = importSeed(acct.h160, backup)
              if (pubKeyHex(k).toLowerCase() !== onChain!.toLowerCase()) throw new Error("That backup isn't the key registered for your account.")
              await restoreHost(backup); setBackup(''); refresh()
            } catch (e) { setErr(e) }
          }}>Restore</Button>
        </div>
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer muted">No backup? Replace the key instead</summary>
          <p className="mt-2 text-[var(--warning)]">
            Items encrypted to the old key (applicant details, Q&amp;A, notes, tallies of votes opened before the switch) stay
            unreadable to you, and you can't reveal votes on ballots that are already open. A curator can re-share past records
            with you afterwards.
          </p>
          <label className="mt-3 flex items-center gap-2">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            I understand older encrypted items stay unreadable to me
          </label>
          <Button className="mt-3" kind="ghost" disabled={!ack} busy={w.isPending} onClick={() => register(kp)}>Replace my key with this one</Button>
        </details>
        <ErrorText error={err} />
      </Card>
    )
  }

  if (ready) {
    return (
      <div className="flex flex-wrap items-center gap-3 text-xs muted">
        <span>🔑 Encryption key active.</span>
        <button className="underline" onClick={() => setShowBackup((s) => !s)}>{showBackup ? 'Hide backup' : 'Show key backup'}</button>
        {showBackup && <code className="break-all rounded bg-[var(--surface-2)] px-2 py-1">{exportSeed(acct.h160)}</code>}
      </div>
    )
  }

  const restore = () => { try { importSeed(acct.h160, backup); setBackup(''); setErr(null); refresh() } catch (e) { setErr(e) } }
  const restoreRow = (primary: boolean) => (
    <div className="mt-4 flex gap-2">
      <input className="input font-mono text-xs" placeholder="Paste your key backup (0x… 64 hex characters)" value={backup} onChange={(e) => setBackup(e.target.value)} />
      <Button kind={primary ? undefined : 'ghost'} disabled={!backup.trim()} onClick={restore}>Restore</Button>
    </div>
  )

  // A key is already registered for this account (set up in another browser or on another device):
  // restoring the backup is the right move; replacing the key is a deliberate, warned fallback.
  if (hasChainKey && !(kp && ready)) {
    return (
      <Card className="border-[var(--warning)]">
        <h3 className="font-semibold">Use your encryption key in this browser</h3>
        <p className="mt-1 text-sm muted">
          {kp
            ? 'The key in this browser is not the one registered for your account.'
            : 'Your account already has a key, set up in another browser or on your phone.'}{' '}
          Open the app where you set it up, choose <b>Show key backup</b> in the curator workspace, and paste the backup here.
        </p>
        {restoreRow(true)}
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer muted">Lost the backup? Replace your key</summary>
          <p className="mt-2 text-[var(--warning)]">
            A new key makes everything already encrypted to your old key unreadable for you: applicant details, Q&amp;A, draft
            notes, and the tallies of votes opened before the change. Votes still open stay sealed to the old key, so you could
            not reveal them. Only do this if the old key is really gone.
          </p>
          <label className="mt-2 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            I understand older encrypted items become unreadable to me
          </label>
          <div className="mt-2">
            {kp
              ? <Button kind="danger" disabled={!ack} busy={w.isPending} onClick={() => void register(kp)}>Replace with this browser's key</Button>
              : <Button kind="danger" disabled={!ack} onClick={() => { createKeyPair(acct.h160); refresh() }}>Create a new key instead</Button>}
          </div>
        </details>
        <ErrorText error={err} />
      </Card>
    )
  }

  return (
    <Card className="border-[var(--warning)]">
      <h3 className="font-semibold">Set up your encryption key</h3>
      <p className="mt-1 text-sm muted">{reason} The key stays in this browser; only its public half goes on chain. Save the backup somewhere safe: it is the only way to read past messages and reveal your votes on another device.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {!kp && <Button onClick={() => { createKeyPair(acct.h160); refresh() }}>Create a key</Button>}
        {kp && <Button busy={w.isPending} onClick={() => register(kp)}>Publish my public key</Button>}
      </div>
      {!kp && restoreRow(false)}
      <ErrorText error={err} />
    </Card>
  )
}
