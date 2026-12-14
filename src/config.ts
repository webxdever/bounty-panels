// The one place for network + deployment values (PCF Products Devnet, Paseo Asset Hub), plus the
// bounty chains a panel can point at (Kusama and Polkadot Asset Hub).
import deployed from '../scripts/deployed.json'
import { AccountId } from 'polkadot-api'

export const DOT_DOMAIN = 'cvisionfund02'
export const PRODUCT_ID = `${DOT_DOMAIN}.dot`
export const APP_NAME = 'Bounty Panels'

export const CHAIN_ID = 420420417
export const ETH_RPC = 'https://eth-rpc-testnet.polkadot.io'
export const EXPLORER = 'https://blockscout-testnet.polkadot.io'
export const SYMBOL = 'PAS'
/** Websocket for local-dev writes only (see lib/devWrite.ts); inside the host the host's connection is used. */
export const DEV_WS_RPC = 'wss://asset-hub-paseo-rpc.n.dwellir.com'

/** BountyRegistry: the list of bounty panels (scripts/deploy.ts registry). */
export const REGISTRY = ((deployed as { registry?: string }).registry ?? '') as `0x${string}` | ''
/** BountyDirectory on the devnet (scripts/deploy.ts directory): used for demo bounties (DEMO_AUTHORITY). */
export const DEVNET_DIRECTORY = ((deployed as { directory?: string }).directory ?? '') as `0x${string}` | ''
/** Demo only: bounties whose roster is read from a stand-in curator account and the BountyDirectory on the devnet
 *  instead of the bounty's own chain (set by scripts/demo/seed.ts), so the whole flow can be shown with demo signers. */
export const DEMO_AUTHORITY = (deployed as { demoAuthority?: Record<string, { curator: string; governance?: string }> }).demoAuthority
/** Panels known at build time (the registry is the live list). */
export const KNOWN_PANELS = ((deployed as { panels?: { address: string }[] }).panels ?? []).map((p) => p.address.toLowerCase() as `0x${string}`)

export const loadDescriptor = () =>
  import('@parity/product-sdk-descriptors/devnet-asset-hub').then((m) => m.devnet_asset_hub)

// ── bounty chains ──

export interface AssetInfo { symbol: string; decimals: number; coingeckoId: string }
export type Network = 'kusama' | 'polkadot'
export type BountyPallet = 'multiAssetBounties' | 'bounties'
export interface BountyTarget { network: string; pallet: string; bountyId: number }

export const NETWORKS = {
  kusama: {
    chain: 'Kusama Asset Hub',
    genesis: '0x48239ef607d7928874027a43a67689209727dfb3d3dc5e5b03a39bdc2eda771a' as `0x${string}`,
    rpcs: ['wss://kusama-asset-hub-rpc.polkadot.io'],
    ss58: 2,
    native: { symbol: 'KSM', decimals: 12, coingeckoId: 'kusama' } as AssetInfo,
    subsquare: 'https://kusama.subsquare.io',
    subsquareApi: 'https://kusama-api.subsquare.io',
    explorer: 'https://assethub-kusama.subscan.io',
    multix: 'https://multix.chainsafe.io/?network=asset-hub-kusama',
    /** BountyDirectory on this chain ('' until it is deployed there). */
    directory: '' as `0x${string}` | '',
  },
  polkadot: {
    chain: 'Polkadot Asset Hub',
    genesis: '0x68d56f15f85d3136970ec16946040bc1752654e906147f7e43e9d539d7c3de2f' as `0x${string}`,
    rpcs: ['wss://polkadot-asset-hub-rpc.polkadot.io'],
    ss58: 0,
    native: { symbol: 'DOT', decimals: 10, coingeckoId: 'polkadot' } as AssetInfo,
    subsquare: 'https://polkadot.subsquare.io',
    subsquareApi: 'https://polkadot-api.subsquare.io',
    explorer: 'https://assethub-polkadot.subscan.io',
    multix: 'https://multix.chainsafe.io/?network=asset-hub-polkadot',
    directory: '' as `0x${string}` | '',
  },
} as const

export interface BountyConfig {
  key: string
  network: Network
  pallet: BountyPallet
  id: number
  net: (typeof NETWORKS)[Network]
  /** The bounty's own account, which holds its unallocated funds. */
  pot: string
}

/** The bounty account: PalletId "py/trsry" ‖ "mbt" (multi-asset) or "bt" (classic) ‖ id (u32 LE), as a sub-account. */
function bountyAccount(network: Network, pallet: BountyPallet, id: number): string {
  const b = new Uint8Array(32)
  const head = new TextEncoder().encode('modlpy/trsry' + (pallet === 'multiAssetBounties' ? 'mbt' : 'bt'))
  b.set(head)
  new DataView(b.buffer).setUint32(head.length, id, true)
  return AccountId(NETWORKS[network].ss58).dec(b)
}

export function bountyConfig(t: BountyTarget): BountyConfig {
  const network: Network = t.network === 'polkadot' ? 'polkadot' : 'kusama'
  const pallet: BountyPallet = t.pallet === 'bounties' ? 'bounties' : 'multiAssetBounties'
  return { key: `${network}/${pallet}/${t.bountyId}`, network, pallet, id: t.bountyId, net: NETWORKS[network], pot: bountyAccount(network, pallet, t.bountyId) }
}

export const bountyLabel = (K: BountyConfig) =>
  `${K.network === 'kusama' ? 'Kusama' : 'Polkadot'} ${K.pallet === 'multiAssetBounties' ? 'multi-asset bounty' : 'bounty'} #${K.id}`

// ── the panel being viewed ──
// Pages read the active panel through these live bindings; BountyLayout sets them from the URL before
// rendering its pages (each panel also gets its own query cache, so nothing mixes between panels).

export let CONTRACT: `0x${string}` | '' = ''
export const ACTIVE: { panel: `0x${string}` | ''; name: string; bounty: BountyConfig } = {
  panel: '', name: '', bounty: bountyConfig({ network: 'kusama', pallet: 'multiAssetBounties', bountyId: 3 }),
}
export function setActivePanel(panel: `0x${string}`, name: string, target: BountyTarget) {
  CONTRACT = panel
  ACTIVE.panel = panel
  ACTIVE.name = name
  if (ACTIVE.bounty.key !== bountyConfig(target).key) ACTIVE.bounty = bountyConfig(target)
}
