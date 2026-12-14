/**
 * Deploy CvfBounty to the PCF devnet Asset Hub over pallet-revive (PAPI), and
 * run bootstrap admin calls.
 *
 *   DEPLOY_MNEMONIC=… bun scripts/deploy-contract.ts                 # dry-run the instantiate
 *   DEPLOY_MNEMONIC=… bun scripts/deploy-contract.ts --submit        # deploy, writes scripts/deployed.json
 *
 * Bootstrap admin calls (signed by the deployer, who is the bootstrap admin):
 *   … --call bootstrapSetCurator 0xADDR true --submit
 *   … --call bootstrapSetObserver 0xADDR true --submit
 *   … --call transferBootstrap 0xADDR --submit
 *   … --call endBootstrap --submit
 *
 * Build first: npm run build:contracts
 */
import { readFile, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createClient } from 'polkadot-api'
import { getWsProvider } from 'polkadot-api/ws'
import { getPolkadotSigner } from 'polkadot-api/signer'
import { devnet_asset_hub } from '@parity/product-sdk-descriptors/devnet-asset-hub'
import { sr25519CreateDerive } from '@polkadot-labs/hdkd'
import { entropyToMiniSecret, mnemonicToEntropy, ss58Address } from '@polkadot-labs/hdkd-helpers'
import { encodeAbiParameters, encodeFunctionData, keccak256, toBytes, type Abi } from 'viem'

const RPC = process.env.SUBSTRATE_RPC || 'wss://asset-hub-paseo-rpc.n.dwellir.com'
// Signer: $DEPLOY_MNEMONIC, else the devnet account cdm keeps in ~/.cdm/accounts.json (same as edu).
const MNEMONIC: string =
  process.env.DEPLOY_MNEMONIC ??
  (() => {
    try { return JSON.parse(readFileSync(join(homedir(), '.cdm', 'accounts.json'), 'utf8')).devnet.mnemonic }
    catch { console.error('Set DEPLOY_MNEMONIC or create the cdm devnet account (~/.cdm/accounts.json)'); process.exit(1) }
  })()

const ROOT = join(import.meta.dir, '..')
const ARTIFACT = join(ROOT, 'contracts/out-pvm/CvfBounty.sol/CvfBounty.json')
const DEPLOYED = join(import.meta.dir, 'deployed.json')
const submit = process.argv.includes('--submit')
const callIdx = process.argv.indexOf('--call')

/** Initial (governable) parameters: short windows for testing. */
const INITIAL_PARAMS = {
  passBps: 5001,          // simple majority of Yes vs No
  quorumBps: 5000,        // half the curators must reveal
  commitWindow: 3 * 3600, // 3 h
  revealWindow: 2 * 3600, // 2 h
}

const kp = sr25519CreateDerive(entropyToMiniSecret(mnemonicToEntropy(MNEMONIC)))('')
const signer = getPolkadotSigner(kp.publicKey, 'Sr25519', kp.sign)
const ORIGIN = ss58Address(kp.publicKey)
// pallet-revive maps an sr25519 account to keccak256(pubkey)[12:]
const H160 = ('0x' + keccak256(kp.publicKey).slice(26)) as `0x${string}`

const client = createClient(getWsProvider(RPC))
const api: any = client.getTypedApi(devnet_asset_hub)
const buffer = (x: bigint) => (x * 3n) / 2n
const hex = (x: any) => (typeof x === 'string' ? x : typeof x?.asHex === 'function' ? x.asHex() : '0x' + Buffer.from(x).toString('hex'))

async function main() {
  console.log(`deployer ${ORIGIN} (h160 ${H160}) on ${RPC}`)
  const acct = await api.query.System.Account.getValue(ORIGIN)
  console.log(`balance: ${Number(acct.data.free) / 1e10} PAS`)
  const mapped = await api.query.Revive.OriginalAccount.getValue(H160).catch(() => undefined)
  if (!mapped) {
    console.log('account not mapped yet → Revive.map_account')
    if (submit) {
      const r: any = await api.tx.Revive.map_account().signAndSubmit(signer)
      if (!r.ok) throw new Error('map_account failed: ' + JSON.stringify(r.dispatchError))
    }
  }

  const artifact = JSON.parse(await readFile(ARTIFACT, 'utf8'))
  const abi = artifact.abi as Abi
  if (callIdx > -1) return adminCall(abi)

  const code = new Uint8Array(Buffer.from(artifact.bytecode.object.replace(/^0x/, ''), 'hex'))
  if (Buffer.from(code.slice(0, 4)).toString('hex') !== '50564d00') throw new Error('not a PolkaVM blob — run npm run build:contracts')
  const ctor = abi.find((x: any) => x.type === 'constructor') as any
  const data = toBytes(encodeAbiParameters(ctor.inputs, [H160, INITIAL_PARAMS]))

  const dry: any = await api.apis.ReviveApi.instantiate(
    ORIGIN, 0n, undefined, undefined, { type: 'Upload', value: code }, data, undefined,
  )
  if (!dry.result.success) throw new Error('instantiate dry-run failed: ' + JSON.stringify(dry.result.value, (_k, v) => typeof v === 'bigint' ? v.toString() : v))
  const w = dry.weight_required
  const dep = dry.storage_deposit?.value ?? 0n
  console.log(`CvfBounty: ${code.length} B, dry-run addr ≈ ${hex(dry.result.value.addr)}, deposit ${Number(dep) / 1e10} PAS`)
  if (!submit) { console.log('dry run only (pass --submit)'); return }

  const res: any = await api.tx.Revive.instantiate_with_code({
    value: 0n,
    weight_limit: { ref_time: buffer(w.ref_time), proof_size: buffer(w.proof_size) },
    storage_deposit_limit: buffer(dep),
    code: code, data: data, salt: undefined,
  }).signAndSubmit(signer)
  if (!res.ok) throw new Error('instantiate failed: ' + JSON.stringify(res.dispatchError))
  const ev = res.events.find((e: any) => e.type === 'Revive' && e.value?.type === 'Instantiated')
  const address = hex(ev?.value?.value?.contract ?? dry.result.value.addr).toLowerCase()
  console.log(`✓ CvfBounty @ ${address} (block ${res.block.hash})`)
  await writeFile(DEPLOYED, JSON.stringify({
    network: 'devnet', cvfBounty: address, deployer: H160, block: res.block.hash,
    deployedAt: new Date().toISOString(), initialParams: INITIAL_PARAMS,
  }, null, 2) + '\n')
  console.log('wrote scripts/deployed.json')
}

async function adminCall(abi: Abi) {
  const fn = process.argv[callIdx + 1]
  const rawArgs = process.argv.slice(callIdx + 2).filter((a) => a !== '--submit')
  const args = rawArgs.map((a) => (a === 'true' ? true : a === 'false' ? false : a))
  const { cvfBounty } = JSON.parse(await readFile(DEPLOYED, 'utf8'))
  const data = encodeFunctionData({ abi, functionName: fn as any, args: args as any })
  const dry: any = await api.apis.ReviveApi.call(ORIGIN, cvfBounty, 0n, undefined, undefined, toBytes(data))
  if (!dry.result.success || dry.result.value.flags !== 0) throw new Error(`${fn} dry-run reverted: ${hex(dry.result.value?.data ?? '')}`)
  console.log(`${fn}(${rawArgs.join(', ')}) dry-run OK`)
  if (!submit) return
  const w = dry.weight_required
  const dep = dry.storage_deposit?.value ?? 0n
  const res: any = await api.tx.Revive.call({
    dest: cvfBounty, value: 0n,
    weight_limit: { ref_time: buffer(w.ref_time), proof_size: buffer(w.proof_size) },
    storage_deposit_limit: buffer(dep) + 10n ** 10n, data: toBytes(data),
  }).signAndSubmit(signer)
  if (!res.ok) throw new Error(`${fn} failed: ` + JSON.stringify(res.dispatchError))
  console.log(`✓ ${fn} (block ${res.block.hash})`)
}

main().then(() => { client.destroy(); process.exit(0) }, (e) => { console.error(e); client.destroy(); process.exit(1) })
