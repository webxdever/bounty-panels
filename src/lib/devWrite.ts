// Local development only (`npm run dev`, outside the Polkadot host): sign contract calls with the dev account
// (the mnemonic in localStorage 'cvf:dev-seed', derived at //local, the same key DevProvider shows) straight
// over a websocket. Lets you act as a demo account in a plain browser. Never part of a production build:
// chain.ts imports this module only when import.meta.env.DEV is true.
import { createClient, type PolkadotClient } from 'polkadot-api'
import { getWsProvider } from 'polkadot-api/ws'
import { getPolkadotSigner } from 'polkadot-api/signer'
import { sr25519CreateDerive } from '@polkadot-labs/hdkd'
import { entropyToMiniSecret, mnemonicToEntropy } from '@polkadot-labs/hdkd-helpers'
import { encodeFunctionData, decodeErrorResult, toBytes, type Abi } from 'viem'
import { panelAbi } from './abi'
import { CONTRACT, DEV_WS_RPC } from '../config'

let client: PolkadotClient | null = null
const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x))

export async function devWrite(functionName: string, args: readonly unknown[], dest: `0x${string}` = CONTRACT as `0x${string}`, abi: Abi = panelAbi as Abi): Promise<`0x${string}`> {
  const mnemonic = localStorage.getItem('cvf:dev-seed')
  if (!mnemonic) throw new Error('No dev account: sign in first.')
  const kp = sr25519CreateDerive(entropyToMiniSecret(mnemonicToEntropy(mnemonic)))('//local')
  const signer = getPolkadotSigner(kp.publicKey, 'Sr25519', kp.sign)
  if (!client) client = createClient(getWsProvider(DEV_WS_RPC))
  const { devnet_asset_hub } = await import('@parity/product-sdk-descriptors/devnet-asset-hub')
  const api: any = client.getTypedApi(devnet_asset_hub as never)
  const origin = (await import('@polkadot-labs/hdkd-helpers')).ss58Address(kp.publicKey)

  const data = encodeFunctionData({ abi, functionName: functionName as never, args: args as never })
  const dry: any = await api.apis.ReviveApi.call(origin, dest, 0n, undefined, undefined, toBytes(data))
  const ret = dry.result.success ? dry.result.value : null
  if (!ret || ret.flags !== 0) {
    let reason = json(dry.result.value)
    try {
      const d = decodeErrorResult({ abi, data: (ret?.data?.asHex?.() ?? ret?.data) as `0x${string}` })
      reason = `${d.errorName}(${json(d.args)})`
    } catch { /* keep raw */ }
    throw new Error(`${functionName} would fail: ${reason}`)
  }
  const w = dry.weight_required
  const dep = dry.storage_deposit?.value ?? 0n
  const tx = api.tx.Revive.call({
    dest, value: 0n,
    weight_limit: { ref_time: (w.ref_time * 3n) / 2n, proof_size: (w.proof_size * 3n) / 2n },
    storage_deposit_limit: (dep * 3n) / 2n + 10n ** 10n, data: toBytes(data),
  })
  const r: any = await tx.signAndSubmit(signer)
  if (!r.ok) throw new Error(`${functionName} reverted: ${json(r.dispatchError)}`)
  return r.block.hash
}
