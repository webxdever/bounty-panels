/**
 * Deploy the bounty contracts to the PCF devnet Asset Hub (pallet-revive) with the deployer key.
 *
 *   bun scripts/deploy.ts registry [--submit]
 *       BountyRegistry: the list of bounty panels the app shows.
 *   bun scripts/deploy.ts directory [--submit]
 *       BountyDirectory on the devnet, for demo bounties. On a real deployment it lives on the bounty's chain
 *       (Kusama / Polkadot Asset Hub): deploy it there with the same artifact and set NETWORKS.*.directory.
 *   bun scripts/deploy.ts panel --network kusama --pallet multiAssetBounties --id 3 \
 *       --name "Cypherpunk Vision Fund" --controller <SS58 or 0x AccountId32> [--relay <account|deployer>] [--submit]
 *       A BountyPanel for one on-chain bounty, listed in the registry. The controller copies the bounty's roster
 *       onto it: the bounty's curator multisig (or a devnet stand-in for it). The relay (optional) may copy it
 *       too, for when the curators' multisig changed and the old one can't: a stand-in for the bridge.
 *   bun scripts/deploy.ts read <panel> <fn> [args…]       read a view function
 *
 * Signer: $DEPLOY_MNEMONIC, else the cdm devnet account (~/.cdm/accounts.json). Build first: npm run build:contracts
 * Writes scripts/deployed.json: { registry, directory, panels: [...] }.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createClient } from 'polkadot-api'
import { getWsProvider } from 'polkadot-api/ws'
import { getPolkadotSigner } from 'polkadot-api/signer'
import { devnet_asset_hub } from '@parity/product-sdk-descriptors/devnet-asset-hub'
import { sr25519CreateDerive } from '@polkadot-labs/hdkd'
import { entropyToMiniSecret, mnemonicToEntropy, ss58Address } from '@polkadot-labs/hdkd-helpers'
import { encodeAbiParameters, encodeFunctionData, decodeFunctionResult, keccak256, toBytes, type Abi } from 'viem'
import { accountBytes, toHex } from '../src/lib/multisig'

const RPC = process.env.SUBSTRATE_RPC || 'wss://asset-hub-paseo-rpc.n.dwellir.com'
// Signer: $DEPLOY_MNEMONIC, else the devnet account cdm keeps in ~/.cdm/accounts.json (same as edu).
const MNEMONIC: string =
  process.env.DEPLOY_MNEMONIC ??
  (() => {
    try { return JSON.parse(readFileSync(join(homedir(), '.cdm', 'accounts.json'), 'utf8')).devnet.mnemonic }
    catch { console.error('Set DEPLOY_MNEMONIC or create the cdm devnet account (~/.cdm/accounts.json)'); process.exit(1) }
  })()

const ROOT = join(import.meta.dir, '..')
const artifact = (n: string) => JSON.parse(readFileSync(join(ROOT, `contracts/out-pvm/${n}.sol/${n}.json`), 'utf8'))
const DEPLOYED = join(import.meta.dir, 'deployed.json')
const submit = process.argv.includes('--submit')

/** Initial (governable) parameters: generous windows; votes end early once everyone has voted and opened. */
const INITIAL_PARAMS = {
  passBps: 5001,              // simple majority of Yes vs No
  quorumBps: 5000,            // half the curators must reveal
  commitWindow: 7 * 24 * 3600, // 7 days to vote
  revealWindow: 3 * 24 * 3600, // 3 days to open votes (and again to confirm the result)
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


const arg = (k: string) => { const i = process.argv.indexOf('--' + k); return i > -1 ? process.argv[i + 1] : undefined }
const cmd = process.argv[2]

type Deployed = { network: string; deployer: string; registry?: string; directory?: string; panels: any[] }
const loadDeployed = (): Deployed => {
  try { const d = JSON.parse(readFileSync(DEPLOYED, 'utf8')); return d.panels ? d : { network: 'devnet', deployer: H160, panels: [] } }
  catch { return { network: 'devnet', deployer: H160, panels: [] } }
}

async function ensureMapped() {
  const mapped = await api.query.Revive.OriginalAccount.getValue(H160).catch(() => undefined)
  if (!mapped && submit) {
    const r: any = await api.tx.Revive.map_account().signAndSubmit(signer)
    if (!r.ok) throw new Error('map_account failed: ' + JSON.stringify(r.dispatchError))
  }
}

async function instantiate(name: string, ctorArgs: unknown[]): Promise<`0x${string}` | null> {
  const a = artifact(name)
  const code = new Uint8Array(Buffer.from(a.bytecode.object.replace(/^0x/, ''), 'hex'))
  if (Buffer.from(code.slice(0, 4)).toString('hex') !== '50564d00') throw new Error('not a PolkaVM blob: run npm run build:contracts')
  const ctor = (a.abi as any[]).find((x) => x.type === 'constructor')
  const data = toBytes(ctor ? encodeAbiParameters(ctor.inputs, ctorArgs as any) : '0x')
  const dry: any = await api.apis.ReviveApi.instantiate(ORIGIN, 0n, undefined, undefined, { type: 'Upload', value: code }, data, undefined)
  if (!dry.result.success) throw new Error(`${name} dry-run failed: ` + JSON.stringify(dry.result.value, (_k, v) => typeof v === 'bigint' ? v.toString() : v))
  const w = dry.weight_required
  const dep = dry.storage_deposit?.value ?? 0n
  console.log(`${name}: ${code.length} B, deposit ${Number(dep) / 1e10} PAS`)
  if (!submit) { console.log('dry run only (pass --submit)'); return null }
  const res: any = await api.tx.Revive.instantiate_with_code({
    value: 0n, weight_limit: { ref_time: buffer(w.ref_time), proof_size: buffer(w.proof_size) },
    storage_deposit_limit: buffer(dep), code, data, salt: undefined,
  }).signAndSubmit(signer)
  if (!res.ok) throw new Error(`${name} instantiate failed: ` + JSON.stringify(res.dispatchError))
  const ev = res.events.find((e: any) => e.type === 'Revive' && e.value?.type === 'Instantiated')
  const address = hex(ev?.value?.value?.contract ?? dry.result.value.addr).toLowerCase() as `0x${string}`
  console.log(`✓ ${name} @ ${address}`)
  return address
}

async function callAs(dest: string, abi: Abi, fn: string, args: unknown[]) {
  const data = encodeFunctionData({ abi, functionName: fn as any, args: args as any })
  const dry: any = await api.apis.ReviveApi.call(ORIGIN, dest, 0n, undefined, undefined, toBytes(data))
  if (!dry.result.success || dry.result.value.flags !== 0) throw new Error(`${fn} dry-run reverted: ${hex(dry.result.value?.data ?? '')}`)
  if (!submit) { console.log(`${fn} dry-run OK`); return }
  const w = dry.weight_required
  const res: any = await api.tx.Revive.call({
    dest, value: 0n, weight_limit: { ref_time: buffer(w.ref_time), proof_size: buffer(w.proof_size) },
    storage_deposit_limit: buffer(dry.storage_deposit?.value ?? 0n) + 10n ** 10n, data: toBytes(data),
  }).signAndSubmit(signer)
  if (!res.ok) throw new Error(`${fn} failed: ` + JSON.stringify(res.dispatchError))
  console.log(`✓ ${fn}`)
}

async function readAs(dest: string, abi: Abi, fn: string, args: unknown[]) {
  const data = encodeFunctionData({ abi, functionName: fn as any, args: args as any })
  const dry: any = await api.apis.ReviveApi.call(ORIGIN, dest, 0n, undefined, undefined, toBytes(data))
  return decodeFunctionResult({ abi, functionName: fn as any, data: hex(dry.result.value.data) as `0x${string}` })
}

async function main() {
  console.log(`deployer ${ORIGIN} (h160 ${H160})`)
  const d = loadDeployed()
  if (cmd === 'registry') {
    await ensureMapped()
    const addr = await instantiate('BountyRegistry', [])
    if (addr) { d.registry = addr; d.deployer = H160; writeFileSync(DEPLOYED, JSON.stringify(d, null, 2) + '\n') }
  } else if (cmd === 'directory') {
    await ensureMapped()
    const addr = await instantiate('BountyDirectory', [])
    if (addr) { d.directory = addr; writeFileSync(DEPLOYED, JSON.stringify(d, null, 2) + '\n') }
  } else if (cmd === 'panel') {
    if (!d.registry) throw new Error('deploy the registry first')
    const network = arg('network') ?? 'kusama', pallet = arg('pallet') ?? 'multiAssetBounties'
    const id = Number(arg('id')), name = arg('name') ?? `Bounty #${id}`, controller = arg('controller')
    if (!controller || !Number.isInteger(id)) throw new Error('--id and --controller are required')
    const ctrl = toHex(accountBytes(controller))
    await ensureMapped()
    const relayArg = arg('relay')
    const relay = relayArg === 'deployer' ? toHex(accountBytes(ORIGIN)) : relayArg ? toHex(accountBytes(relayArg)) : ('0x' + '00'.repeat(32))
    const addr = await instantiate('BountyPanel', [ctrl, relay, INITIAL_PARAMS, { network, pallet, bountyId: id, name }])
    if (!addr) return
    await callAs(d.registry, artifact('BountyRegistry').abi, 'list', [addr])
    d.panels.push({ address: addr, network, pallet, bountyId: id, name, controllerAccount: ctrl, relayAccount: relay, deployedAt: new Date().toISOString(), initialParams: INITIAL_PARAMS })
    writeFileSync(DEPLOYED, JSON.stringify(d, null, 2) + '\n')
    console.log('wrote scripts/deployed.json')
  } else if (cmd === 'read') {
    const [, , , panel, fn, ...rest] = process.argv
    console.log(await readAs(panel, artifact('BountyPanel').abi, fn, rest))
  } else {
    console.log('usage: bun scripts/deploy.ts registry|directory|panel|read …')
  }
}

main().then(() => { client.destroy(); process.exit(0) }, (e) => { console.error(e); client.destroy(); process.exit(1) })
