// Reads: viem over one transport (host chain connection inside a host, eth-rpc outside).
// Writes: the host signs a pallet-revive call through @parity/product-sdk-contracts.
// Pattern from contribnet-w3s (config/chain.ts, lib/sdkClient.ts, lib/wagmiCompat.ts).
import { createPublicClient, defineChain } from 'viem'
import { createChainClient, type ChainClient } from '@parity/product-sdk-chain-client'
import {
  createContractFromClient, createContractRuntimeFromClient, ensureContractAccountMapped, type AbiEntry,
} from '@parity/product-sdk-contracts'
import { createReadTransport, type HostReadApi } from './readTransport'
import { insideHost, signerManager, currentAccount } from './signer'
import { panelAbi, registryAbi } from './abi'
import { CHAIN_ID, CONTRACT, ETH_RPC, EXPLORER, SYMBOL, DEV_WS_RPC, loadDescriptor } from '../config'

export const chain = defineChain({
  id: CHAIN_ID,
  name: 'Paseo Devnet Asset Hub',
  nativeCurrency: { name: SYMBOL, symbol: SYMBOL, decimals: 18 },
  rpcUrls: { default: { http: [ETH_RPC] } },
  blockExplorers: { default: { name: 'Blockscout', url: EXPLORER } },
  testnet: true,
})

type Descriptor = Awaited<ReturnType<typeof loadDescriptor>>
let clientPromise: Promise<ChainClient<{ assetHub: Descriptor }>> | null = null
function hostClient() {
  if (!clientPromise) {
    clientPromise = loadDescriptor()
      .then((assetHub) => createChainClient({ chains: { assetHub } }))
      .catch((e) => { clientPromise = null; throw e })
  }
  return clientPromise
}

/** A substrate client for the devnet Asset Hub: the host's connection inside a host, else a websocket. */
let wsClient: Promise<import('polkadot-api').PolkadotClient> | null = null
export async function devnetClient(): Promise<import('polkadot-api').PolkadotClient> {
  if (insideHost) return (await hostClient()).raw.assetHub as unknown as import('polkadot-api').PolkadotClient
  wsClient ??= Promise.all([import('polkadot-api'), import('polkadot-api/ws')]).then(([{ createClient }, { getWsProvider }]) => createClient(getWsProvider(DEV_WS_RPC)))
  return wsClient
}

export const publicClient = createPublicClient({
  chain,
  transport: createReadTransport({
    ethRpcUrl: ETH_RPC,
    getHostApi: insideHost ? async () => (await hostClient()).assetHub as unknown as HostReadApi : null,
  }),
})

export function requireContract(): `0x${string}` {
  if (!CONTRACT) throw new Error('No bounty panel selected.')
  return CONTRACT
}

type Fn = Extract<(typeof panelAbi)[number], { type: 'function' }>
type ViewName = Extract<Fn, { stateMutability: 'view' | 'pure' }>['name']
type WriteName = Extract<Fn, { stateMutability: 'nonpayable' }>['name']

export async function read<T = unknown>(functionName: ViewName, args: readonly unknown[] = []): Promise<T> {
  return (await publicClient.readContract({
    address: requireContract(),
    abi: panelAbi,
    functionName,
    args,
  } as never)) as T
}

/** Read from a specific contract (the registry, or a panel other than the active one). */
export async function readAt<T = unknown>(address: `0x${string}`, abi: 'panel' | 'registry', functionName: string, args: readonly unknown[] = []): Promise<T> {
  return (await publicClient.readContract({
    address, abi: abi === 'panel' ? panelAbi : registryAbi, functionName, args,
  } as never)) as T
}

/** Upper bound on one write's storage deposit (only the actual deposit is charged). */
const STORAGE_DEPOSIT_CAP = 20n * 10n ** 10n
let mapped = false

/** Sign and submit a call to the active panel through the host; resolves once included. */
export function write(functionName: WriteName, args: readonly unknown[] = []): Promise<`0x${string}`> {
  return writeAt(requireContract(), 'panel', functionName, args)
}

/** Sign and submit a contract call (the registry, or a given panel) through the host; resolves once included. */
export async function writeAt(address: `0x${string}`, which: 'panel' | 'registry', functionName: string, args: readonly unknown[] = []): Promise<`0x${string}`> {
  const abi = which === 'panel' ? panelAbi : registryAbi
  if (!insideHost) {
    if (import.meta.env.DEV) return (await import('./devWrite')).devWrite(functionName, args, address, abi)
    throw new Error('Open this page in the Polkadot App (or dot.li) to sign transactions.')
  }
  const account = currentAccount()
  const [client, descriptor] = await Promise.all([hostClient(), loadDescriptor()])
  if (!mapped) {
    const runtime = createContractRuntimeFromClient(client.raw.assetHub, descriptor)
    const r = await ensureContractAccountMapped(runtime, account.address, account.getSigner())
    if (!r.ok) throw toError(r.error, 'Could not map your account for contract calls')
    mapped = true
  }
  const contract = createContractFromClient(
    client.raw.assetHub, descriptor, address, abi as unknown as AbiEntry[], { signerManager },
  ) as unknown as Record<string, { query: (...a: unknown[]) => Promise<any>; tx: (...a: unknown[]) => Promise<any> }>
  const fn = contract[functionName]
  if (!fn?.tx) throw new Error(`Unknown contract method: ${functionName}`)
  const opts: Record<string, unknown> = { signer: account.getSigner() }
  // Size the call ourselves with 2x headroom (tx()'s own dry-run adds only ~5%).
  const sized = await fn.query(...args, { origin: account.address })
  if (sized.success && sized.gasRequired) {
    opts.gasLimit = { ref_time: sized.gasRequired.ref_time * 2n, proof_size: sized.gasRequired.proof_size * 2n }
    opts.storageDepositLimit = STORAGE_DEPOSIT_CAP
  } else if (!sized.success) {
    throw toError(sized.error ?? sized.value, `${functionName} would fail`)
  }
  const result = await fn.tx(...args, opts)
  if (!result.ok) throw toError(result.error, `${functionName} failed`)
  const receipt = result.value
  if (!receipt.ok) throw toError(receipt.dispatchError, `${functionName} reverted on-chain`)
  return receipt.block.hash as `0x${string}`
}

function toError(e: unknown, fallback: string): Error {
  if (e instanceof Error) return e
  if (e == null) return new Error(fallback)
  const detail = JSON.stringify(e, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
  return new Error(`${fallback}: ${detail}`)
}
