// Adapted from contribnet-w3s (src/lib/readTransport.ts).
// ---------------------------------------------------------------------------
// The app's single read backend switch: one viem Transport behind every read
// (the wagmi config, usePublicClient, and the direct viem clients in
// lib/projectReads.ts + lib/commentThreads.ts).
//
//   - Outside a host (plain browser, local dev, tests): `http(ethRpcUrl)` itself.
//   - Inside a host: every read is answered over the host's chain connection
//     (the Product SDK client also used for login and writes) by calling
//     pallet-revive's runtime API. There is no eth-rpc fallback: a method the
//     host path doesn't serve, or a host failure, surfaces as an error.
//
// It's a transport rather than a hook-level switch so viem still does all ABI
// encoding and decoding. Return shapes (bigints, address casing, structs) are
// the same on both paths because the host path only replaces the raw JSON-RPC
// bytes that viem decodes.
//
// Host mapping (all at the best block, which is what eth-rpc's "latest" means):
//   eth_call          → ReviveApi.eth_transact (the dry run eth-rpc's eth_call uses)
//   eth_getStorageAt  → ReviveApi.get_storage
//   eth_getBalance    → ReviveApi.balance (already in 18-decimal EVM units)
//   eth_chainId       → the configured chain id
// Reads pinned to a block number or hash, or carrying state overrides, are rejected.
//
// This file depends only on viem so it can run outside the app (scratch tests).
// ---------------------------------------------------------------------------
import { createTransport, http, RpcRequestError, bytesToHex, hexToBytes, type EIP1193RequestFn, type Transport } from 'viem'

/** The slice of the assetHub TypedApi used here (typed loosely: the real one is generated). */
export interface HostReadApi {
  apis: {
    ReviveApi: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      eth_transact: (tx: any, opts?: { at?: string }) => Promise<any>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      get_storage: (address: `0x${string}`, key: `0x${string}`, opts?: { at?: string }) => Promise<any>
      balance: (address: `0x${string}`, opts?: { at?: string }) => Promise<bigint[]>
    }
  }
}

export interface ReadTransportOptions {
  /** eth-rpc URL: the backend outside a host only. */
  ethRpcUrl: string
  /** Lazily connects to the host chain API. Omit (or null) when not inside a host. */
  getHostApi?: (() => Promise<HostReadApi>) | null
  /** Host request deadline (ms), so a stalled connection fails the read instead of hanging it. */
  hostTimeoutMs?: number
}

const ZERO_WORD = `0x${'00'.repeat(32)}` as const

/** The viem Transport for all app reads. */
export function createReadTransport(opts: ReadTransportOptions): Transport {
  const { ethRpcUrl, getHostApi } = opts
  // Outside a host: the plain eth-rpc transport.
  if (!getHostApi) return http(ethRpcUrl)

  const hostTimeoutMs = opts.hostTimeoutMs ?? 15_000

  return (params) => {
    const chainId = params.chain?.id
    return createTransport({
      key: 'hostRead',
      name: 'Host chain',
      type: 'hostRead',
      // wagmi's query layer already retries failed reads.
      retryCount: 0,
      request: (async ({ method, params: p }: { method: string; params?: unknown }) => {
        if (method === 'eth_chainId' && chainId != null) return `0x${chainId.toString(16)}`
        return withDeadline(hostRequest(getHostApi, method, (p ?? []) as unknown[]), hostTimeoutMs)
      }) as EIP1193RequestFn,
    })
  }
}

function withDeadline<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`host read timed out after ${ms}ms`)), ms)
  })
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer))
}

// ── JSON-RPC → pallet-revive runtime API ─────────────────────────────────────

/** Only "latest"-style reads go to the host (it reads at the best block). */
function isLatest(block: unknown): boolean {
  return block === undefined || block === 'latest' || block === 'pending'
}

/** U256 as PAPI encodes it: four little-endian u64 limbs. */
export function toU256(v: bigint): bigint[] {
  const mask = (1n << 64n) - 1n
  return [v & mask, (v >> 64n) & mask, (v >> 128n) & mask, (v >> 192n) & mask]
}
export function fromU256(limbs: bigint[]): bigint {
  return limbs.reduce((acc, limb, i) => acc | (BigInt(limb) << (64n * BigInt(i))), 0n)
}

const quantity = (v: bigint) => `0x${v.toString(16)}`
const pad32 = (hex: string) => `0x${hex.slice(2).padStart(64, '0')}` as `0x${string}`

/** eth-rpc's revert message: "execution reverted: <Error(string) reason, or empty>". */
function revertMessage(data: Uint8Array): string {
  const hex = bytesToHex(data)
  if (hex.startsWith('0x08c379a0') && data.length >= 68) {
    try {
      const len = Number(BigInt(`0x${hex.slice(74, 138)}`))
      const reason = new TextDecoder().decode(data.slice(68, 68 + len))
      return `execution reverted: ${reason}`
    } catch { /* fall through */ }
  }
  return 'execution reverted: '
}

/** A JSON-RPC error for a request the host path can't answer. */
function rpcError(method: string, params: unknown[], code: number, message: string): RpcRequestError {
  return new RpcRequestError({ body: { method, params }, error: { code, message }, url: 'host' })
}

/** Transaction fields a dry-run ignores; tolerated on eth_call so viem/wagmi defaults don't fail it. */
const IGNORED_CALL_FIELDS = new Set(['gasPrice', 'maxFeePerGas', 'maxPriorityFeePerGas', 'nonce', 'type', 'accessList', 'chainId'])

/** Serve one eth JSON-RPC read from the host API. */
export async function hostRequest(
  getApi: () => Promise<HostReadApi>,
  method: string,
  params: unknown[],
): Promise<unknown> {
  const at = { at: 'best' }
  const unsupported = (why: string) => rpcError(method, params, -32602, `not supported over the host connection: ${why}`)
  // Validate before connecting, so requests the host won't serve never wait on it.
  // Resolve the TypedApi, never `apis.ReviveApi` itself: that's a catch-all Proxy,
  // so awaiting it would probe `.then` and fire a bogus `ReviveApi_then` runtime call.
  const apis = async () => (await getApi()).apis
  switch (method) {
    case 'eth_call': {
      const [req, block, ...rest] = params as [Record<string, unknown>, unknown, ...unknown[]]
      if (rest.some((r) => r !== undefined)) throw unsupported('state overrides')
      if (!isLatest(block)) throw unsupported(`block ${String(block)}`)
      const { from, to, data, input, value, gas, ...other } = req ?? {}
      const extra = Object.entries(other).find(([k, v]) => v !== undefined && !IGNORED_CALL_FIELDS.has(k))
      if (extra) throw unsupported(`eth_call field ${extra[0]}`)
      const calldata = (input ?? data ?? '0x') as `0x${string}`
      const tx = {
        from: (from as string | undefined)?.toLowerCase(),
        to: (to as string | undefined)?.toLowerCase(),
        input: { input: hexToBytes(calldata), data: undefined },
        value: value != null ? toU256(BigInt(value as string)) : undefined,
        gas: gas != null ? toU256(BigInt(gas as string)) : undefined,
        authorization_list: [],
        blob_versioned_hashes: [],
        blobs: [],
      }
      const res = await (await apis()).ReviveApi.eth_transact(tx, at)
      if (res.success) return bytesToHex(res.value.data)
      if (res.value?.type === 'Data') {
        const revert = res.value.value as Uint8Array
        throw new RpcRequestError({
          body: { method, params },
          error: { code: 3, message: revertMessage(revert), data: bytesToHex(revert) },
          url: 'host',
        })
      }
      // Message errors (e.g. out of gas), reported the way eth-rpc reports them.
      throw rpcError(method, params, -32000, String(res.value?.value ?? 'eth_transact failed'))
    }
    case 'eth_getStorageAt': {
      const [address, slot, block] = params as [string, string, unknown]
      if (!isLatest(block)) throw unsupported(`block ${String(block)}`)
      const res = await (await apis()).ReviveApi.get_storage(address.toLowerCase() as `0x${string}`, pad32(slot), at)
      if (res.success) {
        const bytes = res.value as Uint8Array | undefined
        return bytes && bytes.length ? pad32(bytesToHex(bytes)) : ZERO_WORD
      }
      // No contract at the address: eth-rpc answers with a zero word.
      if (res.value?.type === 'DoesntExist') return ZERO_WORD
      throw rpcError(method, params, -32000, `get_storage: ${res.value?.type}`)
    }
    case 'eth_getBalance': {
      const [address, block] = params as [string, unknown]
      if (!isLatest(block)) throw unsupported(`block ${String(block)}`)
      return quantity(fromU256(await (await apis()).ReviveApi.balance(address.toLowerCase() as `0x${string}`, at)))
    }
    default:
      throw rpcError(method, params, -32601, `${method} is not supported over the host connection`)
  }
}
