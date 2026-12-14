// Calls the panel's controller makes on the devnet, prepared for its signers, and the multisig approvals
// already collected for them. The app never signs as the controller: the signatories do, with their own
// signatory keys, in Polkadot.js Apps or Multix (Multisig.as_multi / approve_as_multi).
import { useQuery } from '@tanstack/react-query'
import { encodeFunctionData, toBytes, decodeErrorResult } from 'viem'
import { blake2b } from '@noble/hashes/blake2.js'
import { devnetClient } from './chain'
import { panelAbi } from './abi'
import { loadDescriptor, DEV_WS_RPC } from '../config'
import { accountBytes, bytesToSs58, toHex } from './multisig'

async function api() {
  const [client, d] = await Promise.all([devnetClient(), loadDescriptor()])
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return client.getTypedApi(d as never) as any
}
const raw = (x: unknown): Uint8Array =>
  x instanceof Uint8Array ? x : typeof (x as { asBytes?: () => Uint8Array })?.asBytes === 'function' ? (x as { asBytes: () => Uint8Array }).asBytes() : toBytes(String(x) as `0x${string}`)

export interface PreparedCall {
  fn: string
  callData: `0x${string}`
  callHash: `0x${string}`
  /** max_weight for Multisig.as_multi */
  weight: { ref_time: bigint; proof_size: bigint }
  ok: boolean
  error?: string
}

/** Revive.call(panel, fn(args)) as the controller would dispatch it, dry-run from the controller's account. */
export async function prepareControllerCall(panel: `0x${string}`, controllerAccount: `0x${string}`, fn: string, args: readonly unknown[]): Promise<PreparedCall> {
  return prepareReviveCall(await api(), 42, panel, panelAbi, controllerAccount, fn, args)
}

/** Revive.call(dest, fn(args)) on any Asset Hub with pallet-revive, dry-run from `account` (the signing account). */
export async function prepareReviveCall(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  a: any, ss58: number, dest: `0x${string}`, abi: readonly unknown[], account: string, fn: string, args: readonly unknown[],
): Promise<PreparedCall> {
  const origin = bytesToSs58(accountBytes(account), ss58)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = (encodeFunctionData as any)({ abi, functionName: fn, args }) as `0x${string}`
  const dry = await a.apis.ReviveApi.call(origin, dest, 0n, undefined, undefined, toBytes(data))
  const ret = dry.result.success ? dry.result.value : null
  let error: string | undefined
  if (!dry.result.success) error = `the chain would refuse it (${JSON.stringify(dry.result.value?.type ?? dry.result.value)})`
  else if (!ret || ret.flags !== 0) {
    error = 'the contract would reject it'
    try {
      const d = decodeErrorResult({ abi: abi as never, data: toHex(raw(ret?.data)) })
      error = `${d.errorName}${d.args?.length ? `(${d.args.join(', ')})` : ''}`
    } catch { /* keep generic */ }
  }
  const w = dry.weight_required ?? { ref_time: 5_000_000_000n, proof_size: 500_000n }
  const call = a.tx.Revive.call({
    dest, value: 0n,
    weight_limit: { ref_time: (w.ref_time * 3n) / 2n, proof_size: (w.proof_size * 3n) / 2n },
    storage_deposit_limit: ((dry.storage_deposit?.value ?? 0n) * 3n) / 2n + 10n ** 10n,
    data: toBytes(data),
  })
  const encoded = raw(await call.getEncodedData())
  const info = await a.apis.TransactionPaymentCallApi.query_call_info(call.decodedCall, encoded.length).catch(() => null)
  return {
    fn,
    callData: toHex(encoded),
    callHash: toHex(blake2b(encoded, { dkLen: 32 })),
    weight: info?.weight ?? { ref_time: (w.ref_time * 2n), proof_size: (w.proof_size * 2n) },
    ok: !error,
    error,
  }
}

export interface PendingOp { callHash: `0x${string}`; approvals: string[]; depositor: string; height: number }

/** Multisig operations the controller account has open on the devnet (approvals collected so far). */
export async function fetchPendingOps(controllerAccount: `0x${string}`): Promise<PendingOp[]> {
  const a = await api()
  const who = bytesToSs58(accountBytes(controllerAccount), 42)
  const es = await a.query.Multisig.Multisigs.getEntries(who)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return es.map((e: any) => ({
    callHash: toHex(raw(e.keyArgs[1])),
    approvals: e.value.approvals as string[],
    depositor: e.value.depositor as string,
    height: Number(e.value.when.height),
  }))
}
export const usePendingOps = (controllerAccount?: `0x${string}`) =>
  useQuery({ queryKey: ['pendingOps', controllerAccount], queryFn: () => fetchPendingOps(controllerAccount!), enabled: !!controllerAccount, refetchInterval: 20_000 })

export const DEVNET_RPC = DEV_WS_RPC
export const polkadotJsUrl = (path = 'extrinsics') => `https://polkadot.js.org/apps/?rpc=${encodeURIComponent(DEV_WS_RPC)}#/${path}`
