// Payout assistant: once the panel approves a milestone, prepare the bounty-chain calls the curator
// multisig signs to pay it, as a child bounty of the panel's bounty (MultiAssetBounties):
//   1. fund   batch_all[ Preimage.note_preimage(title), fund_child_bounty(parent, value, blake2(title)) ]
//   2. award  award_bounty(parent, child, beneficiary): the payment then goes out to the applicant
// Each is wrapped in Proxy.proxy(curator, …) when the multisig acts through the curator's pure proxy, and is
// dry-run on chain (DryRunApi) from the account that will dispatch it. The title carries a tag naming the
// panel, application and milestone, so the dashboard links the child bounty to its milestone by itself.
import { blake2b } from '@noble/hashes/blake2.js'
import { connect } from './kusama'
import { accountBytes, toHex } from './multisig'
import type { BountyConfig } from '../config'

export const payoutTag = (panel: string, app: number, milestone: number) => `[bp:${panel.slice(0, 10).toLowerCase()}/a${app}/m${milestone}]`
export function parsePayoutTag(title: string | undefined, panel: string): { app: number; milestone: number } | null {
  const m = title?.match(/\[bp:(0x[0-9a-f]{8})\/a(\d+)\/m(\d+)\]/i)
  if (!m || m[1].toLowerCase() !== panel.slice(0, 10).toLowerCase()) return null
  return { app: Number(m[2]), milestone: Number(m[3]) }
}

export interface PreparedKsmCall {
  step: 'fund' | 'award'
  callData: `0x${string}`
  callHash: `0x${string}`
  origin: string
  ok: boolean
  error?: string
  /** What the dry run says will happen (event names). */
  events: string[]
  nextChild?: number
}

const raw = (x: unknown): Uint8Array =>
  x instanceof Uint8Array ? x : typeof (x as { asBytes?: () => Uint8Array })?.asBytes === 'function' ? (x as { asBytes: () => Uint8Array }).asBytes()
    : Uint8Array.from((String(x).replace(/^0x/, '').match(/../g) ?? []).map((b) => parseInt(b, 16)))

/* eslint-disable @typescript-eslint/no-explicit-any */
async function finish(api: any, step: PreparedKsmCall['step'], inner: any, curator: string, origin: string): Promise<PreparedKsmCall> {
  const viaProxy = toHex(accountBytes(origin)) !== toHex(accountBytes(curator))
  const call = viaProxy ? api.tx.Proxy.proxy({ real: { type: 'Id', value: curator }, force_proxy_type: undefined, call: inner.decodedCall }) : inner
  const enc = raw(await call.getEncodedData())
  let ok = false, error: string | undefined, events: string[] = []
  try {
    const r = await api.apis.DryRunApi.dry_run_call({ type: 'system', value: { type: 'Signed', value: origin } }, call.decodedCall, 5)
    const ex = r.success ? r.value.execution_result : null
    ok = !!ex?.success
    events = (r.value?.emitted_events ?? []).map((e: any) => `${e.type}.${e.value?.type}`)
    const failed = events.find((e) => e === 'Proxy.ProxyExecuted') && JSON.stringify(r.value.emitted_events.find((e: any) => e.type === 'Proxy')?.value?.value ?? {}).includes('"success":false')
    if (failed) { ok = false; error = 'the proxied call fails' }
    if (!ok && !error) error = JSON.stringify(ex?.value ?? r.value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)).slice(0, 200)
  } catch (e) { error = `dry run unavailable: ${(e as Error).message}` }
  return { step, callData: toHex(enc), callHash: toHex(blake2b(enc, { dkLen: 32 })), origin, ok, error, events }
}

export async function prepareFund(K: BountyConfig, o: { value: bigint; title: string; curator: string; origin: string }): Promise<PreparedKsmCall> {
  const { client } = await connect(K)
  const api: any = client.getUnsafeApi()
  const bytes = new TextEncoder().encode(o.title)
  const hash = toHex(blake2b(bytes, { dkLen: 32 }))
  const inner = api.tx.Utility.batch_all({ calls: [
    api.tx.Preimage.note_preimage({ bytes }).decodedCall,
    api.tx.MultiAssetBounties.fund_child_bounty({ parent_bounty_id: K.id, value: o.value, metadata: hash, curator: undefined }).decodedCall,
  ] })
  const next = Number(await api.query.MultiAssetBounties.TotalChildBountiesPerParent.getValue(K.id))
  return { ...(await finish(api, 'fund', inner, o.curator, o.origin)), nextChild: next }
}

export async function prepareAward(K: BountyConfig, o: { child: number; beneficiary: string; curator: string; origin: string }): Promise<PreparedKsmCall> {
  const { client } = await connect(K)
  const api: any = client.getUnsafeApi()
  const id = toHex(accountBytes(o.beneficiary))
  const loc = (interior: unknown) => ({ parents: 0, interior })
  const beneficiary = { type: 'V5', value: { location: loc({ type: 'Here', value: undefined }), account_id: loc({ type: 'X1', value: { type: 'AccountId32', value: { network: undefined, id } } }) } }
  const inner = api.tx.MultiAssetBounties.award_bounty({ parent_bounty_id: K.id, child_bounty_id: o.child, beneficiary })
  return finish(api, 'award', inner, o.curator, o.origin)
}
