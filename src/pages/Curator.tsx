// Curator workspace: what needs me, open ballots, the pipeline board, milestone alerts.
import { useMemo, useState, type DragEvent } from 'react'
import { isDisclosure } from '../lib/disclose'
import { Link } from '../components/links'
import { useQueries } from '@tanstack/react-query'
import { useAccount } from '../lib/signer'
import {
  useApplications, useBallots, useAllMilestones, useRole, useMissingKeys, useObservers, phaseOf, fetchBallotVotes, fetchHistory, fetchMessages,
  fmtUsd, fmtDuration, short, STAGE_LABEL, KIND_LABEL, type AppSummary, type StageName, type Ballot,
} from '../lib/bounty'
import { usePropose } from '../lib/propose'
import { KeySetup } from '../components/KeySetup'
import { VotePanel } from '../components/VotePanel'
import { ReopenList, reopenable } from '../components/Reopen'
import { ballotText, PHASE_LABEL } from '../components/ballotText'
import { MilestoneTimeline } from '../components/charts'
import { PastBallots } from '../components/PastBallots'
import { Card, Empty, ErrorText, StatusChip, useNow, milestoneStatus, type Status } from '../components/ui'
import { AddressBox } from '../components/AccountMenu'
import { useKsmBounty, parseChildRef, subsquareChildUrl } from '../lib/kusama'
import { parsePayoutTag } from '../lib/payout'
import { ACTIVE } from '../config'

interface Todo { key: string; status: Status; text: string; to?: string; href?: string; when?: number }

export default function Curator() {
  const acct = useAccount()
  const role = useRole(acct?.h160)
  const apps = useApplications().data ?? []
  const ballots = useBallots().data ?? []
  const ms = useAllMilestones(apps).data ?? {}
  const ksm = useKsmBounty().data
  const missing = useMissingKeys().data ?? []
  const observers = useObservers().data ?? []
  const toReopen = useMemo(() => reopenable(ballots, apps, ms, observers), [ballots, apps, ms, observers])
  const now = useNow(30_000)
  const open = ballots.filter((b) => !b.finalized)
  const me = acct?.h160

  const myVotes = useQueries({
    queries: open.map((b) => ({ queryKey: ['ballotVotes', b.id], queryFn: () => fetchBallotVotes(b.id), refetchInterval: 15_000 })),
  })
  const reviewApps = apps.filter((a) => a.stage === 'UnderReview' && !a.openBallot)
  const hist = useQueries({ queries: reviewApps.map((a) => ({ queryKey: ['history', a.id], queryFn: () => fetchHistory(a.id) })) })
  // applicant messages: the thread's last entry is the applicant's, and it wasn't an answer to questions
  const live = apps.filter((a) => a.stage !== 'Withdrawn')
  const threads = useQueries({
    queries: live.map((a) => ({
      queryKey: ['inboxThread', a.id],
      queryFn: async () => ({ msgs: await fetchMessages(a.id), hist: await fetchHistory(a.id) }),
      refetchInterval: 60_000,
    })),
  })

  const todos = useMemo(() => {
    const out: Todo[] = []
    open.forEach((b, i) => {
      const v = myVotes[i]?.data
      const idx = v && me ? v.voters.indexOf(me) : -1
      const phase = phaseOf(b, now)
      const subj = ballotText(b, apps).question
      const to = b.appId ? `/curator/app/${b.appId}` : '/curator/governance'
      if (idx < 0 || !role.curator) return
      const committed = !/^0x0*$/.test(v!.commits[idx])
      const revealed = !/^0x0*$/.test(v!.salts[idx])
      if (phase === 'Commit' && !committed) out.push({ key: `c${b.id}`, status: 'warning', text: `Vote: ${subj}`, to, when: b.commitEnd })
      if ((phase === 'Reveal' || phase === 'Attest') && committed && !revealed) out.push({ key: `r${b.id}`, status: 'critical', text: `Open your vote so it counts: ${subj}`, to, when: b.revealEnd })
      if (phase === 'Attest' && !v!.attests[idx]) out.push({ key: `a${b.id}`, status: 'warning', text: `Confirm the result: ${subj}`, to })
    })
    if (role.curator) {
      apps.filter((a) => a.stage === 'Applied' && !a.openBallot).forEach((a) =>
        out.push({ key: `s${a.id}`, status: 'neutral', text: `New application #${a.id} ${a.title}: propose to start review`, to: `/curator/app/${a.id}` }))
      reviewApps.forEach((a, i) => {
        const last = hist[i]?.data?.at(-1)?.action
        out.push({ key: `u${a.id}`, status: last === 'Answered' ? 'warning' : 'neutral',
          text: last === 'Answered' ? `#${a.id} ${a.title}: the applicant answered, review and decide the next step` : `#${a.id} ${a.title}: draft questions or open the final vote`,
          to: `/curator/app/${a.id}` })
      })
    }
    if (role.panel) live.forEach((a, i) => {
      const t = threads[i]?.data
      const last = t?.msgs.at(-1)
      if (!t || !last || last.fromPanel || isDisclosure(last) || now - last.at > 14 * 86400) return
      if (t.hist.some((h) => h.action === 'Answered' && h.at === last.at)) return
      out.push({ key: `w${a.id}`, status: 'warning', text: `#${a.id} ${a.title}: the applicant sent the panel a message`, to: `/curator/app/${a.id}`, when: last.at })
    })
    Object.entries(ms).forEach(([id, list]) => {
      const a = apps.find((x) => x.id === Number(id))
      list.forEach((m, i) => {
        const label = `#${id} ${a?.title ?? ''} · milestone ${i + 1} "${m.title}"`
        if (m.status === 'Submitted' && !a?.openBallot && role.curator) out.push({ key: `m${id}-${i}`, status: 'warning', text: `${label} was submitted: propose approval`, to: `/curator/app/${id}` })
        else if (m.status === 'Approved' && role.curator) out.push({ key: `p${id}-${i}`, status: 'good', text: `${label} approved: prepare its payout for the multisig, then link the child bounty`, to: `/curator/app/${id}` })
        else if (m.status === 'Pending' || m.status === 'ChangesRequested') {
          const s = milestoneStatus(m.status, m.due, now)
          if (s.status === 'critical' || s.status === 'warning') out.push({ key: `d${id}-${i}`, status: s.status, text: `${label}: ${s.label}`, to: `/curator/app/${id}`, when: m.due })
        }
      })
    })
    // Bounty chain: failed payments need a retry_payment by the curator multisig; paid child bounties should be linked.
    if (ksm) {
      const linked = new Set(Object.values(ms).flat().map((m) => parseChildRef(m.paymentRef)).filter((x) => x != null))
      for (const c of ksm.children) {
        if (c.payment === 'Failed')
          out.push({ key: `k${c.index}`, status: 'critical', text: `Child bounty #${c.index}: the payment failed, the multisig needs to retry it (retry_payment)`, href: subsquareChildUrl(c.index) })
        else if (!linked.has(c.index) && role.curator && parsePayoutTag(c.title, ACTIVE.panel)) {
          const t = parsePayoutTag(c.title, ACTIVE.panel)!
          const what = c.status === 'Paid' ? 'is paid: record it as the payout' : c.status === 'Active' && !c.beneficiary ? 'is funded: award it to the applicant' : `is ${c.status}`
          out.push({ key: `t${c.index}`, status: c.status === 'Paid' ? 'good' : 'warning', text: `Child bounty #${c.index} for application #${t.app} milestone ${t.milestone + 1} ${what}`, to: `/curator/app/${t.app}` })
        } else if (c.status === 'Paid' && !linked.has(c.index) && role.curator)
          out.push({ key: `l${c.index}`, status: 'neutral', text: `Child bounty #${c.index} ${c.title} was paid but isn't linked to a milestone`, href: subsquareChildUrl(c.index) })
      }
    }
    if (role.curator) for (const b of toReopen)
      out.push({ key: `x${b.id}`, status: 'warning', text: `A panel change cancelled: ${ballotText(b, apps).question} Reopen it below.`, to: '/curator' })
    return out
  }, [open, myVotes, apps, ms, hist, reviewApps, me, now, role.curator, role.panel, ksm, toReopen, live, threads])

  if (!acct) return <Empty>Sign in to open the curator workspace.</Empty>
  if (!role.panel) return (
    <div className="mx-auto max-w-lg space-y-4">
      <Empty>This workspace is for curators and observers, and your account isn't on the panel yet.</Empty>
      <KeySetup reason="Publish your encryption key so the panel can encrypt to you once you're added." />
      <Card><AddressBox label="Your address on this panel" value={acct.h160} /><p className="mt-2 text-sm muted">Curators are set by the bounty's curator multisig. To get a seat, <Link to="/curator/governance" className="underline">request one on the Governance page</Link>; the multisig adds you at its next panel update.</p></Card>
    </div>
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Curator workspace</h1>
          <p className="text-sm muted">{role.curator ? 'Every move is a private commit-reveal vote of the curators.' : 'You are an observer: you can read everything here, including vote tallies, but cannot act.'}</p>
        </div>
        <Link to="/curator/governance" className="rounded-lg border border-[var(--line)] px-3 py-2 text-sm">Governance →</Link>
      </div>

      <KeySetup reason="Ballots, draft questions and applicant details are encrypted to the panel's keys." />
      {missing.length > 0 && (
        <Card className="border-[var(--warning)] text-sm">⚠ {missing.length} panel member(s) have no encryption key yet ({missing.map(short).join(', ')}). No ballot can open until everyone has one.</Card>
      )}

      <ReopenList items={toReopen} apps={apps} canAct={role.curator} />

      <section className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <h2 className="mb-3 font-semibold">Needs you <span className="ml-1 rounded-full bg-[var(--accent)] px-2 text-xs text-white">{todos.length}</span></h2>
          {!todos.length ? <Empty>Nothing waiting on you. 🎉</Empty> : (
            <ul className="space-y-2">
              {todos.map((t) => (
                <li key={t.key}>
                  {(() => {
                    const body = (<>
                      <StatusChip status={t.status}><span className="text-sm text-[var(--text-primary)]">{t.text}{t.href ? ' ↗' : ''}</span></StatusChip>
                      {t.when ? <span className="shrink-0 text-xs muted">{t.when > now ? `in ${fmtDuration(t.when - now)}` : `${fmtDuration(now - t.when)} ago`}</span> : null}
                    </>)
                    const cls = 'flex items-start justify-between gap-2 rounded-lg p-2 hover:bg-[var(--surface-2)]'
                    return t.href ? <a href={t.href} target="_blank" rel="noreferrer" className={cls}>{body}</a> : <Link to={t.to ?? '/curator'} className={cls}>{body}</Link>
                  })()}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <div className="space-y-3 lg:col-span-3">
          <h2 className="font-semibold">Open ballots ({open.length})</h2>
          {!open.length && <Empty>No open ballots.</Empty>}
          {open.map((b) => <VotePanel key={b.id} ballot={b} apps={apps} compact />)}
        </div>
      </section>

      <Board apps={apps} ballots={ballots} canAct={role.curator} />

      <PastBallots ballots={ballots} apps={apps} />

      <Card>
        <h2 className="mb-4 font-semibold">Milestones</h2>
        <MilestoneTimeline apps={apps} milestones={ms} now={now} linkBase="/curator/app" />
      </Card>
    </div>
  )
}

const COLUMNS: StageName[] = ['Applied', 'UnderReview', 'Clarification', 'Voting', 'Accepted', 'Completed']
/** Drag targets: dropping a card here opens the matching ballot. */
const DROP: Partial<Record<StageName, { from: StageName[]; fn: 'proposeStartReview' | 'proposeDecision'; label: string }>> = {
  UnderReview: { from: ['Applied'], fn: 'proposeStartReview', label: 'Open a vote to start review' },
  Voting: { from: ['Applied', 'UnderReview'], fn: 'proposeDecision', label: 'Open the final accept/reject vote' },
}

function Board({ apps, ballots, canAct }: { apps: AppSummary[]; ballots: Ballot[]; canAct: boolean }) {
  const propose = usePropose()
  const [drag, setDrag] = useState<AppSummary | null>(null)
  const [over, setOver] = useState<StageName | null>(null)
  const [showClosed, setShowClosed] = useState(false)
  const closed = apps.filter((a) => a.stage === 'Rejected' || a.stage === 'Withdrawn')

  const onDrop = (col: StageName) => (e: DragEvent) => {
    e.preventDefault(); setOver(null)
    const d = DROP[col]
    if (!drag || !d || !d.from.includes(drag.stage) || drag.openBallot) return
    if (confirm(`${d.label} for #${drag.id} "${drag.title}"?`)) propose.mutate({ fn: d.fn, args: [drag.id, ''] })
  }

  return (
    <section>
      <div className="mb-3 flex items-center gap-3">
        <h2 className="font-semibold">Pipeline</h2>
        {canAct && <span className="text-xs muted">Drag a card to “Under review” or “Curators voting” to open that vote.</span>}
        {propose.isPending && <span className="text-xs text-[var(--warning)]">Opening ballot…</span>}
      </div>
      <ErrorText error={propose.error} />
      <div className="grid gap-3 overflow-x-auto md:grid-cols-6">
        {COLUMNS.map((col) => {
          const items = apps.filter((a) => a.stage === col)
          const d = DROP[col]
          const droppable = canAct && !!drag && !!d && d.from.includes(drag.stage) && !drag.openBallot
          return (
            <div key={col}
              onDragOver={(e) => { if (droppable) { e.preventDefault(); setOver(col) } }}
              onDragLeave={() => setOver(null)} onDrop={onDrop(col)}
              className={`min-h-40 rounded-xl border p-2 transition ${over === col ? 'border-[var(--accent)] bg-[var(--accent)]/10' : droppable ? 'border-dashed border-[var(--accent)]' : 'border-[var(--line)] bg-[var(--surface-1)]'}`}>
              <div className="mb-2 flex justify-between px-1 text-xs"><span className="label">{STAGE_LABEL[col]}</span><span className="muted tabular-nums">{items.length}</span></div>
              <div className="space-y-2">
                {items.map((a) => {
                  const b = a.openBallot ? ballots.find((x) => x.id === a.openBallot) : undefined
                  return (
                    <Link key={a.id} to={`/curator/app/${a.id}`} draggable={canAct}
                      onDragStart={() => setDrag(a)} onDragEnd={() => setDrag(null)}
                      className="block rounded-lg border border-[var(--line)] bg-[var(--surface-2)] p-2 text-xs hover:border-[var(--accent)]">
                      <div className="font-medium text-[var(--text-primary)]">#{a.id} {a.title}</div>
                      <div className="mt-1 flex justify-between muted"><span>{fmtUsd(a.amount)}</span>{a.milestoneCount > 0 && <span>{a.milestonesPaid}/{a.milestoneCount} paid</span>}</div>
                      {b && <div className="mt-1 text-[var(--accent)]">⚖ {KIND_LABEL[b.kind]}: {PHASE_LABEL[phaseOf(b)]}</div>}
                    </Link>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
      {closed.length > 0 && (
        <button className="mt-2 text-xs muted underline" onClick={() => setShowClosed((s) => !s)}>{showClosed ? 'Hide' : 'Show'} {closed.length} rejected / withdrawn</button>
      )}
      {showClosed && <div className="mt-2 flex flex-wrap gap-2">{closed.map((a) => <Link key={a.id} to={`/curator/app/${a.id}`} className="rounded-lg border border-[var(--line)] px-2 py-1 text-xs muted">#{a.id} {a.title} · {STAGE_LABEL[a.stage]}</Link>)}</div>}
    </section>
  )
}
