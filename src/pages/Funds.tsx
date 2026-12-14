// Public financials: the panel's on-chain bounty (Kusama or Polkadot) next to what the panel has
// committed in this app. Read-only; payouts happen on that chain through child bounties and the panel
// links each one to the milestone it paid.
import { useMemo } from 'react'
import { Link } from '../components/links'
import { Card, Stat, Empty, StatusChip, ErrorText } from '../components/ui'
import { AllocationBar, CoverageBars, childStatus, Ext } from '../components/funds'
import {
  useKsmBounty, fmtDot, fmtUsdApprox, toDot, parseChildRef, subsquareBountyUrl, subsquareChildUrl, accountUrl,
  STATUS_LABEL, EVENT_LABEL, type KsmBounty,
} from '../lib/kusama'
import { useApplications, useAllMilestones, fmtUsd, short } from '../lib/bounty'
import { ACTIVE, bountyLabel } from '../config'
import { parsePayoutTag } from '../lib/payout'

const when = (ms?: number) => (ms ? new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—')

export default function Funds() {
  const K = ACTIVE.bounty
  const q = useKsmBounty()
  const apps = useApplications()
  const ms = useAllMilestones(apps.data)
  const b = q.data

  // App-side commitments (USD) and which milestone each child bounty paid.
  const app = useMemo(() => {
    const list = apps.data ?? []
    const accepted = list.filter((a) => a.stage === 'Accepted' || a.stage === 'Completed')
    const all = Object.entries(ms.data ?? {}).flatMap(([id, l]) => l.map((m, i) => ({ id: Number(id), i, m })))
    const paidUsd = all.filter((x) => x.m.status === 'Paid').reduce((t, x) => t + Number(x.m.amount), 0)
    const awardedUsd = accepted.reduce((t, a) => t + Number(a.amount), 0)
    const linked = new Map<number, { id: number; i: number; title: string; appTitle: string }>()
    for (const x of all) {
      const c = parseChildRef(x.m.paymentRef)
      if (c != null) linked.set(c, { id: x.id, i: x.i, title: x.m.title, appTitle: list.find((a) => a.id === x.id)?.title ?? '' })
    }
    // child bounties the payout assistant tagged with this panel's application and milestone
    for (const c of b?.children ?? []) {
      const t = parsePayoutTag(c.title, ACTIVE.panel)
      const m = t && ms.data?.[t.app]?.[t.milestone]
      if (t && m && !linked.has(c.index)) linked.set(c.index, { id: t.app, i: t.milestone, title: m.title, appTitle: list.find((a) => a.id === t.app)?.title ?? '' })
    }
    return { awardedUsd, paidUsd, owedUsd: Math.max(awardedUsd - paidUsd, 0), linked }
  }, [apps.data, ms.data, b])

  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Funds</h1>
          <p className="mt-1 max-w-2xl muted">
            {ACTIVE.name} is {bountyLabel(K)}{b ? `, held in ${b.asset.symbol}` : ''} on {K.net.chain}.
            These figures are read live from that chain. This app never holds or moves funds: the curators pay out there through child bounties and link each payment to the milestone it paid.
          </p>
        </div>
        <div className="flex gap-2 text-sm">
          <a className="rounded-lg border border-[var(--line)] px-3 py-2" href={subsquareBountyUrl()} target="_blank" rel="noreferrer">Subsquare ↗</a>
          <a className="rounded-lg border border-[var(--line)] px-3 py-2" href={accountUrl(K.pot)} target="_blank" rel="noreferrer">Bounty account ↗</a>
        </div>
      </section>

      {q.isLoading && <p className="muted">Reading {K.net.chain}…</p>}
      {q.error && <Card><p className="text-sm">Couldn't read the bounty right now.</p><ErrorText error={q.error} /></Card>}

      {b && (
        <>
          <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Bounty value" value={fmtDot(b.value)} sub={fmtUsdApprox(b.value, b.priceUsd) || 'approved by referendum'} />
            <Stat label="In the bounty account" value={b.balance == null ? '—' : fmtDot(b.balance)}
              sub={b.balance == null ? 'chain not reachable; indexer data only' : fmtUsdApprox(b.balance, b.priceUsd) || 'live balance'} />
            <Stat label="Given to child bounties" value={fmtDot(b.allocated)} sub={`${b.children.length} child ${b.children.length === 1 ? 'bounty' : 'bounties'}`} />
            <Stat label="Paid out" value={fmtDot(b.paid)} sub={b.value ? `${((toDot(b.paid) / toDot(b.value)) * 100).toFixed(1)}% of the bounty` : ''} />
          </section>

          <section className="grid gap-4 lg:grid-cols-5">
            <Card className="lg:col-span-3">
              <h2 className="mb-4 font-semibold">Where the bounty's money is</h2>
              <AllocationBar b={b} />
            </Card>
            <Card className="lg:col-span-2">
              <h2 className="mb-1 font-semibold">Grants owed vs funds left</h2>
              <p className="mb-4 text-xs muted">Accepted applications are priced in USD; the bounty holds {b.asset.symbol}.</p>
              {b.priceUsd != null ? (
                <>
                  <CoverageBars fundsUsd={toDot(b.value - b.paid) * b.priceUsd} owedUsd={app.owedUsd} />
                  <p className="mt-3 text-xs muted">
                    Awarded {fmtUsd(app.awardedUsd)} · paid {fmtUsd(app.paidUsd)} · {b.asset.symbol} at ${b.priceUsd.toLocaleString('en-US', { maximumFractionDigits: 4 })} ({b.sources.price})
                  </p>
                </>
              ) : (
                <p className="text-sm muted">No {b.asset.symbol} price available right now. Awarded {fmtUsd(app.awardedUsd)}, still owed {fmtUsd(app.owedUsd)}.</p>
              )}
            </Card>
          </section>

          <ChildBounties b={b} linked={app.linked} />

          <section className="grid gap-4 lg:grid-cols-5">
            <Card className="lg:col-span-3">
              <h2 className="mb-3 font-semibold">On-chain activity</h2>
              {b.events.length ? (
                <ol className="relative space-y-3 border-l border-[var(--line)] pl-4">
                  {b.events.slice(0, 30).map((e, i) => (
                    <li key={i} className="relative">
                      <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-[var(--accent)] ring-4 ring-[var(--surface-1)]" />
                      <div className="text-sm">
                        {e.child != null ? <><Ext href={subsquareChildUrl(e.child)}>Child bounty #{e.child}</Ext>: </> : 'Bounty: '}
                        {EVENT_LABEL[e.method] ?? e.method}
                        {e.value != null && <span className="tabular-nums"> · {fmtDot(e.value, 2)}</span>}
                      </div>
                      <div className="text-xs muted">{new Date(e.at).toLocaleString()}</div>
                    </li>
                  ))}
                </ol>
              ) : <Empty>No indexed activity yet.</Empty>}
            </Card>
            <Card className="lg:col-span-2">
              <h2 className="mb-3 font-semibold">About the bounty</h2>
              <dl className="space-y-2 text-sm">
                <Row k="Status">{STATUS_LABEL[b.status] ?? b.status}</Row>
                <Row k="Asset">{b.asset.symbol}, held on {K.net.chain}</Row>
                <Row k="Created">{when(b.createdAt)}{b.referendum != null && <> · <Ext href={`${K.net.subsquare}/referenda/${b.referendum}`}>Referendum #{b.referendum}</Ext></>}</Row>
                <Row k="Bounty account"><Ext href={accountUrl(K.pot)}>{short(K.pot)}</Ext></Row>
                {b.curator && <Row k="Curator account"><Ext href={accountUrl(b.curator)}>{short(b.curator)}</Ext></Row>}
                {b.curatorProxies.map((p) => (
                  <Row key={p.delegate} k={`↳ ${p.type} proxy`}><Ext href={accountUrl(p.delegate)}>{short(p.delegate)}</Ext></Row>
                ))}
              </dl>
              <p className="mt-4 text-xs muted">
                Sources: {[b.sources.chain && `${K.net.chain} via ${b.sources.chain}`, b.sources.indexer, b.sources.price && `price ${b.sources.price}`].filter(Boolean).join(' · ')}.
                Updated {new Date(b.fetchedAt).toLocaleTimeString()}.
              </p>
            </Card>
          </section>
        </>
      )}
    </div>
  )
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return <div className="flex justify-between gap-3"><dt className="muted">{k}</dt><dd className="text-right">{children}</dd></div>
}

function ChildBounties({ b, linked }: { b: KsmBounty; linked: Map<number, { id: number; i: number; title: string; appTitle: string }> }) {
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">Payouts (child bounties)</h2>
        <span className="text-xs muted">Each grant payment is a child bounty of #{b.id}, linked here to the milestone it paid.</span>
      </div>
      {b.children.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs muted">
                <th className="py-2 pr-3 font-normal">#</th>
                <th className="py-2 pr-3 font-normal">Title</th>
                <th className="py-2 pr-3 font-normal">Milestone</th>
                <th className="py-2 pr-3 text-right font-normal">Amount</th>
                <th className="py-2 pr-3 font-normal">Status</th>
                <th className="py-2 font-normal">Beneficiary</th>
              </tr>
            </thead>
            <tbody>
              {b.children.map((c) => {
                const s = childStatus(c)
                const l = linked.get(c.index)
                return (
                  <tr key={c.index} className="border-t border-[var(--line)] align-top">
                    <td className="py-2 pr-3 tabular-nums"><Ext href={subsquareChildUrl(c.index)}>{c.index}</Ext></td>
                    <td className="py-2 pr-3">{c.title || <span className="muted">untitled</span>}<div className="text-xs muted">{when(c.paidAt ?? c.createdAt)}</div></td>
                    <td className="py-2 pr-3">{l ? <Link className="text-[var(--accent)] hover:underline" to={`/app/${l.id}`}>#{l.id} · M{l.i + 1} {l.title}</Link> : <span className="muted">not linked</span>}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{fmtDot(c.value, 2)}<div className="text-xs muted">{fmtUsdApprox(c.value, b.priceUsd)}</div></td>
                    <td className="py-2 pr-3"><StatusChip status={s.status}>{s.label}</StatusChip></td>
                    <td className="py-2">{c.beneficiary ? <Ext href={accountUrl(c.beneficiary)}>{short(c.beneficiary)}</Ext> : <span className="muted">—</span>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : <Empty>No child bounties yet. The first grant payout will show up here.</Empty>}
    </Card>
  )
}
