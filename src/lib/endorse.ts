// Which panel is a bounty's official one, and who its curators are: decided on the bounty's own chain.
//
// The bounty's curators publish a roster in the BountyDirectory contract on the bounty's chain: their multisig
// calls `setPanel(bounty, panelChain, panel, curators)` from its own account (`clear` withdraws). The contract
// stores each entry under the account that wrote it, but can't see who the bounty's curator is. So this app
// decides which entries count, with plain reads of current state on that chain:
//   - the bounty's *current* curator, and its *current* proxies whose type can act on bounties, and
//   - their entries in the directory; the newest one (by block) wins.
// Moving the panel or changing the roster is a newer entry; withdrawing is `clear`; and an entry lapses on its
// own once governance changes the curator or removes the proxy that wrote it. Nothing has to be found or linked.
//
// The panel on the devnet can't read the bounty's chain, so it keeps a copy of the roster (setPanel there). The
// app compares the copy with the roster and flags differences ("out of sync").
import { useQuery } from '@tanstack/react-query'
import { decodeFunctionResult, encodeAbiParameters, encodeFunctionData, keccak256, toBytes } from 'viem'
import { createClient, type PolkadotClient } from 'polkadot-api'
import { getWsProvider } from 'polkadot-api/ws'
import { requestPermission } from '@parity/product-sdk-host'
import { directoryAbi } from './abi'
import { allowRemote, timeout } from './kusama'
import { insideHost } from './signer'
import { accountBytes, bytesToSs58, toHex } from './multisig'
import { DEMO_AUTHORITY, DEVNET_DIRECTORY, DEV_WS_RPC, bountyConfig, type BountyTarget } from '../config'

/** Where panels live, written into every roster entry. */
export const PANEL_CHAIN = 'paseo-asset-hub'

export const bountyKey = (t: BountyTarget) =>
  keccak256(encodeAbiParameters([{ type: 'string' }, { type: 'string' }, { type: 'uint32' }], [t.network, t.pallet, t.bountyId]))

/** Proxy types that can act on a bounty for the curator (and so may speak for it). */
export const BOUNTY_PROXY_TYPES = new Set(['Any', 'NonTransfer', 'Governance'])

/** pallet-revive's H160 for an AccountId32: keccak256(id)[12:], or the embedded address for an Ethereum-derived id. */
export function h160OfAccount(a: string | Uint8Array): `0x${string}` {
  const b = typeof a === 'string' ? accountBytes(a) : a
  if (b.slice(20).every((x) => x === 0xee)) return toHex(b.slice(0, 20))
  return `0x${keccak256(b).slice(26)}` as `0x${string}`
}

// ── the chain that has the say ──

export interface Authority {
  /** 'bounty': the bounty's own chain; 'devnet': a demo stand-in curator account on the devnet. */
  where: 'bounty' | 'devnet'
  chain: string
  ss58: number
  /** The BountyDirectory there ('' if it isn't deployed there yet). */
  directory: `0x${string}` | ''
  /** For the demo stand-in: the account playing the curator. */
  standInCurator?: string
}

export function authorityFor(t: BountyTarget): Authority {
  const K = bountyConfig(t)
  const demo = DEMO_AUTHORITY?.[K.key]
  if (demo) return { where: 'devnet', chain: 'Paseo devnet (demo stand-in)', ss58: 42, directory: DEVNET_DIRECTORY, standInCurator: demo.curator }
  return { where: 'bounty', chain: K.net.chain, ss58: K.net.ss58, directory: K.net.directory }
}

// A direct websocket to the chain's public RPC (inside the host, after asking for the "Remote" permission).
const clients = new Map<string, Promise<PolkadotClient>>()
export function authorityClient(t: BountyTarget): Promise<PolkadotClient> {
  const A = authorityFor(t)
  const K = bountyConfig(t)
  const urls = A.where === 'devnet' ? [DEV_WS_RPC] : [...K.net.rpcs]
  const key = urls.join(',')
  let p = clients.get(key)
  if (!p) {
    p = (async () => {
      if (insideHost) {
        if (A.where === 'devnet') await requestPermission({ tag: 'Remote', value: { domains: [new URL(DEV_WS_RPC).hostname] } }).catch(() => null)
        else await allowRemote(K)
      }
      return createClient(getWsProvider(urls))
    })().catch((e) => { clients.delete(key); throw e })
    clients.set(key, p)
  }
  return p
}

export interface CuratorSide {
  curator?: string
  proxies: { delegate: string; type: string }[]
}

const same = (a?: string, b?: string) => {
  if (!a || !b) return false
  try { return toHex(accountBytes(a)) === toHex(accountBytes(b)) } catch { return false }
}

/** The bounty's curator right now, and its proxies. */
async function readCuratorSide(t: BountyTarget, api: any): Promise<CuratorSide> {
  const A = authorityFor(t)
  let curator: string | undefined
  if (A.where === 'devnet') curator = A.standInCurator
  else {
    const q = t.pallet === 'multiAssetBounties' ? api.query.MultiAssetBounties : api.query.Bounties
    const b = await q.Bounties.getValue(t.bountyId)
    // Active / PendingPayout carry an accepted curator; CuratorProposed does not count (not accepted yet)
    const st = b?.status?.type
    if (st === 'Active' || st === 'PendingPayout' || st === 'ApprovedWithCurator') curator = b.status.value?.curator
  }
  if (!curator) return { proxies: [] }
  const raw = (await api.query.Proxy.Proxies.getValue(curator).catch(() => null))?.[0] ?? []
  return { curator, proxies: raw.map((p: any) => ({ delegate: p.delegate as string, type: p.proxy_type.type as string })) }
}

/** May this account speak for the bounty right now? Returns how, or null. */
export function speaksFor(who: string, side: CuratorSide): string | null {
  if (same(who, side.curator)) return 'the curator account'
  const p = side.proxies.find((x) => same(x.delegate, who))
  if (p && BOUNTY_PROXY_TYPES.has(p.type)) return `the curator's ${p.type} proxy`
  return null
}

/** The accounts whose directory entries count right now. */
export const writersOf = (side: CuratorSide) => [
  ...(side.curator ? [side.curator] : []),
  ...side.proxies.filter((p) => BOUNTY_PROXY_TYPES.has(p.type)).map((p) => p.delegate),
]

// ── reading the directory ──

const asBytes = (x: unknown): Uint8Array =>
  x instanceof Uint8Array ? x : typeof (x as { asBytes?: () => Uint8Array })?.asBytes === 'function' ? (x as { asBytes: () => Uint8Array }).asBytes() : toBytes(String(x) as `0x${string}`)

/** A view call on a contract over the chain's runtime API (works on any Asset Hub with pallet-revive). */
export async function reviveView<T>(api: any, origin: string, dest: `0x${string}`, abi: readonly unknown[], fn: string, args: readonly unknown[]): Promise<T> {
  const data = (encodeFunctionData as any)({ abi, functionName: fn, args }) as `0x${string}`
  const r = await api.apis.ReviveApi.call(origin, dest, 0n, undefined, undefined, toBytes(data))
  if (!r.result.success || r.result.value.flags !== 0) throw new Error(`The directory refused ${fn}`)
  return (decodeFunctionResult as any)({ abi, functionName: fn, data: toHex(asBytes(r.result.value.data)) }) as T
}

export interface DirEntry {
  writer: string
  /** How the writer speaks for the bounty right now (null: it no longer does, so the entry doesn't count). */
  as: string | null
  panelChain: string
  panel: `0x${string}` | null
  curators: `0x${string}`[]
  updatedAt: number
  blockNumber: number
  version: number
}

export interface Resolution {
  side: CuratorSide
  directory: `0x${string}` | ''
  /** Every entry found (version > 0), newest first: current writers and the extra accounts asked about. */
  entries: DirEntry[]
  /** The newest entry from an account that speaks for the bounty now (panel null: withdrawn). */
  current: DirEntry | null
  checkedAt: number
  chain: string
}

const ZERO = '0x0000000000000000000000000000000000000000'

/** Resolve a bounty's roster. `extra`: other accounts to look up (e.g. a panel's controller, to explain lapses). */
export async function resolveEndorsement(t: BountyTarget, extra: string[] = []): Promise<Resolution> {
  const A = authorityFor(t)
  const client = await timeout(authorityClient(t), 25_000, `Connecting to ${A.chain}`)
  const api: any = client.getUnsafeApi()
  const side = await timeout(readCuratorSide(t, api), 25_000, `Reading ${A.chain}`)
  const base = { side, directory: A.directory, checkedAt: Date.now(), chain: A.chain }
  if (!A.directory) return { ...base, entries: [], current: null }
  const writers: string[] = []
  for (const w of [...writersOf(side), ...extra]) if (w && !writers.some((x) => same(x, w))) writers.push(w)
  if (!writers.length) return { ...base, entries: [], current: null }
  const origin = bytesToSs58(accountBytes(writers[0]), A.ss58)
  const raw = await timeout(
    reviveView<any[]>(api, origin, A.directory, directoryAbi, 'entriesOf', [bountyKey(t), writers.map((w) => h160OfAccount(w))]),
    25_000, `Reading the directory on ${A.chain}`,
  )
  const entries: DirEntry[] = raw
    .map((e, i) => ({
      writer: bytesToSs58(accountBytes(writers[i]), A.ss58),
      as: speaksFor(writers[i], side),
      panelChain: e.panelChain as string,
      panel: (e.panel as string).toLowerCase() === ZERO ? null : ((e.panel as string).toLowerCase() as `0x${string}`),
      curators: (e.curators as string[]).map((c) => c.toLowerCase() as `0x${string}`),
      updatedAt: Number(e.updatedAt),
      blockNumber: Number(e.blockNumber),
      version: Number(e.version),
    }))
    .filter((e) => e.version > 0)
    .sort((a, b) => b.blockNumber - a.blockNumber || b.updatedAt - a.updatedAt)
  const current = entries.find((e) => e.as && (!e.panel || e.panelChain === PANEL_CHAIN)) ?? null
  return { ...base, entries, current }
}

export const useEndorsement = (t?: BountyTarget, extra: string[] = []) =>
  useQuery({
    queryKey: ['endorsement', t ? bountyConfig(t).key : '', extra.join()],
    queryFn: () => resolveEndorsement(t!, extra),
    enabled: !!t,
    staleTime: 60_000,
    refetchInterval: 120_000,
    retry: 1,
  })

// ── a panel's standing ──

export interface PanelFacts {
  controllerAccount?: `0x${string}`
  /** The panel's copy of the curators. */
  curators?: `0x${string}`[]
}

export interface RosterDiff { missing: `0x${string}`[]; extra: `0x${string}`[] }
export function rosterDiff(roster: `0x${string}`[], copy: `0x${string}`[]): RosterDiff {
  const r = new Set(roster.map((x) => x.toLowerCase())), c = new Set(copy.map((x) => x.toLowerCase()))
  return {
    missing: roster.filter((x) => !c.has(x.toLowerCase())),
    extra: copy.filter((x) => !r.has(x.toLowerCase())),
  }
}

export type Standing =
  | { state: 'official'; detail: string; controllerStale: boolean }
  | { state: 'out-of-sync'; detail: string; diff: RosterDiff; controllerStale: boolean }
  | { state: 'elsewhere'; detail: string; other: `0x${string}` }
  | { state: 'withdrawn'; detail: string }
  | { state: 'lapsed'; detail: string }
  | { state: 'never'; detail: string }
  | { state: 'unknown'; detail: string }

export const short = (a: string) => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a)

export function standingOf(panel: `0x${string}`, facts: PanelFacts, res: Resolution | undefined, err?: unknown): Standing {
  if (err) return { state: 'unknown', detail: `Couldn't read the bounty's roster: ${err instanceof Error ? err.message : String(err)}` }
  if (!res) return { state: 'unknown', detail: "Reading the bounty's roster…" }
  if (!res.directory) return { state: 'never', detail: `There's no bounty directory on ${res.chain} yet, so no panel can be official there.` }
  const p = panel.toLowerCase()
  const c = res.current
  if (c && c.panel === p) {
    const controllerStale = !!facts.controllerAccount && !speaksFor(bytesToSs58(accountBytes(facts.controllerAccount), 42), res.side)
    const stale = controllerStale ? ' The panel is still controlled by an account that no longer speaks for the bounty: the next copy also hands control to the new multisig.' : ''
    if (facts.curators) {
      const diff = rosterDiff(c.curators, facts.curators)
      if (diff.missing.length || diff.extra.length) {
        return { state: 'out-of-sync', diff, controllerStale,
          detail: `Named by ${c.as} on ${res.chain}, but this panel's copy of the curators differs from the bounty's roster (${diff.missing.length} missing, ${diff.extra.length} extra): the roster has to be copied here.${stale}` }
      }
    }
    return { state: 'official', controllerStale, detail: `Named by ${c.as} on ${res.chain} (block ${c.blockNumber}), with ${c.curators.length} curators; this panel's copy matches.${stale}` }
  }
  if (c && c.panel) return { state: 'elsewhere', detail: `The bounty's curators name another panel (${short(c.panel)}).`, other: c.panel }
  if (c && !c.panel) return { state: 'withdrawn', detail: `The bounty's curators withdrew their roster on ${res.chain} (block ${c.blockNumber}).` }
  const old = res.entries.find((e) => e.panel === p && !e.as)
  if (old) return { state: 'lapsed', detail: `It was named by ${short(old.writer)}, which no longer speaks for the bounty on ${res.chain} (the curator changed, or governance removed that proxy).` }
  if (!res.side.curator) return { state: 'never', detail: `The bounty has no curator on ${res.chain} right now, so no panel can be official.` }
  return { state: 'never', detail: `The bounty's curators haven't named a panel on ${res.chain}.` }
}

export const isListedOnDashboard = (s: Standing) => s.state === 'official' || s.state === 'out-of-sync'
