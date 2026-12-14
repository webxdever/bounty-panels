import { useEffect, useState, type ReactNode } from 'react'
import { PIPELINE, STAGE_LABEL, MSTATUS_LABEL, type StageName, type MStatusName, fmtDuration } from '../lib/bounty'

export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => { const t = setInterval(() => setNow(Date.now() / 1000), ms); return () => clearInterval(t) }, [ms])
  return now
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`card p-5 ${className}`}>{children}</div>
}

export function Button({
  children, onClick, kind = 'primary', disabled, busy, className = '', type = 'button',
}: {
  children: ReactNode; onClick?: () => void; kind?: 'primary' | 'ghost' | 'danger' | 'good'; disabled?: boolean; busy?: boolean
  className?: string; type?: 'button' | 'submit'
}) {
  const styles = {
    primary: 'bg-[var(--accent)] text-white hover:brightness-110',
    ghost: 'border border-[var(--line)] hover:bg-[var(--surface-2)]',
    danger: 'bg-[var(--critical)] text-white hover:brightness-110',
    good: 'bg-[var(--good)] text-white hover:brightness-110',
  }[kind]
  return (
    <button type={type} onClick={onClick} disabled={disabled || busy}
      className={`rounded-lg px-3.5 py-2 text-sm font-medium transition disabled:opacity-40 disabled:cursor-not-allowed ${styles} ${className}`}>
      {busy ? 'Waiting for signature…' : children}
    </button>
  )
}

export function StageBadge({ stage }: { stage: StageName }) {
  const tone: Partial<Record<StageName, string>> = {
    Accepted: 'var(--good)', Completed: 'var(--good)', Rejected: 'var(--critical)', Clarification: 'var(--warning)',
    Voting: 'var(--accent)', Withdrawn: 'var(--text-secondary)',
  }
  const icon: Partial<Record<StageName, string>> = { Accepted: '✓', Completed: '✓✓', Rejected: '✕', Clarification: '?', Voting: '⚖', Withdrawn: '↩' }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface-2)] px-2.5 py-0.5 text-xs">
      <span style={{ color: tone[stage] ?? 'var(--text-secondary)' }}>{icon[stage] ?? '•'}</span>
      {STAGE_LABEL[stage]}
    </span>
  )
}

/** Progress along Applied → Under review → Voting → Accepted → Completed, with the off-path states. */
export function Stepper({ stage }: { stage: StageName }) {
  const offPath = stage === 'Rejected' || stage === 'Withdrawn'
  const effective: StageName = stage === 'Clarification' ? 'UnderReview' : stage
  const idx = offPath ? -1 : PIPELINE.indexOf(effective)
  return (
    <div className="flex items-center gap-1" aria-label={`Stage: ${STAGE_LABEL[stage]}`}>
      {PIPELINE.map((s, i) => {
        const done = idx >= i
        return (
          <div key={s} className="flex flex-1 flex-col gap-1">
            <div className="h-1.5 rounded-full" style={{ background: done ? 'var(--accent)' : 'var(--surface-2)' }} />
            <span className={`text-[10px] ${idx === i ? 'text-[var(--text-primary)]' : 'muted'}`}>
              {s === 'UnderReview' && stage === 'Clarification' ? 'Questions out' : STAGE_LABEL[s]}
            </span>
          </div>
        )
      })}
      {offPath && <span className="ml-2"><StageBadge stage={stage} /></span>}
    </div>
  )
}

export type Status = 'good' | 'warning' | 'serious' | 'critical' | 'neutral'
const STATUS_ICON: Record<Status, string> = { good: '✓', warning: '◷', serious: '!', critical: '⚠', neutral: '○' }
export function StatusChip({ status, children }: { status: Status; children: ReactNode }) {
  const color = status === 'neutral' ? 'var(--text-secondary)' : `var(--${status})`
  return (
    <span className="inline-flex items-center gap-1 text-xs">
      <span style={{ color }} aria-hidden>{STATUS_ICON[status]}</span>{children}
    </span>
  )
}

export function milestoneStatus(status: MStatusName, due: number, now: number): { status: Status; label: string } {
  if (status === 'Paid') return { status: 'good', label: MSTATUS_LABEL.Paid }
  if (status === 'Approved') return { status: 'good', label: MSTATUS_LABEL.Approved }
  if (status === 'Submitted') return { status: 'warning', label: MSTATUS_LABEL.Submitted }
  if (status === 'ChangesRequested') return { status: 'serious', label: MSTATUS_LABEL.ChangesRequested }
  if (due && due < now) return { status: 'critical', label: `Overdue by ${fmtDuration(now - due)}` }
  if (due && due - now < 14 * 86400) return { status: 'warning', label: `Due in ${fmtDuration(due - now)}` }
  return { status: 'neutral', label: MSTATUS_LABEL.Pending }
}

export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null
  const msg = error instanceof Error ? error.message : String(error)
  return <p className="mt-2 break-words text-sm text-[var(--critical)]">{msg.length > 400 ? msg.slice(0, 400) + '…' : msg}</p>
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-dashed border-[var(--line)] p-6 text-center text-sm muted">{children}</div>
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="card p-4">
      <div className="label">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      {sub && <div className="mt-0.5 text-xs muted">{sub}</div>}
    </div>
  )
}

/** A section that starts collapsed and renders its children only once opened (so nothing loads until then). */
export function Collapsible({ title, summary, children, defaultOpen = false }: {
  title: ReactNode; summary?: ReactNode; children: ReactNode; defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section className="rounded-2xl border border-[var(--line)]">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-3 rounded-2xl px-4 py-3 text-left hover:bg-[var(--surface-2)]">
        <span className="flex items-baseline gap-2">
          <span aria-hidden className={`inline-block text-xs muted transition-transform ${open ? 'rotate-90' : ''}`}>▶</span>
          <span className="font-semibold">{title}</span>
        </span>
        {summary && <span className="text-xs muted">{summary}</span>}
      </button>
      {open && <div className="space-y-2 px-4 pb-4">{children}</div>}
    </section>
  )
}
