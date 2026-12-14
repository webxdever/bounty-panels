// Give newcomers access to what was sealed before they joined: for each old record I can open, seal its
// content key (or the ballot's commonSalt) to them and store it on chain (BountyPanel.addGrants).
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { hexToBytes } from 'viem'
import { useAccount } from '../lib/signer'
import { useMyKey } from './KeySetup'
import {
  useCurators, useObservers, useApplications, fetchApplication, fetchNotes, fetchMessages, fetchBallots, fetchBallotVotes, fetchEncKey, fetchGrants, short,
} from '../lib/bounty'
import { envelopeOf, envRef, contentKeyOf, grantBox, ballotRef } from '../lib/crypto'
import { myCommonSalt } from '../lib/panel'
import { fetchBytes } from '../lib/storage'
import { write } from '../lib/chain'
import { Button, Card, ErrorText } from './ui'

interface Record_ { ref: `0x${string}`; recipients: Set<string>; secret: Uint8Array | null }

/** Every sealed record of the panel: application details, notes, Q&A documents, ballot salts. */
async function collect(me: string, kp: NonNullable<ReturnType<typeof useMyKey>['kp']>, appIds: number[]): Promise<Record_[]> {
  const out: Record_[] = []
  const addEnv = (bytes: Uint8Array) => {
    const env = envelopeOf(bytes)
    if (!env) return
    out.push({ ref: envRef(env), recipients: new Set(Object.keys(env.to)), secret: contentKeyOf(bytes, me, kp) })
  }
  for (const id of appIds) {
    const [a, notes, msgs] = await Promise.all([fetchApplication(id), fetchNotes(id), fetchMessages(id)])
    if (a.privateBox && a.privateBox !== '0x') addEnv(hexToBytes(a.privateBox))
    for (const n of notes) addEnv(hexToBytes(n.box))
    for (const m of msgs) { try { addEnv(await fetchBytes(m.cid)) } catch { /* expired on Bulletin */ } }
  }
  for (const b of await fetchBallots()) {
    const v = await fetchBallotVotes(b.id)
    const common = myCommonSalt(v, me, kp, b.id)
    out.push({ ref: ballotRef(b.id), recipients: new Set([...v.voters, ...v.readers]), secret: common ? hexToBytes(common) : null })
  }
  return out
}

export function HistoryShare() {
  const acct = useAccount()
  const { kp, ready } = useMyKey()
  const curators = useCurators().data ?? []
  const observers = useObservers().data ?? []
  const apps = useApplications().data
  const qc = useQueryClient()
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const members = [...curators, ...observers]
  const gaps = useQuery({
    queryKey: ['historyGaps', members.join(), apps?.length],
    enabled: !!acct && !!kp && ready && !!apps,
    queryFn: async () => {
      const records = await collect(acct!.h160, kp!, apps!.map((a) => a.id))
      return Promise.all(members.map(async (m) => {
        const [key, have] = await Promise.all([fetchEncKey(m), fetchGrants(m)])
        const missing = records.filter((r) => !r.recipients.has(m) && !have.has(r.ref.toLowerCase()))
        const canGive = missing.filter((r) => r.secret)
        return { m, key, missing: missing.length, canGive }
      }))
    },
    staleTime: 60_000,
  })
  const rows = (gaps.data ?? []).filter((r) => r.missing > 0)

  async function share(row: NonNullable<typeof gaps.data>[number]) {
    setErr(null); setBusy(row.m)
    try {
      for (let i = 0; i < row.canGive.length; i += 100) {
        const part = row.canGive.slice(i, i + 100)
        await write('addGrants', [row.m, part.map((r) => r.ref), part.map((r) => grantBox(r.secret!, row.key))])
      }
      await qc.invalidateQueries()
    } catch (e) { setErr(e) } finally { setBusy(null) }
  }

  if (!ready) return null
  return (
    <Card>
      <h2 className="font-semibold">Past records for newcomers</h2>
      <p className="text-sm muted">
        Applicant details, notes, questions and answers, and vote tallies are sealed to whoever was on the panel at the time.
        Anyone already on the panel can share them with someone who joined later.
      </p>
      {gaps.isLoading && <p className="mt-2 text-sm muted">Checking who can't read the history yet…</p>}
      {gaps.data && !rows.length && <p className="mt-2 text-sm muted">✓ Everyone on the panel can read every past record.</p>}
      <ul className="mt-2 space-y-2">
        {rows.map((r) => (
          <li key={r.m} className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span><code className="text-xs">{short(r.m)}</code> can't read <b>{r.missing}</b> past record{r.missing === 1 ? '' : 's'}</span>
            {/^0x0*$/.test(r.key) ? <span className="text-xs text-[var(--warning)]">needs an encryption key first</span>
              : r.canGive.length ? <Button busy={busy === r.m} onClick={() => share(r)}>Share {r.canGive.length} with them</Button>
              : <span className="text-xs muted">you can't open these either</span>}
          </li>
        ))}
      </ul>
      <ErrorText error={err} />
    </Card>
  )
}
