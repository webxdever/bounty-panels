// Live financials of a panel's on-chain bounty: a Kusama or Polkadot Asset Hub bounty, either from the
// MultiAssetBounties pallet or the classic Bounties/ChildBounties pallets.
//
// Two sources, merged:
//   - The chain itself (polkadot-api, no generated descriptors: the unsafe API reads the runtime's
//     own metadata). Authoritative for the bounty's value, status, live child bounties and the
//     DOT held by the bounty account.
//   - Subsquare's public API. Child bounties leave chain storage once paid, so the paid history,
//     titles and event timeline come from its indexer.
// Either may fail on its own; the page says which one answered. Inside the Polkadot app the host
// is asked first whether it serves Kusama Asset Hub itself, otherwise for outbound access to
// these domains.
import { useQuery } from '@tanstack/react-query'
import { AccountId, createClient, type PolkadotClient } from 'polkadot-api'
import { getWsProvider } from 'polkadot-api/ws'
import { getHostProvider, isChainSupported, requestPermission } from '@parity/product-sdk-host'
import { bountyConfig, type BountyConfig, type BountyTarget, type AssetInfo, ACTIVE } from '../config'
import { insideHost } from './signer'

// ── types ────────────────────────────────────────────────────────────────────

/** Pallet statuses (Bounties and ChildBounties share them), plus Paid/Canceled from the indexer. */
export type KsmStatus =
  | 'FundingAttempted' | 'Funded' | 'CuratorUnassigned' | 'Active' | 'RefundAttempted' | 'PayoutAttempted'
  | 'Paid' | 'Canceled' | 'Unknown'
export type PaymentStatus = 'Pending' | 'Attempted' | 'Failed' | 'Succeeded'

export interface KsmChild {
  index: number
  title: string
  value: bigint
  status: KsmStatus
  payment?: PaymentStatus
  curator?: string
  beneficiary?: string
  createdAt?: number // ms
  paidAt?: number // ms
  live: boolean // still in chain storage
}

export interface KsmEvent { at: number; child?: number; method: string; value?: bigint }

export interface KsmBounty {
  key: string
  asset: AssetInfo
  pot: string
  referendum?: number
  id: number
  title: string
  value: bigint
  status: KsmStatus
  curator?: string
  curatorProxies: { delegate: string; type: string }[]
  balance: bigint | null // DOT in the bounty account, live
  allocated: bigint // cumulative value given to child bounties (chain)
  paid: bigint // sum of child bounties paid out (indexer)
  children: KsmChild[]
  events: KsmEvent[]
  createdAt?: number
  priceUsd: number | null
  fetchedAt: number
  sources: { chain: string | null; indexer: string | null; price: string | null }
}

// ── formatting ───────────────────────────────────────────────────────────────

/** The asset of the bounty being shown (set when its data loads; formatting defaults to it). */
let shown: AssetInfo = { symbol: 'DOT', decimals: 10, coingeckoId: 'polkadot' }
const unit = (a: AssetInfo) => 10n ** BigInt(a.decimals)
/** Planck → whole units as a JS number (precision is plenty for display). */
export const toDot = (v: bigint, a: AssetInfo = shown) => Number(v / 10n ** 4n) / Number(unit(a) / 10n ** 4n)
export const fmtDot = (v: bigint, digits = 0, a: AssetInfo = shown) =>
  `${toDot(v, a).toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 })} ${a.symbol}`
export const fmtUsdApprox = (dot: bigint, price: number | null, a: AssetInfo = shown) =>
  price == null ? '' : `≈ $${Math.round(toDot(dot, a) * price).toLocaleString('en-US')}`

export const STATUS_LABEL: Record<KsmStatus, string> = {
  FundingAttempted: 'Funding in progress',
  Funded: 'Funded, curator not confirmed',
  CuratorUnassigned: 'No curator',
  Active: 'Active',
  RefundAttempted: 'Being refunded',
  PayoutAttempted: 'Paying out',
  Paid: 'Paid',
  Canceled: 'Canceled (refunded)',
  Unknown: 'Unknown',
}

const multi = (K: BountyConfig) => K.pallet === 'multiAssetBounties'
export const subsquareBountyUrl = (K: BountyConfig = ACTIVE.bounty) =>
  `${K.net.subsquare}/treasury/${multi(K) ? 'multi-asset-bounties' : 'bounties'}/${K.id}`
export const subsquareChildUrl = (i: number, K: BountyConfig = ACTIVE.bounty) =>
  `${K.net.subsquare}/treasury/${multi(K) ? 'multi-asset-child-bounties' : 'child-bounties'}/${K.id}_${i}`
export const accountUrl = (a: string, K: BountyConfig = ACTIVE.bounty) => `${K.net.explorer}/account/${a}`

// ── milestone ↔ child bounty link ───────────────────────────────────────────
// A milestone's payout reference (BountyPanel.markMilestonePaid) names the child bounty that paid it.
export const childRef = (i: number, K: BountyConfig = ACTIVE.bounty) => `${K.network === 'kusama' ? 'ksm' : 'dot'}-cb:${K.id}/${i}`
export function parseChildRef(ref: string | undefined, K: BountyConfig = ACTIVE.bounty): number | null {
  if (!ref) return null
  const m = ref.match(new RegExp(`^(?:ksm|dot)-cb:${K.id}/(\\d+)$`)) ?? ref.match(/child[- ]?bounty\s*#?\s*(\d+)/i)
  return m ? Number(m[1]) : null
}

// ── connection ───────────────────────────────────────────────────────────────

const clients = new Map<string, Promise<{ client: PolkadotClient; via: string }>>()
const remoteAsked = new Map<string, Promise<boolean>>()
const host = (u: string) => new URL(u).hostname

/** Inside the host, outbound requests need a "Remote" permission; ask once per network for its domains. */
export function allowRemote(K: BountyConfig): Promise<boolean> {
  if (!insideHost) return Promise.resolve(true)
  let p = remoteAsked.get(K.network)
  if (!p) {
    p = requestPermission({
      tag: 'Remote',
      value: { domains: [...K.net.rpcs.map(host), host(K.net.subsquareApi), 'api.coingecko.com'] },
    }).then((r) => r.ok && r.value, () => false)
    remoteAsked.set(K.network, p)
  }
  return p
}

/** A client for the bounty's chain (Kusama or Polkadot Asset Hub), shared per network. */
export function connect(K: BountyConfig) {
  let p = clients.get(K.network)
  if (!p) {
    p = (async () => {
      if (insideHost) {
        const supported = await isChainSupported(K.net.genesis).then((r) => r.ok && r.value, () => false)
        if (supported) {
          const provider = await getHostProvider(K.net.genesis)
          if (provider) return { client: createClient(provider), via: 'Polkadot app' }
        }
        await allowRemote(K)
      }
      return { client: createClient(getWsProvider([...K.net.rpcs])), via: host(K.net.rpcs[0]) }
    })().catch((e) => { clients.delete(K.network); throw e })
    clients.set(K.network, p)
  }
  return p
}

export const timeout = <T,>(p: Promise<T>, ms: number, what: string) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`${what} timed out`)), ms))])

const ss58For = (K: BountyConfig) => AccountId(K.net.ss58)
const hex = (b: unknown): string | undefined =>
  typeof b === 'string' ? b : b && typeof (b as { asHex?: () => string }).asHex === 'function' ? (b as { asHex: () => string }).asHex() : undefined

/** Find the AccountId32 inside a (chain or indexer) versioned beneficiary location. */
function beneficiaryOf(x: unknown, K: BountyConfig): string | undefined {
  const seen = new Set<unknown>()
  const walk = (v: unknown): string | undefined => {
    if (!v || typeof v !== 'object' || seen.has(v)) return
    seen.add(v)
    const o = v as Record<string, unknown>
    // chain: { type: 'AccountId32', value: { network, id: Binary } }   indexer: { accountId32: { network, id: '0x..' } }
    if (o.type === 'AccountId32' && o.value) return hexToSs58(hex((o.value as { id?: unknown }).id), K)
    if (o.accountId32) return hexToSs58(hex((o.accountId32 as { id?: unknown }).id), K)
    for (const k of Object.keys(o)) { const r = walk(o[k]); if (r) return r }
  }
  return walk(x)
}
const hexToSs58 = (h: string | undefined, K: BountyConfig) => {
  if (!h) return undefined
  try { return ss58For(K).dec(Uint8Array.from(h.replace(/^0x/, '').match(/../g)!.map((b) => parseInt(b, 16)))) } catch { return h }
}

// ── chain ────────────────────────────────────────────────────────────────────

interface ChainView {
  value: bigint; status: KsmStatus; curator?: string; balance: bigint; allocated: bigint; asset: AssetInfo
  children: KsmChild[]; proxies: { delegate: string; type: string }[]; via: string
}

/** The asset a multi-asset bounty is paid in, from its asset_kind (V4/V5 VersionedLocatableAsset). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function assetOf(kind: any, K: BountyConfig): { info: AssetInfo; balance: (api: any, who: string) => Promise<bigint> } {
  const id = kind?.value?.asset_id
  const inner = id?.interior
  const native = { info: K.net.native, balance: async (api: any, who: string) => BigInt((await api.query.System.Account.getValue(who)).data.free) }
  if (!id) return native
  if (id.parents === 1 && inner?.type === 'Here') return native
  if (id.parents === 2 && inner?.type === 'X1') {
    const net = inner.value?.value?.type as string | undefined
    const info: AssetInfo = net === 'Polkadot' ? { symbol: 'DOT', decimals: 10, coingeckoId: 'polkadot' }
      : net === 'Kusama' ? { symbol: 'KSM', decimals: 12, coingeckoId: 'kusama' } : { symbol: net ?? '?', decimals: 10, coingeckoId: '' }
    return { info, balance: async (api: any, who: string) => BigInt((await api.query.ForeignAssets.Account.getValue(id, who))?.balance ?? 0n) }
  }
  if (id.parents === 0 && inner?.type === 'X2') {
    const n = Number(inner.value?.[1]?.value ?? -1)
    const known: Record<number, AssetInfo> = { 1984: { symbol: 'USDT', decimals: 6, coingeckoId: 'tether' }, 1337: { symbol: 'USDC', decimals: 6, coingeckoId: 'usd-coin' } }
    return { info: known[n] ?? { symbol: `Asset ${n}`, decimals: 10, coingeckoId: '' }, balance: async (api: any, who: string) => BigInt((await api.query.Assets.Account.getValue(n, who))?.balance ?? 0n) }
  }
  return native
}

async function readChain(K: BountyConfig): Promise<ChainView> {
  const { client, via } = await timeout(connect(K), 20_000, `Connecting to ${K.net.chain}`)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const api = client.getUnsafeApi() as any
  const isMulti = multi(K)
  const q = isMulti ? api.query.MultiAssetBounties : api.query.Bounties
  const qc = isMulti ? api.query.MultiAssetBounties : api.query.ChildBounties
  const bounty: any = await timeout(q.Bounties.getValue(K.id), 25_000, `Reading ${K.net.chain}`)
  if (!bounty) throw new Error(`Bounty #${K.id} not found on ${K.net.chain}`)
  const asset = isMulti ? assetOf(bounty.asset_kind, K) : assetOf(null, K)
  const [bal, allocated, entries] = await timeout(Promise.all([
    asset.balance(api, K.pot).catch(() => 0n),
    isMulti ? qc.ChildBountiesValuePerParent.getValue(K.id) : qc.ChildrenCuratorFees?.getValue(K.id).then(() => 0n).catch(() => 0n),
    qc.ChildBounties.getEntries(K.id),
  ]), 25_000, `Reading ${K.net.chain}`)
  const curator: string | undefined = bounty.status?.value?.curator
  const proxies = curator
    ? (((await api.query.Proxy.Proxies.getValue(curator).catch(() => null))?.[0] ?? []) as { delegate: string; proxy_type: { type: string } }[])
        .map((p) => ({ delegate: p.delegate, type: p.proxy_type.type }))
    : []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const children: KsmChild[] = entries.map((e: any) => ({
    index: Number(e.keyArgs[1]),
    title: '',
    value: BigInt(e.value.value),
    status: e.value.status.type as KsmStatus,
    payment: e.value.status.value?.payment_status?.type as PaymentStatus | undefined,
    curator: e.value.status.value?.curator,
    beneficiary: beneficiaryOf(e.value.status.value?.beneficiary, K),
    live: true,
  }))
  const liveAllocated = children.filter((c) => c.status !== 'Canceled').reduce((t, c) => t + c.value, 0n)
  return {
    value: BigInt(bounty.value),
    status: bounty.status.type as KsmStatus,
    curator,
    balance: BigInt(bal),
    allocated: isMulti ? BigInt(allocated ?? 0n) : liveAllocated,
    asset: asset.info,
    children,
    proxies,
    via,
  }
}

// ── indexer (Subsquare) ─────────────────────────────────────────────────────

interface SqTimeline { method: string; indexer: { blockTime: number }; args?: Record<string, unknown> }
interface SqBounty { title: string; createdAt: string; referendumIndex?: number; onchainData: { value: number | string; curator?: string; state?: { state: string }; timeline: SqTimeline[] } }
interface SqChild {
  index: number; title: string; state: string; beneficiary?: unknown
  onchainData: { value: number | string; curator?: string; lastPaymentStatus?: string; timeline: SqTimeline[] }
}

/** Indexer titles are decoded from on-chain bytes; drop ones that aren't readable text. */
const cleanTitle = (t?: string) => (t && !/[\u0000-\u001f\ufffd]/.test(t) ? t : '')

const big = (v: unknown) => { try { return BigInt(String(v ?? 0).split('.')[0]) } catch { return 0n } }

async function readIndexer(K: BountyConfig) {
  await allowRemote(K)
  const kind = multi(K) ? 'multi-asset-' : ''
  const get = async <T,>(path: string): Promise<T> => {
    const r = await timeout(fetch(K.net.subsquareApi + path), 20_000, 'Subsquare')
    if (!r.ok) throw new Error(`Subsquare ${r.status}`)
    return r.json() as Promise<T>
  }
  const [b, c] = await Promise.all([
    get<SqBounty>(`/treasury/${kind}bounties/${K.id}`),
    get<{ items: SqChild[] }>(`/treasury/${kind}child-bounties?parentBountyId=${K.id}&page_size=100`),
  ])
  const events: KsmEvent[] = b.onchainData.timeline.map((t) => ({ at: t.indexer.blockTime, method: t.method, value: t.args?.value != null ? big(t.args.value) : undefined }))
  const children: KsmChild[] = c.items.map((i) => {
    for (const t of i.onchainData.timeline)
      events.push({ at: t.indexer.blockTime, child: i.index, method: t.method, value: t.args?.value != null ? big(t.args.value) : undefined })
    const paidAt = i.onchainData.timeline.find((t) => t.method === 'BountyPayoutProcessed')?.indexer.blockTime
    return {
      index: i.index,
      title: cleanTitle(i.title),
      value: big(i.onchainData.value),
      status: (i.state in STATUS_LABEL ? i.state : 'Unknown') as KsmStatus,
      payment: (i.onchainData.lastPaymentStatus ? i.onchainData.lastPaymentStatus[0].toUpperCase() + i.onchainData.lastPaymentStatus.slice(1) : undefined) as PaymentStatus | undefined,
      curator: i.onchainData.curator,
      beneficiary: beneficiaryOf(i.beneficiary, K),
      createdAt: i.onchainData.timeline[0]?.indexer.blockTime,
      paidAt,
      live: false,
    }
  })
  return {
    title: b.title,
    value: big(b.onchainData.value),
    status: (b.onchainData.state?.state ?? 'Unknown') as KsmStatus,
    curator: b.onchainData.curator,
    createdAt: Date.parse(b.createdAt) || undefined,
    referendum: b.referendumIndex,
    children,
    events,
  }
}

async function readPrice(K: BountyConfig, a: AssetInfo): Promise<number | null> {
  if (!a.coingeckoId) return null
  await allowRemote(K)
  const r = await timeout(fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${a.coingeckoId}&vs_currencies=usd`), 10_000, 'Price')
  const j = (await r.json()) as Record<string, { usd?: number }>
  return j[a.coingeckoId]?.usd ?? null
}

// ── merge ────────────────────────────────────────────────────────────────────

export async function fetchKsmBounty(K: BountyConfig): Promise<KsmBounty> {
  const [chain, idx] = await Promise.allSettled([readChain(K), readIndexer(K)])
  const c = chain.status === 'fulfilled' ? chain.value : null
  const s = idx.status === 'fulfilled' ? idx.value : null
  if (!c && !s) {
    const why = (r: PromiseSettledResult<unknown>) => (r.status === 'rejected' ? String((r.reason as Error)?.message ?? r.reason) : '')
    throw new Error(`Couldn't reach ${K.net.chain} (${why(chain)}) or Subsquare (${why(idx)})`)
  }
  const asset = c?.asset ?? (multi(K) ? { symbol: 'DOT', decimals: 10, coingeckoId: 'polkadot' } : K.net.native)
  const p = await readPrice(K, asset).catch(() => null)
  const byIndex = new Map<number, KsmChild>()
  for (const ch of s?.children ?? []) byIndex.set(ch.index, ch)
  for (const ch of c?.children ?? []) {
    const old = byIndex.get(ch.index)
    byIndex.set(ch.index, { ...old, ...ch, title: old?.title || ch.title, beneficiary: ch.beneficiary ?? old?.beneficiary, createdAt: old?.createdAt })
  }
  const children = [...byIndex.values()].sort((a, b) => b.index - a.index)
  const paid = children.filter((ch) => ch.status === 'Paid').reduce((t, ch) => t + ch.value, 0n)
  const allocatedIdx = children.filter((ch) => ch.status !== 'Canceled').reduce((t, ch) => t + ch.value, 0n)
  return {
    key: K.key,
    asset,
    pot: K.pot,
    referendum: s?.referendum,
    id: K.id,
    title: s?.title ?? `Bounty #${K.id}`,
    value: c?.value ?? s!.value,
    status: c?.status ?? s!.status,
    curator: c?.curator ?? s?.curator,
    curatorProxies: c?.proxies ?? [],
    balance: c ? c.balance : null,
    allocated: c ? c.allocated : allocatedIdx,
    paid,
    children,
    events: (s?.events ?? []).sort((a, b) => b.at - a.at),
    createdAt: s?.createdAt,
    priceUsd: p,
    fetchedAt: Date.now(),
    sources: { chain: c?.via ?? null, indexer: s ? 'Subsquare' : null, price: p != null ? 'CoinGecko' : null },
  }
}

export function useKsmBounty(target?: BountyTarget) {
  const K = target ? bountyConfig(target) : ACTIVE.bounty
  return useQuery({
    queryKey: ['ksm-bounty', K.key],
    queryFn: async () => {
      const b = await fetchKsmBounty(K)
      if (K.key === ACTIVE.bounty.key) shown = b.asset
      return b
    },
    staleTime: 30_000, refetchInterval: 60_000, retry: 1,
  })
}

/** Where the bounty's value sits right now, for the allocation bar. */
export function allocation(b: KsmBounty) {
  const paid = b.paid
  const inChildren = b.allocated > paid ? b.allocated - paid : 0n
  const unallocated = b.value > b.allocated ? b.value - b.allocated : 0n
  return { paid, inChildren, unallocated }
}

export const EVENT_LABEL: Record<string, string> = {
  BountyCreated: 'Bounty created',
  ChildBountyCreated: 'Child bounty created',
  BountyFundingProcessed: 'Funds transferred in',
  BountyBecameActive: 'Curator accepted',
  CuratorProposed: 'Curator proposed',
  CuratorUnassigned: 'Curator removed',
  BountyAwarded: 'Awarded to a beneficiary',
  BountyPayoutProcessed: 'Paid out',
  BountyRefundProcessed: 'Refunded',
  BountyCanceled: 'Closed',
  PaymentFailed: 'Payment failed',
  Paid: 'Payment sent',
  BountyValueIncreased: 'Value increased',
}
