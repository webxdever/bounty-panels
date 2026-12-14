// The panel's public notice board, and how long the panel takes (measured from history, no targets).
import { useState } from 'react'
import { useAccount } from '../lib/signer'
import { useNotices, useRole, useWrite, useController, fmtDate, fmtDuration, short, type Notice, type AppSummary } from '../lib/bounty'
import { useReviewTimes, median } from '../lib/reviewTimes'
import { Link } from './links'
import { Button, Card, Empty, ErrorText, Stat, useNow } from './ui'

const isLink = (s: string) => /^https?:\/\//.test(s)
const attachmentUrl = (cid: string) => (isLink(cid) ? cid : `https://devnet-ipfs.api.polkadotcommunity.foundation/ipfs/${cid}`)

export function NoticeBoard({ limit, showForm = true }: { limit?: number; showForm?: boolean }) {
  const notices = useNotices()
  const acct = useAccount()
  const role = useRole(acct?.h160)
  const list = (notices.data ?? []).slice(0, limit)
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">Notices from the curators</h2>
        {limit && (notices.data?.length ?? 0) > limit && <Link to="/notices" className="text-sm text-[var(--accent)]">All {notices.data!.length} notices →</Link>}
      </div>
      <p className="text-xs muted">Transparency reports, calls for proposals and other updates, posted on chain by a curator. Retracted notices stay on record, marked as such.</p>
      {showForm && role.curator && <PostNotice />}
      {notices.isLoading && <p className="text-sm muted">Loading…</p>}
      {!notices.isLoading && !list.length && <Empty>No notices yet.</Empty>}
      <div className="space-y-3">{list.map((n) => <NoticeItem key={n.id} n={n} me={acct?.h160} />)}</div>
    </Card>
  )
}

function NoticeItem({ n, me }: { n: Notice; me?: string }) {
  const w = useWrite()
  const ctrl = useController().data
  const [err, setErr] = useState<unknown>(null)
  const mine = me && me === n.author
  return (
    <article className={`rounded-lg border border-[var(--line)] p-3 ${n.retracted ? 'opacity-60' : ''}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-medium">{n.retracted && <span className="mr-1 text-xs text-[var(--warning)]">[retracted]</span>}{n.title}</h3>
        <span className="text-xs muted">{fmtDate(n.at)} · by curator {short(n.author)}{ctrl && ctrl.h160 === n.author ? ' (controller)' : ''}</span>
      </div>
      {n.body && <p className="mt-1 whitespace-pre-wrap text-sm">{n.body}</p>}
      {n.cid && <a className="mt-1 inline-block text-sm text-[var(--accent)] hover:underline" href={attachmentUrl(n.cid)} target="_blank" rel="noreferrer">Attachment ↗</a>}
      {mine && !n.retracted && (
        <div className="mt-2">
          <Button kind="ghost" busy={w.isPending} onClick={() => { setErr(null); w.mutateAsync({ fn: 'retractNotice', args: [BigInt(n.id)] }).catch(setErr) }}>Retract</Button>
        </div>
      )}
      <ErrorText error={err} />
    </article>
  )
}

function PostNotice() {
  const w = useWrite()
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [cid, setCid] = useState('')
  const [err, setErr] = useState<unknown>(null)
  if (!open) return <Button kind="ghost" onClick={() => setOpen(true)}>Post a notice</Button>
  const post = async () => {
    setErr(null)
    try {
      await w.mutateAsync({ fn: 'postNotice', args: [title.trim(), body.trim(), cid.trim()] })
      setTitle(''); setBody(''); setCid(''); setOpen(false)
    } catch (e) { setErr(e) }
  }
  return (
    <div className="space-y-2 rounded-lg bg-[var(--surface-2)] p-3">
      <p className="text-xs muted">Everyone can read it, and it carries your curator account. Write it for the community.</p>
      <input className="input w-full" placeholder="Title, e.g. Transparency report: Q4 2026" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
      <textarea className="input min-h-28 w-full" placeholder="What happened: applications reviewed, decisions, payments made, changes in scope…" maxLength={8000} value={body} onChange={(e) => setBody(e.target.value)} />
      <input className="input w-full" placeholder="Attachment (optional): a link, or a Bulletin CID of a report" maxLength={100} value={cid} onChange={(e) => setCid(e.target.value)} />
      <div className="flex gap-2">
        <Button busy={w.isPending} disabled={!title.trim()} onClick={post}>Post on chain</Button>
        <Button kind="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
      <ErrorText error={err} />
    </div>
  )
}

const dur = (s: number | null) => (s == null ? '—' : s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : s < 2 * 86400 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} days`)

/** Public: the panel's typical response times, and what is waiting on it now. */
export function ReviewTimes({ apps }: { apps: AppSummary[] }) {
  const q = useReviewTimes(apps)
  const now = useNow(60_000)
  if (!apps.length) return null
  return (
    <Card className="space-y-4">
      <div>
        <h2 className="font-semibold">How long the panel takes</h2>
        <p className="text-xs muted">Medians measured from each application's on-chain history. There are no fixed targets: these numbers are here so anyone can see whether reviews keep moving.</p>
      </div>
      {q.isLoading && <p className="text-sm muted">Reading the history…</p>}
      {q.data && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {q.data.metrics.map((m) => (
              <div key={m.key} title={m.help}>
                <Stat label={m.label} value={dur(median(m.samples))} sub={m.samples.length ? `${m.samples.length} case${m.samples.length === 1 ? '' : 's'} · ${m.help}` : 'no cases yet'} />
              </div>
            ))}
          </div>
          <div>
            <h3 className="mb-2 text-sm font-medium">Waiting on the panel now ({q.data.waiting.length})</h3>
            {!q.data.waiting.length ? <p className="text-sm muted">Nothing: every open item is with the applicant.</p> : (
              <ul className="space-y-1 text-sm">
                {q.data.waiting.slice(0, 8).map((w) => (
                  <li key={w.id} className="flex flex-wrap justify-between gap-2">
                    <Link to={`/app/${w.id}`} className="truncate hover:underline">#{w.id} {w.title} <span className="muted">· {w.what}{w.on === 'payment' ? ' (with the curator multisig)' : ''}</span></Link>
                    <span className="tabular-nums muted">waiting {fmtDuration(now - w.since)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
      <ErrorText error={q.error} />
    </Card>
  )
}
