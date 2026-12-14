// Public charts. One data series each, so one data color (--accent); status meaning always pairs
// color with an icon + label (dataviz skill: status colors never carry meaning alone).
import { useRef, useState } from 'react'
import { Link } from './links'
import { STAGE_LABEL, fmtDate, fmtUsd, type AppSummary, type Milestone, type StageName } from '../lib/bounty'
import { milestoneStatus, StatusChip, type Status } from './ui'

const FUNNEL: StageName[] = ['Applied', 'UnderReview', 'Clarification', 'Voting', 'Accepted', 'Completed', 'Rejected', 'Withdrawn']

/** Count of applications per stage: horizontal bars, value labels at the bar end, hover tooltip. */
export function StageFunnel({ apps }: { apps: AppSummary[] }) {
  const counts = FUNNEL.map((s) => ({ stage: s, n: apps.filter((a) => a.stage === s).length, usd: apps.filter((a) => a.stage === s).reduce((t, a) => t + Number(a.amount), 0) }))
  const max = Math.max(1, ...counts.map((c) => c.n))
  const [hover, setHover] = useState<StageName | null>(null)
  return (
    <div className="space-y-2" role="table" aria-label="Applications by stage">
      {counts.map(({ stage, n, usd }) => (
        <div key={stage} role="row" className="group relative flex items-center gap-3 text-sm"
          onMouseEnter={() => setHover(stage)} onMouseLeave={() => setHover(null)}>
          <span role="cell" className="w-48 shrink-0 muted">{STAGE_LABEL[stage]}</span>
          <div className="relative h-5 flex-1">
            <div className="absolute inset-y-0 left-0 rounded-r-[4px] transition-all"
              style={{ width: `${(n / max) * 100}%`, minWidth: n ? 6 : 0, background: 'var(--accent)', opacity: hover && hover !== stage ? 0.45 : 1 }} />
          </div>
          <span role="cell" className="w-8 text-right tabular-nums">{n}</span>
          {hover === stage && n > 0 && (
            <div className="pointer-events-none absolute -top-9 left-52 z-10 rounded-lg border border-[var(--line)] bg-[var(--surface-2)] px-2.5 py-1 text-xs shadow-lg">
              {n} application{n === 1 ? '' : 's'} · {fmtUsd(usd)} requested
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

/**
 * Milestone timeline for accepted applications: one row per application, a dot per milestone at its due
 * date on a shared time axis, with a "today" rule. Status = icon + label in the tooltip and the legend.
 */
export function MilestoneTimeline({ apps, milestones, now, linkBase = '/app' }: {
  apps: AppSummary[]; milestones: Record<number, Milestone[]>; now: number; linkBase?: string
}) {
  const rows = apps.filter((a) => milestones[a.id]?.length)
  const [tip, setTip] = useState<{ x: number; y: number; text: string; status: Status; label: string } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  if (!rows.length) return <p className="text-sm muted">No accepted applications with milestones yet.</p>
  const dues = rows.flatMap((a) => milestones[a.id].map((m) => m.due)).filter(Boolean)
  // The axis spans every created-at and due date (past ones too) plus today, with a little air at both ends,
  // so no dot can land on the row labels or outside the card.
  const lo = Math.min(now, ...rows.map((a) => a.createdAt), ...dues)
  const hi = Math.max(now + 30 * 86400, ...dues)
  const air = (hi - lo) * 0.05 + 86400
  const start = lo - air
  const end = hi + air
  const pos = (t: number) => ((t - start) / (end - start)) * 100
  const months: number[] = []
  const d = new Date(start * 1000); d.setDate(1); d.setHours(0, 0, 0, 0); d.setMonth(d.getMonth() + 1)
  while (d.getTime() / 1000 < end) { months.push(d.getTime() / 1000); d.setMonth(d.getMonth() + 1) }
  // Month labels: "Jan 2027" on the first tick and every January, "Feb" otherwise; drop labels that would
  // collide with "today" or run past either edge.
  const monthLabel = (m: number, i: number) => {
    const dt = new Date(m * 1000)
    return i === 0 || dt.getMonth() === 0
      ? dt.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
      : dt.toLocaleDateString(undefined, { month: 'short' })
  }
  const showLabel = (m: number) => pos(m) > 4 && pos(m) < 92 && Math.abs(pos(m) - pos(now)) > 7

  return (
    <div className="relative" ref={box}>
      <div className="relative ml-44 h-5 text-[10px] muted">
        <span className="absolute -translate-x-1/2 whitespace-nowrap text-[var(--accent)]" style={{ left: `${pos(now)}%`, top: -2 }}>today</span>
        {months.map((m, i) => showLabel(m) && (
          <span key={m} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${pos(m)}%` }}>
            {monthLabel(m, i)}
          </span>
        ))}
      </div>
      <div className="relative">
        {rows.map((a) => (
          <div key={a.id} className="flex items-center border-t border-[var(--line)] py-2">
            <Link to={`${linkBase}/${a.id}`} className="w-44 shrink-0 truncate pr-3 text-sm hover:underline" title={a.title}>#{a.id} {a.title}</Link>
            <div className="relative h-6 flex-1">
              {months.map((m) => <div key={m} className="absolute inset-y-0 w-px bg-[var(--line)] opacity-50" style={{ left: `${pos(m)}%` }} />)}
              <div className="absolute -inset-y-2 w-px bg-[var(--accent)]" style={{ left: `${pos(now)}%` }} />
              <div className="absolute top-1/2 h-px -translate-y-1/2 bg-[var(--text-secondary)] opacity-40"
                style={{
                  left: `${pos(Math.min(a.createdAt, ...milestones[a.id].map((m) => m.due)))}%`,
                  right: `${100 - pos(Math.max(a.createdAt, ...milestones[a.id].map((m) => m.due)))}%`,
                }} />
              {milestones[a.id].map((m, i) => {
                const s = milestoneStatus(m.status, m.due, now)
                const color = s.status === 'neutral' ? 'var(--text-secondary)' : `var(--${s.status})`
                return (
                  <button key={i} aria-label={`${m.title}: ${s.label}, due ${fmtDate(m.due)}`}
                    className="absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full p-1"
                    style={{ left: `${pos(m.due)}%` }}
                    onMouseEnter={(e) => {
                      const r = box.current!.getBoundingClientRect()
                      const b = e.currentTarget.getBoundingClientRect()
                      setTip({ x: b.left - r.left + b.width / 2, y: b.top - r.top - 6, text: `${i + 1}. ${m.title} · ${fmtUsd(m.amount)} · due ${fmtDate(m.due)}`, status: s.status, label: s.label })
                    }}
                    onMouseLeave={() => setTip(null)}>
                    <span className="block h-full w-full rounded-full ring-2 ring-[var(--surface-1)]" style={{ background: color }} />
                  </button>
                )
              })}
            </div>
          </div>
        ))}
      </div>
      {tip && (
        <div className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-lg border border-[var(--line)] bg-[var(--surface-2)] px-2.5 py-1.5 text-xs shadow-lg" style={{ left: tip.x, top: tip.y }}>
          <div>{tip.text}</div>
          <StatusChip status={tip.status}>{tip.label}</StatusChip>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-4 border-t border-[var(--line)] pt-3">
        <StatusChip status="good">Approved / paid</StatusChip>
        <StatusChip status="warning">Submitted or due within 14 days</StatusChip>
        <StatusChip status="serious">Changes requested</StatusChip>
        <StatusChip status="critical">Overdue</StatusChip>
        <StatusChip status="neutral">Not started</StatusChip>
      </div>
    </div>
  )
}
