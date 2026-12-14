// A panel's standing with the bounty's curators: the badge, the banner on panels that aren't official, and the
// Governance card with the roster the curators published on the bounty's chain, the panel's copy of it, and the
// calls their multisig signs to publish a roster (or withdraw) and to copy it onto the panel.
import { useMemo, useState } from 'react'
import { isAddress } from 'viem'
import {
  useEndorsement, standingOf, authorityFor, authorityClient, writersOf, speaksFor, rosterDiff, short, PANEL_CHAIN,
  type Standing, type PanelFacts, type Resolution,
} from '../lib/endorse'
import { directoryAbi } from '../lib/abi'
import { prepareControllerCall, prepareReviveCall, polkadotJsUrl, DEVNET_RPC, type PreparedCall } from '../lib/devnet'
import { accountBytes, bytesToSs58, toHex } from '../lib/multisig'
import { bountyConfig, type BountyTarget } from '../config'
import type { ControllerState, SeatRequest } from '../lib/bounty'
import { AddressBox } from './AccountMenu'
import { Button, Card, ErrorText, StatusChip, type Status } from './ui'
import { Ext } from './funds'

const LOOK: Record<Standing['state'], { status: Status; label: string }> = {
  official: { status: 'good', label: 'Official panel' },
  'out-of-sync': { status: 'warning', label: 'Official · copy out of date' },
  elsewhere: { status: 'neutral', label: 'Not official' },
  withdrawn: { status: 'neutral', label: 'Roster withdrawn' },
  lapsed: { status: 'warning', label: 'No longer official' },
  never: { status: 'neutral', label: 'Not official' },
  unknown: { status: 'neutral', label: 'Roster not checked' },
}

const ZERO32 = `0x${'0'.repeat(64)}` as `0x${string}`

export function useStanding(panel: `0x${string}` | undefined, facts: PanelFacts, target: BountyTarget | undefined) {
  const extra = facts.controllerAccount ? [bytesToSs58(accountBytes(facts.controllerAccount), 42)] : []
  const q = useEndorsement(target, extra)
  const standing = panel ? standingOf(panel, facts, q.data, q.error) : undefined
  return { standing, res: q.data, query: q }
}

export function EndorsementBadge({ standing }: { standing?: Standing }) {
  if (!standing) return null
  return <span title={standing.detail}><StatusChip status={LOOK[standing.state].status}>{LOOK[standing.state].label}</StatusChip></span>
}

/** Shown on every page of a panel that isn't the bounty's official one, or whose copy of the roster is out of date. */
export function EndorsementBanner({ standing }: { standing?: Standing }) {
  if (!standing || standing.state === 'official' || standing.state === 'unknown') return null
  const sync = standing.state === 'out-of-sync'
  return (
    <div className={`mb-4 rounded-lg border px-4 py-3 text-sm ${sync || standing.state === 'lapsed' ? 'border-[var(--warning)]' : 'border-[var(--line)]'}`}>
      <b>{sync ? "This panel's copy of the curators is out of date." : "This isn't the bounty's official panel."}</b>{' '}
      <span className="muted">{standing.detail}</span>
      {!sync && <span className="muted"> It isn't listed on the dashboard until the bounty's curators name it on the bounty's chain.</span>}
    </div>
  )
}

/** How the signers use a prepared call, by chain. */
export function PreparedCallBox({ p, chain, how }: { p: PreparedCall; chain: string; how: React.ReactNode }) {
  return (
    <div className="mt-3 space-y-2 rounded-lg bg-[var(--surface-2)] p-3 text-sm">
      {p.ok ? <StatusChip status="good">Dry run from the signing account: succeeds</StatusChip> : <StatusChip status="critical">Dry run fails: {p.error}</StatusChip>}
      <AddressBox label={`Call data (Revive.call on ${chain})`} value={p.callData} />
      <AddressBox label="Call hash" value={p.callHash} />
      <p className="text-xs muted">Max weight for as_multi: ref_time {p.weight.ref_time.toString()}, proof_size {p.weight.proof_size.toString()}. {how}</p>
    </div>
  )
}

const devnetHow = (
  <>Each signer approves with their own signatory key: in <Ext href={polkadotJsUrl()}>Polkadot.js Apps</Ext> (connected to {DEVNET_RPC}),
    Developer → Extrinsics → multisig.asMulti with this call data; the last approval executes it. Approvals collected so far show under the controller.</>
)

/** The Governance page's card: the roster on the bounty's chain, this panel's copy, and the tools. */
export function RosterCard({ panel, ctrl, copy, seats, target }: {
  panel: `0x${string}`; ctrl?: ControllerState; copy: `0x${string}`[]; seats: SeatRequest[]; target: BountyTarget
}) {
  const { standing, res, query } = useStanding(panel, { controllerAccount: ctrl?.account, curators: copy }, target)
  const A = authorityFor(target)
  const K = bountyConfig(target)
  const cur = res?.current
  const named = cur?.panel === panel.toLowerCase()
  const diff = named ? rosterDiff(cur!.curators, copy) : null
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">The bounty's roster</h2>
          <p className="text-sm muted">The bounty's curators name their panel and its curators on {A.chain}. That decides who curates here.</p>
        </div>
        <div className="flex items-center gap-2">
          <EndorsementBadge standing={standing} />
          <Button kind="ghost" busy={query.isFetching} onClick={() => query.refetch()}>Re-check</Button>
        </div>
      </div>
      {standing && <p className="text-sm">{standing.detail}</p>}
      {A.where === 'devnet' && (
        <p className="text-xs muted">
          Demo: the bounty's curator is played by a stand-in account on the devnet ({short(A.standInCurator ?? '')}), with the curators' multisig as its
          Governance proxy, and the directory is deployed on the devnet too, so the whole flow runs with demo signers. On a real
          deployment both are on {K.net.chain}.
        </p>
      )}
      {res && (
        <dl className="grid gap-1 text-sm sm:grid-cols-[11rem_1fr]">
          <dt className="muted">Curator now</dt><dd className="break-all">{res.side.curator ?? 'none'}</dd>
          <dt className="muted">Can speak for it</dt>
          <dd>{res.side.proxies.length ? res.side.proxies.map((p) => `${short(p.delegate)} (${p.type})`).join(', ') : 'no proxies'}</dd>
          <dt className="muted">Directory</dt><dd>{res.directory ? <code className="text-xs">{res.directory}</code> : `not deployed on ${res.chain} yet`}</dd>
          {cur && <><dt className="muted">Latest roster</dt><dd>by {short(cur.writer)} ({cur.as}), block {cur.blockNumber}, update #{cur.version}: {cur.panel ? (named ? 'names this panel' : `names panel ${short(cur.panel)}`) : 'withdrawn'}</dd></>}
        </dl>
      )}
      {named && cur && (
        <div>
          <div className="label mb-1">Curators: roster on {A.chain} vs this panel's copy</div>
          <ul className="space-y-1 text-sm">
            {[...cur.curators, ...(diff?.extra ?? [])].map((c) => {
              const inRoster = cur.curators.includes(c), inCopy = copy.includes(c)
              return (
                <li key={c} className="flex flex-wrap items-center gap-2">
                  <code className="text-xs">{c}</code>
                  {inRoster && inCopy ? <span className="text-xs text-[var(--good)]">✓ in both</span>
                    : inRoster ? <span className="text-xs text-[var(--warning)]">in the roster, not copied here yet</span>
                    : <span className="text-xs text-[var(--warning)]">still here, but no longer in the roster</span>}
                </li>
              )
            })}
          </ul>
        </div>
      )}
      {!!res?.entries.filter((e) => e !== cur).length && (
        <details className="text-sm">
          <summary className="cursor-pointer muted">Other entries in the directory</summary>
          <ul className="mt-2 space-y-1">
            {res.entries.filter((e) => e !== cur).map((e) => (
              <li key={e.writer}>{short(e.writer)}, block {e.blockNumber}: {e.panel ? `names ${short(e.panel)}, ${e.curators.length} curators` : 'withdrawn'}
                {' '}<span className="muted">({e.as ? `${e.as}, older than the latest` : "doesn't count: no longer speaks for the bounty"})</span></li>
            ))}
          </ul>
        </details>
      )}
      {res && ctrl && named && cur && standing && (standing.state === 'out-of-sync' || (standing.state === 'official' && standing.controllerStale)) && (
        <CopyTool panel={panel} ctrl={ctrl} roster={cur.curators} writer={cur.writer} controllerStale={standing.controllerStale} res={res} />
      )}
      {res?.directory && (
        <details className="border-t border-[var(--line)] pt-3" open={!cur}>
          <summary className="cursor-pointer text-sm font-medium">For the bounty's curators: publish a roster, move the panel, or withdraw</summary>
          <div className="mt-2"><PublishTool panel={panel} target={target} res={res} copy={copy} ctrl={ctrl} seats={seats} /></div>
        </details>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer muted">What if the curators change?</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 muted">
          <li>The curators' multisig publishes a new roster: new curators in, old ones out. The newest entry always wins, so moving to another panel is a new entry too.</li>
          <li>If {K.net.chain}'s governance replaces the curator or removes the proxy that published the roster, that roster stops counting on everyone's next check, and the panel drops off the dashboard. The new curators' multisig then publishes its own roster.</li>
          <li>This panel can't read {K.net.chain}, so it keeps a copy, which the multisig (or the relay, if the old multisig can't act) copies here. Open votes are cancelled when the copy changes; decisions already made stay.</li>
        </ul>
      </details>
    </Card>
  )
}

/** Copy the roster onto the panel (setPanel), signed by the controller or the relay. */
function CopyTool({ panel, ctrl, roster, writer, controllerStale, res }: {
  panel: `0x${string}`; ctrl: ControllerState; roster: `0x${string}`[]; writer: string; controllerStale: boolean; res: Resolution
}) {
  const [prepared, setPrepared] = useState<{ who: string; p: PreparedCall } | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const newCtrl = controllerStale ? toHex(accountBytes(writer)) : ZERO32
  const args = [ctrl.epoch + 1, roster, newCtrl]
  // the controller can copy as long as it still speaks for the bounty; otherwise only the relay can
  const signers: { label: string; account: `0x${string}` }[] = []
  if (!controllerStale) signers.push({ label: "the controller (the curators' multisig)", account: ctrl.account })
  if (ctrl.relayAccount) signers.push({ label: 'the relay', account: ctrl.relayAccount })
  const prep = async (s: { label: string; account: `0x${string}` }) => {
    setErr(null); setPrepared(null); setBusy(true)
    try { setPrepared({ who: s.label, p: await prepareControllerCall(panel, s.account, 'setPanel', args) }) } catch (e) { setErr(e) } finally { setBusy(false) }
  }
  return (
    <div className="rounded-lg border border-[var(--warning)] p-3 text-sm">
      <div className="font-medium">Copy the roster onto this panel</div>
      <p className="mt-1 muted">
        Panel update #{ctrl.epoch + 1}: {roster.length} curators{controllerStale ? `, and control moves to ${short(writer)}, the account that published the roster` : ''}.
        Open votes are cancelled (their voter list is stale) and can be reopened.
        {res.side.curator && !controllerStale ? '' : ''}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {signers.map((s) => <Button key={s.account} kind="ghost" busy={busy} onClick={() => prep(s)}>Prepare it for {s.label}</Button>)}
        {!signers.length && <span className="muted">Neither the controller (it no longer speaks for the bounty) nor a relay can copy it: set a relay when deploying the panel.</span>}
      </div>
      <ErrorText error={err} />
      {prepared && <PreparedCallBox p={prepared.p} chain="the devnet Asset Hub" how={<>Signed by {prepared.who}. {devnetHow}</>} />}
    </div>
  )
}

/** Publish a roster (or withdraw) in the directory on the bounty's chain, signed by the curators' multisig. */
function PublishTool({ panel, target, res, copy, ctrl, seats }: {
  panel: `0x${string}`; target: BountyTarget; res: Resolution; copy: `0x${string}`[]; ctrl?: ControllerState; seats: SeatRequest[]
}) {
  const A = authorityFor(target)
  const K = bountyConfig(target)
  const writers = writersOf(res.side).map((w) => ({ account: bytesToSs58(accountBytes(w), A.ss58), as: speaksFor(w, res.side) ?? '' }))
  const defaultSigner = writers.find((w) => ctrl && toHex(accountBytes(w.account)) === ctrl.account)?.account ?? writers.find((w) => w.as.includes('proxy'))?.account ?? writers[0]?.account ?? ''
  const [signer, setSigner] = useState(defaultSigner)
  const base = res.current?.panel === panel.toLowerCase() ? res.current.curators : copy
  const [keep, setKeep] = useState<Record<string, boolean>>({})
  const [add, setAdd] = useState<Record<string, boolean>>({})
  const [extra, setExtra] = useState('')
  const [prepared, setPrepared] = useState<{ what: string; p: PreparedCall } | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const list = useMemo(() => {
    const out = base.filter((c) => keep[c] ?? true)
    for (const s of seats) if ((add[s.who] ?? true) && !out.includes(s.who)) out.push(s.who)
    for (const x of extra.split(/[\s,]+/)) if (isAddress(x) && !out.includes(x.toLowerCase() as `0x${string}`)) out.push(x.toLowerCase() as `0x${string}`)
    return out
  }, [base, seats, keep, add, extra])

  const prep = async (what: string, fn: 'setPanel' | 'clear') => {
    setErr(null); setPrepared(null); setBusy(true)
    try {
      const api: any = (await authorityClient(target)).getUnsafeApi()
      const args = fn === 'setPanel' ? [K.network, K.pallet, K.id, PANEL_CHAIN, panel, list] : [K.network, K.pallet, K.id]
      setPrepared({ what, p: await prepareReviveCall(api, A.ss58, A.directory as `0x${string}`, directoryAbi, signer, fn, args) })
    } catch (e) { setErr(e) } finally { setBusy(false) }
  }

  return (
    <div className="space-y-3 text-sm">
      <p className="muted">
        The curators' multisig calls the directory on {A.chain} from its own account (not through the curator proxy). The newest
        entry from an account that speaks for the bounty wins.
      </p>
      <label className="block">
        <span className="label">Signing account (must be the curator or a proxy of it)</span>
        <select className="input" value={signer} onChange={(e) => setSigner(e.target.value)}>
          {writers.map((w) => <option key={w.account} value={w.account}>{short(w.account)}: {w.as}</option>)}
        </select>
      </label>
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <div className="label">{res.current?.panel === panel.toLowerCase() ? 'Curators in the roster: keep?' : 'Curators on this panel: keep?'}</div>
          {base.map((c) => (
            <label key={c} className="flex items-center gap-2">
              <input type="checkbox" checked={keep[c] ?? true} onChange={(e) => setKeep({ ...keep, [c]: e.target.checked })} />
              <code className="text-xs">{c}</code>
            </label>
          ))}
          {!!seats.length && <div className="label mt-3">Seat requests: add?</div>}
          {seats.map((s) => (
            <label key={s.who} className="flex items-center gap-2">
              <input type="checkbox" checked={add[s.who] ?? true} onChange={(e) => setAdd({ ...add, [s.who]: e.target.checked })} />
              <code className="text-xs">{short(s.who)}</code> <span className="truncate text-xs muted">{s.note}</span>
            </label>
          ))}
          <input className="input mt-3 font-mono text-xs" placeholder="other 0x… app accounts to add" value={extra} onChange={(e) => setExtra(e.target.value)} />
        </div>
        <div className="space-y-2">
          <div>New roster for this panel: <b>{list.length}</b> curator{list.length === 1 ? '' : 's'}</div>
          <Button busy={busy} disabled={!list.length || !signer} onClick={() => prep(`Publish: this panel, ${list.length} curators`, 'setPanel')}>Prepare the roster call</Button>
          <div><Button kind="ghost" busy={busy} disabled={!signer} onClick={() => prep('Withdraw: the bounty has no official panel', 'clear')}>Prepare a withdrawal</Button></div>
          <p className="text-xs muted">After it executes, the panel's copy is updated with “Copy the roster onto this panel”, which appears above.</p>
        </div>
      </div>
      <ErrorText error={err} />
      {prepared && (
        <div>
          <p className="font-medium">{prepared.what}</p>
          <PreparedCallBox p={prepared.p} chain={A.chain} how={A.where === 'bounty'
            ? <>Start it in <Ext href={K.net.multix}>Multix</Ext> as a new transaction from this call data, from the signing account; the other signers approve it.</>
            : devnetHow} />
        </div>
      )}
    </div>
  )
}
