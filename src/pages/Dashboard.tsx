// Public dashboard: no login. Shows every application (no applicant names), its stage, and milestones.
import { useMemo, useState } from 'react'
import { sharedOf } from '../lib/disclose'
import { parseBody } from '../components/appParts'
import { useApplication, useMessages } from '../lib/bounty'
import { Link } from '../components/links'
import { ACTIVE, bountyLabel } from '../config'
import { useApplications, useAllMilestones, fmtUsd, fmtDate, STAGE_LABEL, type StageName } from '../lib/bounty'
import { StageFunnel, MilestoneTimeline } from '../components/charts'
import { Card, Stat, Stepper, Empty, useNow } from '../components/ui'
import { FundsStrip } from '../components/funds'
import { NoticeBoard, ReviewTimes } from '../components/Notices'

const FILTERS: { key: string; label: string; stages: StageName[] }[] = [
  { key: 'all', label: 'All', stages: [] },
  { key: 'open', label: 'In review', stages: ['Applied', 'UnderReview', 'Clarification', 'Voting'] },
  { key: 'funded', label: 'Accepted', stages: ['Accepted', 'Completed'] },
  { key: 'closed', label: 'Closed', stages: ['Rejected', 'Withdrawn'] },
]

export default function Dashboard() {
  const apps = useApplications()
  const ms = useAllMilestones(apps.data)
  const now = useNow(60_000)
  const [filter, setFilter] = useState('all')
  const list = apps.data ?? []

  const stats = useMemo(() => {
    const accepted = list.filter((a) => a.stage === 'Accepted' || a.stage === 'Completed')
    const all = Object.values(ms.data ?? {}).flat()
    return {
      total: list.length,
      inReview: list.filter((a) => ['Applied', 'UnderReview', 'Clarification', 'Voting'].includes(a.stage)).length,
      awarded: accepted.reduce((t, a) => t + Number(a.amount), 0),
      paid: all.filter((m) => m.status === 'Paid').reduce((t, m) => t + Number(m.amount), 0),
      msDone: all.filter((m) => m.status === 'Paid').length,
      msTotal: all.length,
    }
  }, [list, ms.data])

  const shown = [...list].reverse().filter((a) => filter === 'all' || FILTERS.find((f) => f.key === filter)!.stages.includes(a.stage))

  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Bounty dashboard</h1>
          <p className="mt-1 max-w-2xl muted">Every application to {ACTIVE.name} ({bountyLabel(ACTIVE.bounty)}) and where it stands. Curator votes are private; only their decisions show up here. Applicant identities are never shown.</p>
        </div>
        <Link to="/apply" className="rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white">Apply for the bounty →</Link>
      </section>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Applications" value={stats.total} sub={`${stats.inReview} in review`} />
        <Stat label="Awarded" value={fmtUsd(stats.awarded)} sub="accepted proposals" />
        <Stat label="Paid out" value={fmtUsd(stats.paid)} sub={stats.awarded ? `${Math.round((stats.paid / stats.awarded) * 100)}% of awarded` : '—'} />
        <Stat label="Milestones" value={`${stats.msDone}/${stats.msTotal}`} sub="paid / total" />
      </section>

      <FundsStrip />

      <NoticeBoard limit={3} />

      <section className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <h2 className="mb-4 font-semibold">Applications by stage</h2>
          {list.length ? <StageFunnel apps={list} /> : <Empty>No applications yet.</Empty>}
        </Card>
        <Card className="lg:col-span-3">
          <h2 className="mb-4 font-semibold">Milestone timeline</h2>
          <MilestoneTimeline apps={list} milestones={ms.data ?? {}} now={now} />
        </Card>
      </section>

      <ReviewTimes apps={list} />

      <section>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="mr-2 font-semibold">Applications</h2>
          {FILTERS.map((f) => (
            <button key={f.key} onClick={() => setFilter(f.key)}
              className={`rounded-full px-3 py-1 text-xs ${filter === f.key ? 'bg-[var(--accent)] text-white' : 'border border-[var(--line)] muted'}`}>
              {f.label}
            </button>
          ))}
        </div>
        {apps.isLoading && <p className="muted">Loading from chain…</p>}
        {apps.error && <p className="text-[var(--critical)]">Couldn't read the contract: {String(apps.error)}</p>}
        <div className="grid gap-3 md:grid-cols-2">
          {shown.map((a) => (
            <Link key={a.id} to={`/app/${a.id}`} className="card block p-4 transition hover:border-[var(--accent)]">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs muted">#{a.id} · {a.category || 'uncategorised'} · applied {fmtDate(a.createdAt)}</div>
                  <div className="mt-0.5 truncate font-medium">{a.title}</div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="font-semibold tabular-nums">{fmtUsd(a.amount)}</div>
                  <div className="text-xs muted">{a.milestonesPaid}/{a.milestoneCount} milestones paid</div>
                </div>
              </div>
              <p className="mt-2 line-clamp-2 text-sm muted">{a.summary}</p>
              <SharedBy id={a.id} />
              <div className="mt-3"><Stepper stage={a.stage} /></div>
              <div className="mt-1 text-xs muted">Now: {STAGE_LABEL[a.stage]}</div>
            </Link>
          ))}
        </div>
        {!apps.isLoading && !shown.length && <Empty>Nothing here yet.</Empty>}
      </section>
    </div>
  )
}

/** "by Ada · Portugal", only when the applicant chose to share those details publicly. */
function SharedBy({ id }: { id: number }) {
  const app = useApplication(id).data
  const msgs = useMessages(id).data ?? []
  if (!app) return null
  const items = sharedOf(parseBody(app.body).shared, msgs).filter((x) => x.field !== 'team')
  if (!items.length) return null
  return <p className="mt-1 truncate text-xs muted">by {items.map((x) => x.value).join(' · ')} <span title="Shared publicly by the applicant">(shared by the applicant)</span></p>
}
