// The registry of bounty panels, and per-panel facts the bounty list and the controller check need.
import { useQuery } from '@tanstack/react-query'
import { readAt } from './chain'
import { REGISTRY, bountyConfig, type BountyTarget } from '../config'
import { accountBytes, toHex, bytesToSs58 } from './multisig'
import type { KsmBounty } from './kusama'

export interface RegistryEntry {
  panel: `0x${string}`
  network: string
  pallet: string
  bountyId: number
  name: string
  listedBy: `0x${string}`
  listedAt: number
  delisted: boolean
}

export async function fetchRegistry(): Promise<RegistryEntry[]> {
  if (!REGISTRY) return []
  const es = await readAt<any[]>(REGISTRY, 'registry', 'entries')
  return es.map((e) => ({
    panel: e.panel.toLowerCase(), network: e.network, pallet: e.pallet, bountyId: Number(e.bountyId), name: e.name,
    listedBy: e.listedBy.toLowerCase(), listedAt: Number(e.listedAt), delisted: e.delisted,
  }))
}
export const useRegistry = () => useQuery({ queryKey: ['registry'], queryFn: fetchRegistry, staleTime: 60_000 })

export interface PanelInfo { panel: `0x${string}`; name: string; target: BountyTarget }
export async function fetchPanelInfo(panel: `0x${string}`): Promise<PanelInfo> {
  const r = await readAt<{ network: string; pallet: string; bountyId: number; name: string }>(panel, 'panel', 'bountyRef')
  return { panel, name: r.name, target: { network: r.network, pallet: r.pallet, bountyId: Number(r.bountyId) } }
}
export const usePanelInfo = (panel?: `0x${string}`) =>
  useQuery({ queryKey: ['panelInfo', panel], queryFn: () => fetchPanelInfo(panel!), enabled: !!panel, staleTime: Infinity, retry: 1 })

export interface PanelSummary { controllerAccount: `0x${string}`; controller: `0x${string}`; epoch: number; curators: number; curatorList: `0x${string}`[]; observers: number; applications: number }
export async function fetchPanelSummary(panel: `0x${string}`): Promise<PanelSummary> {
  const [controllerAccount, controller, epoch, curators, observers, applications] = await Promise.all([
    readAt<`0x${string}`>(panel, 'panel', 'controllerAccount'),
    readAt<`0x${string}`>(panel, 'panel', 'controller'),
    readAt<number>(panel, 'panel', 'panelEpoch'),
    readAt<string[]>(panel, 'panel', 'curators'),
    readAt<string[]>(panel, 'panel', 'observers'),
    readAt<bigint>(panel, 'panel', 'applicationCount'),
  ])
  return { controllerAccount, controller: controller.toLowerCase() as `0x${string}`, epoch: Number(epoch), curators: curators.length, curatorList: curators.map((c) => c.toLowerCase() as `0x${string}`), observers: observers.length, applications: Number(applications) }
}
export const usePanelSummary = (panel?: `0x${string}`) =>
  useQuery({ queryKey: ['panelSummary', panel], queryFn: () => fetchPanelSummary(panel!), enabled: !!panel, refetchInterval: 30_000 })

// ── is the panel controlled by the bounty's on-chain curator? ──

export type Verification =
  | { state: 'curator'; detail: string }   // the controller is the curator account itself
  | { state: 'proxy'; detail: string }     // the controller is a proxy of the curator (e.g. the multisig behind a pure proxy)
  | { state: 'mismatch'; detail: string }
  | { state: 'unknown'; detail: string }

const same = (a: string, b: string) => { try { return toHex(accountBytes(a)) === toHex(accountBytes(b)) } catch { return false } }

export function verifyController(controllerAccount: `0x${string}` | undefined, b: KsmBounty | undefined, target: BountyTarget): Verification {
  const K = bountyConfig(target)
  if (!controllerAccount || !b) return { state: 'unknown', detail: `Waiting for ${K.net.chain}…` }
  if (!b.curator) return { state: 'unknown', detail: `Bounty #${K.id} has no curator on ${K.net.chain} right now.` }
  if (same(controllerAccount, b.curator)) return { state: 'curator', detail: `Controlled by the bounty's curator account on ${K.net.chain}.` }
  const p = b.curatorProxies.find((x) => same(controllerAccount, x.delegate))
  if (p) return { state: 'proxy', detail: `Controlled by the account behind the curator (its ${p.type} proxy on ${K.net.chain}).` }
  return { state: 'mismatch', detail: `The panel's controller is not the bounty's curator on ${K.net.chain}, nor one of its proxies.` }
}

export const controllerSs58 = (acc: `0x${string}`, target: BountyTarget) => bytesToSs58(accountBytes(acc), bountyConfig(target).net.ss58)
export const devnetSs58 = (acc: `0x${string}`) => bytesToSs58(accountBytes(acc), 42)
