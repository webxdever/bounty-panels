// Every bounty on Kusama and Polkadot, read from chain. A bounty links to its panel only when the bounty's
// curators named that panel in the directory on the bounty's chain (checked live, see lib/endorse.ts); other
// panels for it aren't listed. The rest show how to start one.
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueries } from '@tanstack/react-query'
import { useRegistry, usePanelSummary, type RegistryEntry } from '../lib/panels'
import { resolveEndorsement, standingOf, isListedOnDashboard, type Resolution } from '../lib/endorse'
import { EndorsementBadge } from '../components/Endorsement'
import { useAllBounties, type ChainBounty } from '../lib/allBounties'
import { fmtDot, subsquareBountyUrl } from '../lib/kusama'
import { bountyConfig, bountyLabel, NETWORKS } from '../config'
import { Card, ErrorText, StatusChip } from '../components/ui'
import { short } from '../lib/bounty'

type Filter = 'all' | 'kusama' | 'polkadot' | 'panel'
/** Proposed bounties aren't approved by governance yet, so they aren't listed. */
const shown = (b: ChainBounty) => b.status !== 'Proposed'
const keyOf = (b: { network: string; pallet: string; id?: number; bountyId?: number }) => `${b.network}/${b.pallet}/${b.id ?? b.bountyId}`
const usd = (n: number | null) => (n == null ? '' : `≈ $${Math.round(n).toLocaleString('en-US')}`)

export default function Home() {
  const reg = useRegistry()
  const all = useAllBounties()
  const [filter, setFilter] = useState<Filter>('panel')
  const panels = useMemo(() => {
    const m = new Map<string, RegistryEntry[]>()
    for (const e of reg.data ?? []) if (!e.delisted) m.set(keyOf(e), [...(m.get(keyOf(e)) ?? []), e])
    return m
  }, [reg.data])
  // one endorsement check per bounty that has any panel listed
  const keys = useMemo(() => [...panels.keys()], [panels])
  const checks = useQueries({
    queries: keys.map((k) => {
      const e = panels.get(k)![0]
      return { queryKey: ['endorsement', k], queryFn: () => resolveEndorsement({ network: e.network, pallet: e.pallet, bountyId: e.bountyId }), staleTime: 60_000, refetchInterval: 120_000, retry: 1 }
    }),
  })
  const endorsed = useMemo(() => {
    // bounty key → { the panel its curators name (if listed here), or the check's error }
    const m = new Map<string, { entry?: RegistryEntry; res?: Resolution; error?: unknown; loading: boolean }>()
    keys.forEach((k, i) => {
      const q = checks[i]
      const cur = q.data?.current?.panel
      m.set(k, { entry: cur ? panels.get(k)!.find((e) => e.panel === cur) : undefined, res: q.data, error: q.error, loading: q.isLoading })
    })
    return m
  }, [keys, checks, panels])
  const hasOfficial = (b: ChainBounty) => !!endorsed.get(keyOf(b))?.entry
  const hidden = keys.reduce((n, k) => n + (panels.get(k)!.length - (endorsed.get(k)?.entry ? 1 : 0)), 0)
  const list = useMemo(() => {
    const l = (all.data?.list ?? []).filter(shown)
    l.sort((a, b) => Number(hasOfficial(b)) - Number(hasOfficial(a)) || (b.usd ?? 0) - (a.usd ?? 0))
    return l.filter((b) => filter === 'all' || (filter === 'panel' ? hasOfficial(b) : b.network === filter))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all.data, endorsed, filter])
  const count = (f: Filter) => (all.data?.list ?? []).filter(shown).filter((b) => f === 'all' || (f === 'panel' ? hasOfficial(b) : b.network === f)).length

  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-2xl font-semibold">Bounties</h1>
        <p className="mt-1 max-w-3xl muted">
          Every treasury bounty on Kusama and Polkadot, read live from chain. Curators of a bounty can run a panel here:
          review applications, vote privately, track milestones and link every payout to the bounty's child bounties, in public.
        </p>
      </section>
      <div className="flex flex-wrap gap-2">
        {(['panel', 'all', 'kusama', 'polkadot'] as Filter[]).map((f) => (
          <button key={f} onClick={() => setFilter(f)}
            className={`rounded-full px-3 py-1 text-sm ${filter === f ? 'bg-[var(--accent)] text-white' : 'border border-[var(--line)] muted'}`}>
            {{ all: 'All bounties', kusama: 'Kusama', polkadot: 'Polkadot', panel: 'Official panels' }[f]} {all.data ? `(${count(f)})` : ''}
          </button>
        ))}
      </div>
      {all.isLoading && <p className="muted">Reading bounties from Kusama and Polkadot Asset Hub…</p>}
      {all.error && <ErrorText error={all.error} />}
      {!!all.data?.failed.length && <p className="text-sm text-[var(--warning)]">Couldn't reach {all.data.failed.map((n) => NETWORKS[n].chain).join(' and ')} right now.</p>}
      <div className="grid gap-4 md:grid-cols-2">
        {list.map((b) => {
          const x = endorsed.get(keyOf(b))
          return x?.entry ? <PanelCard key={x.entry.panel} e={x.entry} b={b} res={x.res} />
            : <BountyCard key={keyOf(b)} b={b} checking={!!x?.loading} checkError={x?.error} />
        })}
      </div>
      {all.data && !list.length && filter === 'panel' && (
        <p className="muted">
          {checks.some((q) => q.isLoading) ? 'Checking which bounties have an official panel…' : 'No bounty has an official panel yet.'}{' '}
          <button className="text-[var(--accent)] hover:underline" onClick={() => setFilter('all')}>See all bounties</button>
        </p>
      )}
      {hidden > 0 && (
        <p className="text-xs muted">
          {hidden} panel{hidden === 1 ? '' : 's'} on the registry {hidden === 1 ? "isn't" : "aren't"} named by {hidden === 1 ? 'its' : 'their'} bounty's
          curators, so {hidden === 1 ? "it isn't" : "they aren't"} listed. A panel is listed once the curators name it in the directory on the bounty's chain.
        </p>
      )}
      <Card className="p-5 text-sm">
        <h2 className="mb-2 font-medium">Start a panel for a bounty</h2>
        <p className="muted">
          A panel is a contract on the Polkadot product devnet for one bounty. Deploy one with
          <code className="mx-1">bun scripts/deploy.ts panel --network kusama --pallet bounties --id &lt;bounty&gt; --name "…" --controller &lt;multisig&gt;</code>
          and it's registered. It's listed here once the bounty's curators name it, with its curators, in the bounty directory on the
          bounty's chain: one call from their multisig (the panel's Governance page prepares it). A newer entry changes the roster or
          moves the panel, and it stops counting by itself if the curator changes or governance removes the proxy that wrote it.
        </p>
      </Card>
    </div>
  )
}

const statusChip = (s: ChainBounty['status']) =>
  s === 'Active' ? <StatusChip status="good">Active</StatusChip>
    : s === 'Proposed' || s === 'Approved' || s === 'Funded' || s === 'FundingAttempted' ? <StatusChip status="warning">{s}</StatusChip>
    : <StatusChip status="neutral">{s}</StatusChip>

function BountyCard({ b, checking, checkError }: { b: ChainBounty; checking?: boolean; checkError?: unknown }) {
  const K = bountyConfig({ network: b.network, pallet: b.pallet, bountyId: b.id })
  return (
    <div className="card p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate font-semibold" title={b.title}>{b.title}</h2>
          <p className="text-xs muted">{bountyLabel(K)}</p>
        </div>
        {statusChip(b.status)}
      </div>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-3 text-sm">
        <div>
          <div className="font-medium">{fmtDot(b.value, 0, b.asset)}</div>
          <div className="text-xs muted">{usd(b.usd)}{b.curator ? ` · curator ${short(b.curator)}` : ''}</div>
        </div>
        <div className="flex items-center gap-3 text-xs">
          <span className="muted" title={checkError ? String(checkError) : undefined}>
            {checking ? 'Checking for an official panel…' : checkError ? "Couldn't check its panels" : 'No official panel'}
          </span>
          <a className="text-[var(--accent)] hover:underline" href={subsquareBountyUrl(K)} target="_blank" rel="noreferrer">Subsquare ↗</a>
        </div>
      </div>
    </div>
  )
}

function PanelCard({ e, b, res }: { e: RegistryEntry; b: ChainBounty; res?: Resolution }) {
  const target = { network: e.network, pallet: e.pallet, bountyId: e.bountyId }
  const K = bountyConfig(target)
  const s = usePanelSummary(e.panel).data
  const standing = standingOf(e.panel, { controllerAccount: s?.controllerAccount, curators: s?.curatorList }, res)
  if (s && !isListedOnDashboard(standing)) return null
  return (
    <Link to={`/b/${e.panel}`} className="card block border-[var(--accent)]/50 p-5 transition hover:border-[var(--accent)]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold">{e.name}</h2>
          <p className="truncate text-xs muted">{bountyLabel(K)} · “{b.title}”</p>
        </div>
        <EndorsementBadge standing={standing} />
      </div>
      <div className="mt-4 grid grid-cols-3 gap-3 text-sm">
        <div><div className="text-xs muted">Bounty value</div><div className="font-medium">{fmtDot(b.value, 0, b.asset)}</div><div className="text-xs muted">{usd(b.usd)}</div></div>
        <div><div className="text-xs muted">Applications</div><div className="font-medium">{s?.applications ?? '…'}</div></div>
        <div><div className="text-xs muted">Panel</div><div className="font-medium">{s ? `${s.curators} curators` : '…'}</div><div className="text-xs muted">{s ? `${s.observers} observers` : ''}</div></div>
      </div>
      <div className="mt-3 text-sm text-[var(--accent)]">Open the panel →</div>
    </Link>
  )
}
