// Every bounty on Kusama and Polkadot Asset Hub (classic Bounties and MultiAssetBounties), read from chain
// storage, with titles from Subsquare and USD prices from CoinGecko. Panels from the registry attach to them.
import { useQuery } from '@tanstack/react-query'
import { connect, assetOf, timeout, allowRemote, type KsmStatus } from './kusama'
import { bountyConfig, NETWORKS, type AssetInfo, type BountyPallet, type Network } from '../config'

export interface ChainBounty {
  network: Network
  pallet: BountyPallet
  id: number
  title: string
  value: bigint
  asset: AssetInfo
  status: KsmStatus | 'Proposed' | 'Approved'
  curator?: string
  usd: number | null
}

/* eslint-disable @typescript-eslint/no-explicit-any */
async function titles(network: Network, kind: 'bounties' | 'multi-asset-bounties'): Promise<Map<number, string>> {
  try {
    const r = await timeout(fetch(`${NETWORKS[network].subsquareApi}/treasury/${kind}?page_size=100`), 15_000, 'Subsquare')
    const j = (await r.json()) as { items: { bountyIndex: number; title?: string }[] }
    return new Map(j.items.map((i) => [i.bountyIndex, i.title ?? '']))
  } catch { return new Map() }
}

async function prices(): Promise<Record<string, number>> {
  try {
    const r = await timeout(fetch('https://api.coingecko.com/api/v3/simple/price?ids=polkadot,kusama,tether,usd-coin&vs_currencies=usd'), 10_000, 'Price')
    const j = (await r.json()) as Record<string, { usd?: number }>
    return Object.fromEntries(Object.entries(j).map(([k, v]) => [k, v.usd ?? 0]))
  } catch { return {} }
}

async function forNetwork(network: Network, px: Record<string, number>): Promise<ChainBounty[]> {
  const K0 = bountyConfig({ network, pallet: 'bounties', bountyId: 0 })
  await allowRemote(K0)
  const { client } = await timeout(connect(K0), 20_000, `Connecting to ${NETWORKS[network].chain}`)
  const api = client.getUnsafeApi() as any
  const [classic, multi, tc, tm] = await Promise.all([
    api.query.Bounties.Bounties.getEntries().catch(() => []),
    api.query.MultiAssetBounties.Bounties.getEntries().catch(() => []),
    titles(network, 'bounties'),
    titles(network, 'multi-asset-bounties'),
  ])
  const out: ChainBounty[] = []
  const add = (pallet: BountyPallet, e: any, title: string | undefined) => {
    const id = Number(e.keyArgs[0])
    const K = bountyConfig({ network, pallet, bountyId: id })
    const asset = pallet === 'multiAssetBounties' ? assetOf(e.value.asset_kind, K).info : NETWORKS[network].native
    const value = BigInt(e.value.value)
    const p = px[asset.coingeckoId]
    out.push({
      network, pallet, id, title: title || `Bounty #${id}`, value, asset,
      status: e.value.status.type, curator: e.value.status.value?.curator,
      usd: p ? (Number(value / 10n ** 4n) / 10 ** (asset.decimals - 4)) * p : null,
    })
  }
  for (const e of classic) add('bounties', e, tc.get(Number(e.keyArgs[0])))
  for (const e of multi) add('multiAssetBounties', e, tm.get(Number(e.keyArgs[0])))
  return out
}

export async function fetchAllBounties(): Promise<{ list: ChainBounty[]; failed: Network[] }> {
  await allowRemote(bountyConfig({ network: 'kusama', pallet: 'bounties', bountyId: 0 }))
  const px = await prices()
  const nets: Network[] = ['kusama', 'polkadot']
  const rs = await Promise.allSettled(nets.map((n) => forNetwork(n, px)))
  return {
    list: rs.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])),
    failed: nets.filter((_, i) => rs[i].status === 'rejected'),
  }
}

export const useAllBounties = () => useQuery({ queryKey: ['allBounties'], queryFn: fetchAllBounties, staleTime: 60_000, refetchInterval: 120_000 })
