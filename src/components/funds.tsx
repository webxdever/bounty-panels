// Charts and small parts for the panel's on-chain bounty financials.
// Allocation bar: one ordered single-hue ramp (unallocated gray → allocated light → paid accent),
// with a legend that carries every value, so identity never rests on color alone.
import { useState, type ReactNode } from 'react'
import { Link } from './links'
import { StatusChip, type Status } from './ui'
import {
  useKsmBounty, allocation, fmtDot, fmtUsdApprox, toDot, parseChildRef, subsquareChildUrl, STATUS_LABEL,
  type KsmBounty, type KsmChild,
} from '../lib/kusama'
import { ACTIVE, bountyLabel } from '../config'
import { fmtUsd } from '../lib/bounty'

export const FUND_COLORS = { paid: '#338ced', inChildren: '#9cc8f7', unallocated: '#5a5a5a' } as const

export function childStatus(c: Pick<KsmChild, 'status' | 'payment'>): { status: Status; label: string } {
  if (c.payment === 'Failed') return { status: 'critical', label: c.status === 'FundingAttempted' ? 'Funding failed: retry needed' : 'Payment failed: retry needed' }
  if (c.status === 'Paid') return { status: 'good', label: 'Paid' }
  if (c.status === 'PayoutAttempted' || c.status === 'FundingAttempted') return { status: 'warning', label: STATUS_LABEL[c.status] }
  if (c.status === 'CuratorUnassigned') return { status: 'serious', label: STATUS_LABEL[c.status] }
  return { status: 'neutral', label: STATUS_LABEL[c.status] }
}

/** Horizontal stacked bar of where the bounty's value sits, with hover tooltips and a value legend. */
export function AllocationBar({ b }: { b: KsmBounty }) {
  const a = allocation(b)
  const [hover, setHover] = useState<string | null>(null)
  const total = toDot(b.value, b.asset) || 1
  const parts = [
    { key: 'paid', label: 'Paid out', v: a.paid, color: FUND_COLORS.paid, note: 'sent to grantees through child bounties' },
    { key: 'inChildren', label: 'In child bounties', v: a.inChildren, color: FUND_COLORS.inChildren, note: 'set aside for a grant, not yet paid' },
    { key: 'unallocated', label: 'Unallocated', v: a.unallocated, color: FUND_COLORS.unallocated, note: 'still free in the bounty' },
  ]
  const shown = parts.filter((p) => p.v > 0n)
  return (
    <div>
      <div className="relative flex h-7 w-full gap-[2px]" role="img" aria-label={parts.map((p) => `${p.label} ${fmtDot(p.v, 0, b.asset)}`).join(', ')}>
        {shown.map((p, i) => {
          const pct = (toDot(p.v, b.asset) / total) * 100
          return (
            <div key={p.key} className="relative h-full" style={{ width: `${Math.max(pct, 0.6)}%` }}
              onMouseEnter={() => setHover(p.key)} onMouseLeave={() => setHover(null)}>
              <div className="h-full" style={{
                background: p.color, opacity: hover && hover !== p.key ? 0.45 : 1,
                borderTopLeftRadius: i === 0 ? 4 : 0, borderBottomLeftRadius: i === 0 ? 4 : 0,
                borderTopRightRadius: i === shown.length - 1 ? 4 : 0, borderBottomRightRadius: i === shown.length - 1 ? 4 : 0,
              }} />
              {hover === p.key && (
                <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 w-56 -translate-x-1/2 rounded-lg border border-[var(--line)] bg-[var(--surface-2)] p-2 text-xs shadow-lg">
                  <div className="font-medium">{p.label}</div>
                  <div className="tabular-nums">{fmtDot(p.v, 0, b.asset)} · {pct.toFixed(1)}%</div>
                  {b.priceUsd != null && <div className="muted tabular-nums">{fmtUsdApprox(p.v, b.priceUsd)}</div>}
                  <div className="muted">{p.note}</div>
                </div>
              )}
            </div>
          )
        })}
      </div>
      <ul className="mt-3 grid gap-2 sm:grid-cols-3">
        {parts.map((p) => (
          <li key={p.key} className="flex items-start gap-2 text-sm" onMouseEnter={() => setHover(p.key)} onMouseLeave={() => setHover(null)}>
            <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: p.color }} />
            <span>
              <span className="muted">{p.label}</span>
              <span className="block font-medium tabular-nums">{fmtDot(p.v, 0, b.asset)} <span className="text-xs muted">{((toDot(p.v, b.asset) / total) * 100).toFixed(1)}%</span></span>
              {b.priceUsd != null && <span className="block text-xs muted tabular-nums">{fmtUsdApprox(p.v, b.priceUsd)}</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * Two bars on one USD axis: what the bounty still holds (not yet paid out, at today's price) and
 * what accepted grants are still owed. Needs a price; without one the caller shows DOT only.
 */
export function CoverageBars({ fundsUsd, owedUsd }: { fundsUsd: number; owedUsd: number }) {
  const max = Math.max(fundsUsd, owedUsd, 1)
  const rows = [
    { label: 'Not yet paid out', v: fundsUsd, color: FUND_COLORS.paid, note: 'bounty value minus payouts, at today’s DOT price' },
    { label: 'Owed to accepted grants', v: owedUsd, color: FUND_COLORS.inChildren, note: 'accepted applications minus milestones already paid' },
  ]
  const [hover, setHover] = useState<number | null>(null)
  return (
    <div className="space-y-3">
      {rows.map((r, i) => (
        <div key={r.label} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} className="relative">
          <div className="mb-1 flex justify-between text-sm"><span className="muted">{r.label}</span><span className="font-medium tabular-nums">{fmtUsd(Math.round(r.v))}</span></div>
          <div className="h-3 w-full rounded bg-[var(--surface-2)]">
            <div className="h-full rounded" style={{ width: `${Math.max((r.v / max) * 100, r.v > 0 ? 0.8 : 0)}%`, background: r.color }} />
          </div>
          {hover === i && <div className="mt-1 text-xs muted">{r.note}</div>}
        </div>
      ))}
    </div>
  )
}

/** Shows a milestone's payout reference; a child bounty becomes a live status + link. */
export function PayoutRef({ text: refText }: { text: string }) {
  const idx = parseChildRef(refText)
  const ksm = useKsmBounty()
  if (idx == null) return <span>Payout reference: {refText}</span>
  const c = ksm.data?.children.find((x) => x.index === idx)
  const s = c ? childStatus(c) : null
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <span>Paid through</span>
      <a className="text-[var(--accent)] hover:underline" href={subsquareChildUrl(idx)} target="_blank" rel="noreferrer">child bounty #{idx}</a>
      {c && <span className="tabular-nums">· {fmtDot(c.value, 2)}</span>}
      {s ? <StatusChip status={s.status}>{s.label} on {ACTIVE.bounty.net.chain}</StatusChip> : ksm.isLoading ? <span>· checking…</span> : <span>· not found on {ACTIVE.bounty.net.chain} yet</span>}
    </span>
  )
}

/** Compact strip for the main dashboard, linking to the full Funds page. */
export function FundsStrip() {
  const q = useKsmBounty()
  const b = q.data
  return (
    <Link to="/funds" className="card block p-4 transition hover:border-[var(--accent)]">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">Bounty funds <span className="text-xs font-normal muted">live from {ACTIVE.bounty.net.chain} · {bountyLabel(ACTIVE.bounty)}</span></h2>
        <span className="text-sm text-[var(--accent)]">Financials →</span>
      </div>
      {b ? <AllocationBar b={b} /> : q.error ? <p className="text-sm muted">Couldn't load the bounty's funds right now.</p> : <p className="text-sm muted">Reading {ACTIVE.bounty.net.chain}…</p>}
    </Link>
  )
}

export function Ext({ href, children }: { href: string; children: ReactNode }) {
  return <a className="text-[var(--accent)] hover:underline" href={href} target="_blank" rel="noreferrer">{children}</a>
}
