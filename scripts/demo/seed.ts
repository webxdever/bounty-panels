/**
 * Seed demo data on the first BountyPanel (scripts/deployed.json) so the dashboard shows a panel at work.
 *
 *   bun scripts/demo/seed.ts            # runs every step not yet done (state in scripts/demo/state.json)
 *   bun scripts/demo/seed.ts --status   # print which steps are done
 *
 * Accounts: scripts/demo/accounts.json (throwaway testnet keys, made by gen-accounts.ts). The cdm devnet
 * deployer funds them. The panel's controller is a demo multisig (ada, ben, cleo; 2 of 3), standing in for the
 * bounty's curator multisig: it sets the panel with Multisig.as_multi, exactly as real signatories would.
 *
 * Every ballot runs exactly as the app runs it: a commonSalt sealed to each curator and observer, commits of
 * keccak(vote, oneTimeSalt, commonSalt, voter, ballotId), salt reveals, then attestations of the local tally.
 *
 * The roster: the bounty's curator is played by a stand-in pure proxy on the devnet, held (Any) by the deployer,
 * which also plays the bounty chain's governance and is the panel's relay (the bridge stand-in). The curators'
 * multisig is its Governance proxy and publishes the roster (this panel + the curators' app accounts) in the
 * BountyDirectory on the devnet, exactly as it would on Kusama, and copies it onto the panel (one as_multi:
 * both calls in a batch, since here both contracts are on the same chain).
 * Mid-way the signatories rotate: ben leaves, dee joins; the new multisig becomes the curator's proxy, publishes
 * the new roster, and the old one copies it with control handed over, which cancels the vote that was open.
 * Then governance removes that proxy (the roster lapses), appoints a third multisig, which publishes the roster
 * again, and the relay copies it because the old multisig won't. You join last, after requesting a seat in the
 * app; then the ballots that wait on you open.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { encodeDisclosure } from '../../src/lib/disclose'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { createClient, type PolkadotSigner } from 'polkadot-api'
import { getWsProvider } from 'polkadot-api/ws'
import { devnet_asset_hub } from '@parity/product-sdk-descriptors/devnet-asset-hub'
import { getPolkadotSigner } from 'polkadot-api/signer'
import { sr25519CreateDerive } from '@polkadot-labs/hdkd'
import { entropyToMiniSecret, mnemonicToEntropy, ss58Address } from '@polkadot-labs/hdkd-helpers'
import { keccak256 } from 'viem'
import { nacl } from '@parity/product-sdk-crypto'
import { hashToCid } from '@parity/product-sdk-cloud-storage'
import { blake2b } from '@noble/hashes/blake2.js'
import { createPublicClient, http, encodeFunctionData, decodeErrorResult, hexToBytes, bytesToHex, toBytes } from 'viem'
import { panelAbi as abi, directoryAbi } from '../../src/lib/abi'
import type { Abi } from 'viem'
import { multisigAccount, bytesToSs58, sortedOthers, accountBytes } from '../../src/lib/multisig'
import { h160OfAccount } from '../../src/lib/endorse'
import { seal, sealCommonSalt, newCommonSalt, oneTimeSalt, commitment, tally, openCommonSalt, type KeyPair } from '../../src/lib/crypto'

// ── config ──
const AH_RPC = 'wss://asset-hub-paseo-rpc.n.dwellir.com'
const BULLETIN_RPC = 'wss://bulletin-paseo.tservices.es:8443'
const ETH_RPC = 'https://eth-rpc-testnet.polkadot.io'
const DEPLOYED = join(import.meta.dir, '../deployed.json')
const CONTRACT = JSON.parse(readFileSync(DEPLOYED, 'utf8')).panels[0].address as `0x${string}`
const DIRECTORY = JSON.parse(readFileSync(DEPLOYED, 'utf8')).directory as `0x${string}`
const BOUNTY = { network: 'kusama', pallet: 'multiAssetBounties', bountyId: 3 }
const ME = '0xfdec91030630a8e1c595b24ec2a3a5852a39add6' as const // the real first curator
const FUND = 40n * 10n ** 10n // 40 PAS per demo account
const DAY = 86_400

const ACC = JSON.parse(readFileSync(join(import.meta.dir, 'accounts.json'), 'utf8')) as Record<string, { mnemonic: string; ss58: string; h160: `0x${string}`; encSeed: `0x${string}` }>
const STATE_FILE = join(import.meta.dir, `state-${CONTRACT.slice(0, 10)}.json`)
const state: { done: string[]; apps: Record<string, number>; standIn?: string } = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : { done: [], apps: {} }
const save = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2))

// ── chain plumbing ──
const ah = createClient(getWsProvider(AH_RPC))
const api: any = ah.getTypedApi(devnet_asset_hub)
const eth = createPublicClient({ transport: http(ETH_RPC) })
const view = <T = any>(functionName: string, args: unknown[] = []) =>
  eth.readContract({ address: CONTRACT, abi, functionName: functionName as never, args: args as never }) as Promise<T>

interface Actor { name: string; ss58: string; h160: `0x${string}`; signer: PolkadotSigner; kp?: KeyPair }
/** sr25519 key at `path` (the app's dev sign-in uses //local); H160 = keccak256(pubkey)[12:] as pallet-revive maps it. */
function sr(mnemonic: string, path: string) {
  const kp = sr25519CreateDerive(entropyToMiniSecret(mnemonicToEntropy(mnemonic)))(path)
  return {
    ss58: ss58Address(kp.publicKey),
    h160: ('0x' + keccak256(kp.publicKey).slice(26)) as `0x${string}`,
    signer: getPolkadotSigner(kp.publicKey, 'Sr25519', kp.sign),
  }
}
const actor = (name: string): Actor => {
  const a = ACC[name]
  const d = sr(a.mnemonic, '//local')
  if (d.ss58 !== a.ss58 || d.h160 !== a.h160) throw new Error(`${name}: derived account does not match accounts.json`)
  const seed = hexToBytes(a.encSeed)
  const k = nacl.box.keyPair.fromSecretKey(seed)
  return { name, ss58: a.ss58, h160: a.h160, signer: d.signer, kp: { publicKey: k.publicKey, secretKey: k.secretKey, seed } }
}
const deployerMnemonic = JSON.parse(readFileSync(join(homedir(), '.cdm/accounts.json'), 'utf8')).devnet.mnemonic
const admin: Actor = (() => {
  const d = sr(deployerMnemonic, '')
  return { name: 'setup-admin', ...d }
})()

const A = Object.fromEntries(Object.keys(ACC).map((n) => [n, actor(n)])) as Record<string, Actor>
/** the applicant's payout address on Kusama (their own key, Kusama prefix) */
const ksmAddr = (a: Actor) => bytesToSs58(accountBytes(a.ss58), 2)
const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x))

/** Submit a signed extrinsic and resolve once finalized, so the next read (eth-rpc, storage) sees it. */
function send(tx: any, who: Actor, what: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const sub = tx.signSubmitAndWatch(who.signer).subscribe({
      next: (e: any) => {
        if (e.type === 'finalized') {
          sub.unsubscribe()
          if (!e.ok) reject(new Error(`${what} (${who.name}) failed: ${json(e.dispatchError)}`))
          else resolve(e)
        }
      },
      error: (err: any) => reject(new Error(`${what} (${who.name}): ${err?.message ?? err}`)),
    })
  })
}

/** A Revive.call to the panel (or `dest` with `cabi`) from `origin` (SS58), dry-run first. */
async function contractTx(origin: string, label: string, fn: string, args: unknown[] = [], dest: `0x${string}` = CONTRACT, cabi: Abi = abi as Abi): Promise<any> {
  const data = encodeFunctionData({ abi: cabi, functionName: fn as never, args: args as never })
  const dry: any = await api.apis.ReviveApi.call(origin, dest, 0n, undefined, undefined, toBytes(data))
  const ret = dry.result.success ? dry.result.value : null
  if (!ret || ret.flags !== 0) {
    let reason = json(dry.result.value)
    try { const d = decodeErrorResult({ abi: cabi, data: (ret?.data?.asHex?.() ?? ret?.data) as `0x${string}` }); reason = `${d.errorName}(${json(d.args)})` } catch { /* raw */ }
    throw new Error(`${fn} by ${label} would revert: ${reason}`)
  }
  const w = dry.weight_required
  const dep = dry.storage_deposit?.value ?? 0n
  return api.tx.Revive.call({
    dest, value: 0n,
    weight_limit: { ref_time: (w.ref_time * 3n) / 2n, proof_size: (w.proof_size * 3n) / 2n },
    storage_deposit_limit: (dep * 3n) / 2n + 10n ** 10n, data: toBytes(data),
  })
}
/** Dry-run then submit a contract call as `who`. */
async function call(who: Actor, fn: string, args: unknown[] = []): Promise<any> {
  return send(await contractTx(who.ss58, who.name, fn, args), who, fn)
}

// ── the demo multisig (stand-in for the bounty's curator multisig) ──
interface Multisig { name: string; signers: Actor[]; threshold: number; ss58: string; account: `0x${string}` }
const multisig = (name: string, signers: Actor[], threshold: number): Multisig => {
  const id = multisigAccount(signers.map((s) => s.ss58), threshold)
  return { name, signers, threshold, ss58: bytesToSs58(id, 42), account: bytesToHex(id) as `0x${string}` }
}
/** Dispatch `inner` from the multisig: the first approver opens it, the last one's as_multi executes it. */
async function asMulti(m: Multisig, approvers: Actor[], inner: any, what: string) {
  const encoded = await inner.getEncodedData()
  const bytes: Uint8Array = encoded instanceof Uint8Array ? encoded : encoded.asBytes()
  const hash = bytesToHex(blake2b(bytes, { dkLen: 32 }))
  const info: any = await api.apis.TransactionPaymentCallApi.query_call_info(inner.decodedCall, bytes.length)
  const others = (who: Actor) => sortedOthers(m.signers.map((s) => s.ss58), who.ss58).map((b) => bytesToSs58(b, 42))
  for (let i = 0; i < approvers.length; i++) {
    const who = approvers[i]
    const pending: any = await api.query.Multisig.Multisigs.getValue(m.ss58, hash)
    const timepoint = pending ? { height: pending.when.height, index: pending.when.index } : undefined
    const tx = i === approvers.length - 1
      ? api.tx.Multisig.as_multi({ threshold: m.threshold, other_signatories: others(who), maybe_timepoint: timepoint, call: inner.decodedCall, max_weight: info.weight })
      : api.tx.Multisig.approve_as_multi({ threshold: m.threshold, other_signatories: others(who), maybe_timepoint: timepoint, call_hash: hash, max_weight: info.weight })
    const r = await send(tx, who, `${what} (${m.name} ${i + 1}/${approvers.length})`)
    const failed = r.events?.find((e: any) => e.type === 'Multisig' && e.value?.type === 'MultisigExecuted' && e.value.value?.result?.success === false)
    if (failed) throw new Error(`${what}: the multisig executed it but the call failed: ${json(failed.value.value.result)}`)
    last = r
  }
  console.log(`   ${m.name}: ${what}`)
  return last
}
let last: any
const M1 = multisig('multisig A', [A.ada, A.ben, A.cleo], 2)
const M2 = multisig('multisig B', [A.ada, A.cleo, A.dee], 2)
/** The curator multisig governance appoints after removing multisig B. */
const M3 = multisig('multisig C', [A.cleo, A.dee, A.ben], 2)
const asController = async (m: Multisig, approvers: Actor[], fn: string, args: unknown[]) =>
  asMulti(m, approvers, await contractTx(m.ss58, m.name, fn, args), fn)
const all = (ps: Promise<unknown>[]) => Promise.all(ps)

// ── the stand-in curator and the roster ──
const sameAcc = (a: string, b: string) => bytesToHex(accountBytes(a)) === bytesToHex(accountBytes(b))
const standIn = () => { if (!state.standIn) throw new Error('no stand-in curator yet'); return state.standIn }
/** Governance (the deployer, holding the stand-in curator's Any proxy) acts for the curator account. */
const asCurator = (inner: any, what: string) =>
  send(api.tx.Proxy.proxy({ real: { type: 'Id', value: standIn() }, force_proxy_type: undefined, call: inner.decodedCall }), admin, what)
const govProxy = (m: Multisig, add: boolean) => asCurator(
  (add ? api.tx.Proxy.add_proxy : api.tx.Proxy.remove_proxy)({ delegate: { type: 'Id', value: m.ss58 }, proxy_type: { type: 'Governance', value: undefined }, delay: 0 }),
  `${add ? 'add' : 'remove'} ${m.name} as the curator's Governance proxy`)
const ZERO32 = `0x${'0'.repeat(64)}` as `0x${string}`
/** The directory call that names this panel and its curators, from the curators' multisig. */
const rosterTx = (m: Multisig, curators: `0x${string}`[]) =>
  contractTx(m.ss58, m.name, 'setPanel', [BOUNTY.network, BOUNTY.pallet, BOUNTY.bountyId, 'paseo-asset-hub', CONTRACT, curators], DIRECTORY, directoryAbi as Abi)
/** The curators' multisig publishes the roster and copies it onto the panel, in one as_multi (both calls batched). */
async function rosterAndCopy(m: Multisig, approvers: Actor[], curators: `0x${string}`[], newController: `0x${string}` = ZERO32) {
  const epoch = Number(await view('panelEpoch')) + 1
  const calls = [await rosterTx(m, curators), await contractTx(m.ss58, m.name, 'setPanel', [epoch, curators, newController])]
  await asMulti(m, approvers, api.tx.Utility.batch_all({ calls: calls.map((c) => c.decodedCall) }), `publish the roster (${curators.length} curators) and copy it as panel #${epoch}`)
}

// ── keys and envelopes ──
async function panelKeys() {
  const [curators, observers] = await Promise.all([view<`0x${string}`[]>('curators'), view<`0x${string}`[]>('observers')])
  const order = [...curators, ...observers].map((a) => a.toLowerCase() as `0x${string}`)
  const keys: Record<string, `0x${string}`> = {}
  for (const a of order) keys[a] = await view<`0x${string}`>('encKey', [a])
  const missing = order.filter((a) => /^0x0+$/.test(keys[a]))
  return { curators: curators.map((c) => c.toLowerCase()), order, keys, missing }
}
const pub = (a: Actor) => bytesToHex(a.kp!.publicKey)

// ── ballots ──
let pollCommon: `0x${string}` | null = null
/** A fresh commonSalt sealed to the panel (kept for the poll step, which votes itself). */
function sealCommonSaltFor(p: { order: `0x${string}`[]; keys: Record<string, `0x${string}`> }) {
  const c = newCommonSalt()
  pollCommon = bytesToHex(c)
  return sealCommonSalt(c, p.order.map((a) => p.keys[a]))
}
type V = 1 | 2 | 3
/**
 * Open a ballot with `fn(args…, saltBoxes)` as `opener`, then have the demo curators vote `votes`
 * (by name; missing = no vote). With `finish`, reveal and attest the tally so the ballot is enacted.
 */
async function ballot(opener: Actor, fn: string, args: unknown[], votes: Record<string, V>, finish = true) {
  const p = await panelKeys()
  if (p.missing.length) throw new Error(`panel members without an encryption key: ${p.missing.join(', ')}`)
  const common = newCommonSalt()
  const commonHex = bytesToHex(common)
  const boxes = sealCommonSalt(common, p.order.map((a) => p.keys[a]))
  await call(opener, fn, [...args, boxes])
  const id = Number(await view('ballotCount'))
  const voters = Object.entries(votes).map(([n, v]) => ({ a: A[n], v }))
  await all(voters.map(({ a, v }) => call(a, 'commitVote', [id, commitment(v, oneTimeSalt(a.kp!, id, a.h160), commonHex, a.h160, id)])))
  if (!finish) { console.log(`   ballot #${id} ${fn} open, ${voters.length} committed`); return id }
  await all(voters.map(({ a }) => call(a, 'revealSalt', [id, oneTimeSalt(a.kp!, id, a.h160)])))
  const b = await view<any>('getBallot', [id])
  const [vs, , , commits, salts] = await view<any[]>('ballotVotes', [id])
  const t = tally(vs.map((x: string) => x.toLowerCase()), commits, salts, commonHex, id, Number(b.passBps), Number(b.quorumBps))
  // attest until a majority of the eligible curators agree (the contract finalizes then)
  const need = Math.floor(Number(b.eligible) / 2) + 1
  for (const { a } of voters.slice(0, need)) await call(a, 'attestOutcome', [id, t.passed])
  const after = await view<any>('getBallot', [id])
  console.log(`   ballot #${id} ${fn}: yes ${t.yes} no ${t.no} abstain ${t.abstain} → ${after.finalized ? (after.passed ? 'passed' : 'failed') : 'NOT FINALIZED'}`)
  return id
}
/** Finish ballots a previous (interrupted) run left open: reveal for every demo voter that committed, then attest
 *  the tallied outcome (the commonSalt is recovered from a demo voter's sealed box). Ballots with missing commits
 *  that are still in the commit phase are left alone. */
async function resumeOpenBallots() {
  const open = (await view<bigint[]>('openBallots')).map(Number)
  for (const id of open) {
    const byH = new Map(Object.values(A).map((a) => [a.h160.toLowerCase(), a]))
    const [vs, , boxes, commits] = await view<any[]>('ballotVotes', [id])
    const voters = (vs as string[]).map((x) => x.toLowerCase())
    const phase = Number(await view('phaseOf', [id]))
    if (phase === 0) { console.log(`   ballot #${id} still in its commit phase, left open`); continue }
    const mine = voters.map((v, i) => ({ a: byH.get(v), i })).filter((x) => x.a?.kp)
    if (!mine.length) { console.log(`   ballot #${id}: no demo voter, left open`); continue }
    const common = openCommonSalt((boxes as `0x${string}`[])[mine[0].i], mine[0].a!.kp!)
    if (!common) { console.log(`   ballot #${id}: couldn't recover its salt, left open`); continue }
    for (const { a, i } of mine) {
      const [, , , , salts] = await view<any[]>('ballotVotes', [id])
      if (!/^0x0*$/.test(commits[i]) && /^0x0*$/.test(salts[i])) await call(a!, 'revealSalt', [id, oneTimeSalt(a!.kp!, id, a!.h160)])
    }
    const b = await view<any>('getBallot', [id])
    const [vs2, , , c2, s2, att] = await view<any[]>('ballotVotes', [id])
    const t = tally(vs2.map((x: string) => x.toLowerCase()), c2, s2, common, id, Number(b.passBps), Number(b.quorumBps))
    for (const { a, i } of mine) {
      if ((await view<any>('getBallot', [id])).finalized) break
      if (Number(att[i]) === 0) await call(a!, 'attestOutcome', [id, t.passed])
    }
    const after = await view<any>('getBallot', [id])
    console.log(`   resumed ballot #${id}: ${after.finalized ? (after.passed ? 'passed' : 'failed') : 'NOT FINALIZED'}`)
  }
}
/** Only open a start-review on applications still waiting for one (so a re-run skips finished work). */
async function stageOf(app: number) { return Number((await view<any>('getApplication', [app])).stage) }
const REVIEW_WHY: Record<string, string> = {
  zkvote: 'Private voting is core to the fund and the team shipped similar circuits before.',
  mixnet: 'Network-level privacy is a gap on Polkadot; worth a full review.',
  msgsdk: 'Fits the fund, but the scope is broad, so we will likely need questions.',
  payroll: 'Interesting use case; the budget needs a closer look.',
  anoncreds: 'Credentials with revocation are in scope; strong prior work.',
  xcmonion: 'Ambitious; let us review before deciding.',
  forum: 'Community tooling is in scope.',
  workshops: 'Education is part of the fund mandate and the ask is small.',
}
const yes3: Record<string, V> = { ada: 1, ben: 1, cleo: 1 }
const yes2no1: Record<string, V> = { ada: 1, ben: 1, cleo: 2 }

// ── Bulletin ──
const bulletin = createClient(getWsProvider(BULLETIN_RPC))
const bapi: any = bulletin.getUnsafeApi()
async function bulletinReady() {
  const v: any = await bapi.query.TransactionStorage.Authorizations.getValue({ type: 'Account', value: A.storage.ss58 }).catch(() => null)
  const block = (await bulletin.getFinalizedBlock()).number
  return !!v && v.expiration > block && v.extent.bytes < v.extent.bytes_allowance - 50_000n
}
async function upload(bytes: Uint8Array): Promise<string> {
  await send(bapi.tx.TransactionStorage.store({ data: bytes }), A.storage, 'bulletin store')
  // same CID the app derives from the host's preimage hash (raw codec, blake2b-256)
  return hashToCid(bytesToHex(blake2b(bytes, { dkLen: 32 })))
}

// ── content ──
const COUNTRIES = ['Germany', 'Portugal', 'Argentina', 'Kenya', 'Japan', 'Canada', 'Estonia', 'Brazil']
const now = Math.floor(Date.now() / 1000)
const ms = (title: string, days: number, amount: number) => ({ title, due: BigInt(now + days * DAY), amount: BigInt(amount) })
interface AppSpec { key: string; by: string; title: string; category: string; summary: string; problem: string; approach: string; team: string; links: string[]; name: string; contact: string; privTeam: string; milestones: ReturnType<typeof ms>[] }
const APPS: AppSpec[] = [
  {
    key: 'zkvote', by: 'app1', title: 'Shielded DAO voting with ZK membership proofs', category: 'cryptography',
    summary: 'A drop-in pallet and SDK that lets DAO members vote without revealing which member they are, using Semaphore-style membership proofs verified on Asset Hub.',
    problem: 'On-chain governance today links every vote to an account. Members self-censor and vote buying is trivially verifiable.',
    approach: 'Port a Semaphore-style circuit to arkworks, verify Groth16 proofs in a PolkaVM contract, and ship a TypeScript SDK plus a reference voting UI.',
    team: 'Two applied cryptographers with prior Zcash and Aztec contributions.', links: ['https://github.com/example/zk-vote'],
    name: 'Mira Okafor', contact: 'mira@zkvote.example', privTeam: 'Mira Okafor (lead), Tomas Lind (circuits)',
    milestones: [ms('Circuit + Rust prover', -20, 18000), ms('PolkaVM verifier contract', 5, 22000), ms('SDK, UI and audit fixes', 45, 15000)],
  },
  {
    key: 'mixnet', by: 'app2', title: 'Mixnet transport for Polkadot light clients', category: 'privacy',
    summary: 'Route smoldot light-client traffic through a Loopix-style mixnet so RPC providers and network observers cannot link users to the queries they make.',
    problem: 'Light clients leak which accounts and contracts a user cares about to every peer they query.',
    approach: 'Sphinx packet format, cover traffic and a small permissioned mix set run by community operators; smoldot integration behind a feature flag.',
    team: 'Networking engineers from the Nym and libp2p ecosystems.', links: ['https://github.com/example/lc-mixnet', 'https://example.org/mixnet-paper.pdf'],
    name: 'Jonas Weber', contact: 'jonas@mixlabs.example', privTeam: 'Jonas Weber, Aiko Tanaka, R. Silva',
    milestones: [ms('Sphinx packets + mix node', -35, 25000), ms('smoldot integration', -3, 30000), ms('Public testnet with 9 mixes', 40, 20000)],
  },
  {
    key: 'msgsdk', by: 'app3', title: 'End-to-end encrypted group messaging SDK', category: 'privacy',
    summary: 'An MLS-based group messaging SDK for Polkadot apps, with keys bound to product accounts and messages carried over the Statement Store.',
    problem: 'Every app re-invents chat encryption, usually without forward secrecy or proper group membership changes.',
    approach: 'Wrap OpenMLS, add a Statement Store transport and a key directory contract; React hooks for apps.',
    team: 'Former Matrix and Signal protocol contributors.', links: ['https://github.com/example/mls-dot'],
    name: 'Priya Raman', contact: 'priya@mlsdot.example', privTeam: 'Priya Raman, Leo Brandt',
    milestones: [ms('MLS core + key directory', 30, 20000), ms('Statement Store transport', 60, 15000)],
  },
  {
    key: 'payroll', by: 'app4', title: 'Confidential payroll on Asset Hub', category: 'privacy',
    summary: 'Pay contributors in stablecoins without publishing every salary on chain, using confidential asset transfers and per-payee viewing keys.',
    problem: 'DAOs and foundations that pay on chain expose every contributor’s compensation to the world.',
    approach: 'Pedersen-committed balances with range proofs, a payroll contract that batches payouts, and an auditor viewing key for accounting.',
    team: 'A two-person team that shipped confidential transfers on another L1.', links: ['https://github.com/example/conf-payroll'],
    name: 'Daniel Fischer', contact: 'dan@confpay.example', privTeam: 'Daniel Fischer, Sara Kim',
    milestones: [ms('Confidential transfer primitive', 35, 30000), ms('Payroll contract + auditor keys', 75, 25000)],
  },
  {
    key: 'anoncreds', by: 'app5', title: 'Anonymous credentials wallet', category: 'identity',
    summary: 'A wallet that holds BBS+ credentials and proves attributes (“over 18”, “member of X”) to Polkadot apps without revealing the credential or the holder.',
    problem: 'Proof of personhood and KYC flows force users to hand over far more data than an app needs.',
    approach: 'BBS+ selective disclosure in Rust/WASM, an issuer registry contract, and wallet integration for the Polkadot App.',
    team: 'Identity researchers with Hyperledger AnonCreds experience.', links: ['https://github.com/example/anoncreds-dot'],
    name: 'Elena Petrova', contact: 'elena@anoncreds.example', privTeam: 'Elena Petrova, Marcus Hill, Ines Duarte',
    milestones: [ms('BBS+ library and issuer registry', 40, 28000), ms('Wallet integration', 80, 22000)],
  },
  {
    key: 'xcmonion', by: 'app6', title: 'Onion routing for XCM messages', category: 'infrastructure',
    summary: 'Hide the origin chain of XCM transfers by onion-routing them through intermediate parachains.',
    problem: 'Cross-chain transfers reveal the full path of funds.',
    approach: 'Layered XCM programs that each hop peels and forwards.',
    team: 'Solo developer.', links: [],
    name: 'K. Novak', contact: 'knovak@example.org', privTeam: 'K. Novak',
    milestones: [ms('Prototype across 3 parachains', 30, 60000)],
  },
  {
    key: 'forum', by: 'app7', title: 'Metadata-resistant community forum', category: 'privacy',
    summary: 'A forum where posting does not reveal who posted or when, built on Statement Store with ring signatures.',
    problem: 'Community forums leak who talks to whom.',
    approach: 'Ring-signed posts, delayed batch publishing and a Bulletin-backed archive.',
    team: 'Two web developers.', links: ['https://github.com/example/quiet-forum'],
    name: 'Sam Ortiz', contact: 'sam@quietforum.example', privTeam: 'Sam Ortiz, Noor Aziz',
    milestones: [ms('Ring signature posting', 25, 12000), ms('Archive + moderation tools', 55, 10000)],
  },
  {
    key: 'stealth', by: 'app8', title: 'Stealth address library for Asset Hub', category: 'tooling',
    summary: 'Let anyone receive assets at a fresh one-time address derived from a public meta-address, with a scanner for wallets.',
    problem: 'Reusing one receiving address links every payment a person receives.',
    approach: 'ERC-5564-style stealth addresses adapted to sr25519, a registry contract and a wallet scanning library.',
    team: 'Wallet developers with Talisman contributions.', links: ['https://github.com/example/dot-stealth'],
    name: 'Hana Sato', contact: 'hana@stealth.example', privTeam: 'Hana Sato, Ben Ode',
    milestones: [ms('sr25519 stealth derivation + registry', 21, 9000), ms('Wallet scanner + docs', 42, 6000)],
  },
  {
    key: 'workshops', by: 'app1', title: 'Cypherpunk privacy workshops (3 cities)', category: 'research',
    summary: 'Hands-on workshops on running private Polkadot infrastructure, with recorded sessions and open course material.',
    problem: 'Builders know privacy matters but rarely see working privacy tooling end to end.',
    approach: 'Three one-day workshops (Berlin, Lisbon, Buenos Aires) with open slides and recordings.',
    team: 'Educators from the cypherpunk community.', links: ['https://example.org/workshops'],
    name: 'Mira Okafor', contact: 'mira@zkvote.example', privTeam: 'Mira Okafor + local hosts',
    milestones: [ms('Workshops held, material published', -10, 8000)],
  },
  {
    key: 'analytics', by: 'app6', title: 'Privacy-preserving usage analytics for dApps', category: 'privacy',
    summary: 'Differentially private, aggregate-only analytics so dApp teams can measure usage without tracking users.',
    problem: 'Teams ship trackers because they have no private alternative.',
    approach: 'Local differential privacy in the client, aggregation via Statement Store, public dashboards.',
    team: 'Data engineers with privacy research background.', links: ['https://github.com/example/dp-analytics'],
    name: 'K. Novak', contact: 'knovak@example.org', privTeam: 'K. Novak, L. Moreau',
    milestones: [ms('Client SDK with LDP', 30, 14000), ms('Aggregator + dashboards', 60, 11000)],
  },
]

// ── steps ──
const steps: [string, () => Promise<void>][] = [
  ['fund', async () => {
    for (const t of [...Object.values(A).filter((x) => x.name !== 'storage').map((x) => ({ name: x.name, ss58: x.ss58 })), { name: M1.name, ss58: M1.ss58 }, { name: M2.name, ss58: M2.ss58 }, { name: M3.name, ss58: M3.ss58 }]) {
      const acct: any = await api.query.System.Account.getValue(t.ss58)
      if (acct.data.free >= FUND / 2n) continue
      await send(api.tx.Balances.transfer_keep_alive({ dest: { type: 'Id', value: t.ss58 }, value: FUND }), admin, `fund ${t.name}`)
    }
  }],
  ['map', async () => {
    await all(Object.values(A).filter((a) => a.name !== 'storage').map(async (a) => {
      const m = await api.query.Revive.OriginalAccount.getValue(a.h160).catch(() => undefined)
      if (!m) await send(api.tx.Revive.map_account(), a, 'map_account')
    }))
    // the multisigs call the contract too, so they need a mapping (dispatched through the multisig)
    for (const [m, who] of [[M1, [A.ada, A.ben]], [M2, [A.ada, A.cleo]], [M3, [A.cleo, A.dee]]] as const) {
      const h160 = ('0x' + keccak256(accountBytes(m.ss58)).slice(26)) as `0x${string}`
      if (!(await api.query.Revive.OriginalAccount.getValue(h160).catch(() => undefined))) await asMulti(m, [...who], api.tx.Revive.map_account(), 'map_account')
    }
  }],
  ['keys', async () => {
    await all(Object.values(A).filter((a) => a.name !== 'storage').map(async (a) => {
      const k = await view<string>('encKey', [a.h160])
      if (k.toLowerCase() !== pub(a).toLowerCase()) await call(a, 'registerEncKey', [pub(a)])
    }))
  }],
  ['stand-in', async () => {
    if (!state.standIn) {
      const r = await send(api.tx.Proxy.create_pure({ proxy_type: { type: 'Any', value: undefined }, delay: 0, index: 0 }), admin, 'create the stand-in curator')
      const ev = r.events.find((e: any) => e.type === 'Proxy' && e.value.type === 'PureCreated')
      state.standIn = ev.value.value.pure; save()
      await send(api.tx.Balances.transfer_keep_alive({ dest: { type: 'Id', value: state.standIn }, value: 10n * 10n ** 10n }), admin, 'fund the stand-in curator')
    }
    const [list] = await api.query.Proxy.Proxies.getValue(standIn())
    if (!list.some((p: any) => sameAcc(p.delegate, M1.ss58))) await govProxy(M1, true)
    const d = JSON.parse(readFileSync(DEPLOYED, 'utf8'))
    d.demoAuthority = { [`${BOUNTY.network}/${BOUNTY.pallet}/${BOUNTY.bountyId}`]: { curator: standIn(), governance: admin.ss58 } }
    writeFileSync(DEPLOYED, JSON.stringify(d, null, 2) + '\n')
    console.log(`   stand-in curator ${standIn()}, held by ${admin.ss58} (Any); ${M1.name} is its Governance proxy`)
  }],
  ['roster-1', async () => {
    const ctrl = (await view<string>('controllerAccount')).toLowerCase()
    if (ctrl !== M1.account.toLowerCase()) throw new Error(`the panel's controller ${ctrl} is not ${M1.name} ${M1.account}`)
    await rosterAndCopy(M1, [A.ada, A.ben], [A.ada.h160, A.ben.h160, A.cleo.h160])
  }],
  ['gov-observer', async () => { await ballot(A.ada, 'proposeRole', [6, A.obi.h160, 'Obi runs the Kusama privacy community call and asked to follow our reviews as a read-only observer.'], yes3) }],
  ['submit', async () => {
    const p = await panelKeys()
    for (const s of APPS) {
      if (state.apps[s.key]) continue
      const who = A[s.by]
      const priv = seal({ name: s.name, contact: s.contact, country: COUNTRIES[s.key.length % COUNTRIES.length], team: s.privTeam }, { ...p.keys, [who.h160]: pub(who) })
      const body = JSON.stringify({ problem: s.problem, approach: s.approach, team: s.team, links: s.links, payoutAddress: ksmAddr(who) })
      const total = s.milestones.reduce((t, m) => t + m.amount, 0n)
      await call(who, 'submitApplication', [s.title, s.category, s.summary, body, bytesToHex(priv), total, s.milestones])
      state.apps[s.key] = Number(await view('applicationCount'))
      save()
      console.log(`   #${state.apps[s.key]} ${s.title}`)
    }
  }],
  ['start-reviews', async () => {
    await resumeOpenBallots()
    for (const k of ['zkvote', 'mixnet', 'msgsdk', 'payroll', 'anoncreds', 'xcmonion', 'forum', 'workshops']) {
      if ((await stageOf(state.apps[k])) !== 1) continue
      await ballot(A.ada, 'proposeStartReview', [state.apps[k], REVIEW_WHY[k] ?? ''], k === 'xcmonion' ? yes2no1 : yes3)
    }
  }],
  ['decisions', async () => {
    for (const k of ['zkvote', 'mixnet', 'workshops']) await ballot(A.ben, 'proposeDecision', [state.apps[k], 'Review done and open questions settled; ready for the final vote.'], k === 'mixnet' ? yes2no1 : yes3)
    await ballot(A.cleo, 'proposeDecision', [state.apps.xcmonion, 'We discussed it enough; I think the routing design is unproven, so let us decide now.'], { ada: 2, ben: 2, cleo: 1 })
  }],
  ['withdraw', async () => { await call(A.app7, 'withdraw', [state.apps.forum]) }],
  ['milestones', async () => {
    const z = state.apps.zkvote, m = state.apps.mixnet, w = state.apps.workshops
    await call(A.app1, 'submitMilestone', [z, 0, 'Circuit and prover released: github.com/example/zk-vote/releases/v0.1 (benchmarks in README).'])
    await ballot(A.cleo, 'proposeMilestoneReview', [z, 0, 'Release v0.1 is tagged and the benchmarks in the README reproduce.'], yes3)
    await call(A.ada, 'markMilestonePaid', [z, 0, 'Demo payout (multisig, no Kusama child bounty)'])
    await call(A.app1, 'submitMilestone', [z, 1, 'Verifier contract deployed on devnet; gas report and tests in PR #42.'])
    await call(A.app2, 'submitMilestone', [m, 0, 'Sphinx packets and mix node: github.com/example/lc-mixnet/tree/m1, demo video linked in README.'])
    await ballot(A.ada, 'proposeMilestoneReview', [m, 0, 'Mix node runs and the demo video matches the milestone description.'], yes2no1)
    await call(A.app1, 'submitMilestone', [w, 0, 'All three workshops held; slides and recordings at example.org/workshops/material.'])
    await ballot(A.ben, 'proposeMilestoneReview', [w, 0, 'All three workshops took place; recordings and slides are online.'], yes3)
    await call(A.ben, 'markMilestonePaid', [w, 0, 'Demo payout (multisig, no Kusama child bounty)'])
  }],
  ['notes', async () => {
    const p = await panelKeys()
    const note = (text: string) => bytesToHex(seal({ type: 'draft', text }, p.keys))
    await call(A.ada, 'addNote', [state.apps.stealth, note('Does the scanner need the viewing key on a server, or can it run fully in the wallet?')])
    await call(A.ben, 'addNote', [state.apps.stealth, note('Ask how they handle the sr25519 vs ed25519 derivation difference; ERC-5564 assumes secp256k1.')])
    await call(A.cleo, 'addNote', [state.apps.anoncreds, note('Budget looks fine. Who maintains the issuer registry after the grant ends?')])
  }],
  ['qa', async () => {
    if (!(await bulletinReady())) throw new Error(`WAITING: Bulletin storage is not authorized for the demo uploader ${A.storage.ss58}. Authorize it, then re-run.`)
    const p = await panelKeys()
    const to = (app: Actor) => ({ ...p.keys, [app.h160]: pub(app) })
    // msgsdk: questions sent, applicant has not answered yet
    const q3 = await upload(seal({ type: 'questions', intro: 'Thanks for the application. A few questions before we decide:', questions: [
      'How do you handle MLS epoch changes when a member is offline for weeks?',
      'Who runs the key directory contract, and can it be upgraded?',
      'Can you split the Statement Store transport into its own milestone with a separate budget?',
    ] }, to(A.app3)))
    await ballot(A.ben, 'proposeQuestions', [state.apps.msgsdk, q3, ''], yes3)
    // payroll: questions sent and answered → back with the curators
    const q4 = await upload(seal({ type: 'questions', questions: [
      'Which range proof system do you use, and what does a payout batch cost in weight?',
      'How is the auditor viewing key rotated if an auditor leaves?',
    ] }, to(A.app4)))
    await ballot(A.ada, 'proposeQuestions', [state.apps.payroll, q4, ''], yes3)
    const a4 = await upload(seal({ type: 'answers', answers: [
      { q: 'Which range proof system do you use, and what does a payout batch cost in weight?', a: 'Bulletproofs+ with batch verification; a 20-payee batch is ~0.4 of the block weight on our benchmarks (table attached in the repo).' },
      { q: 'How is the auditor viewing key rotated if an auditor leaves?', a: 'The payroll admin re-encrypts the last 12 months of notes to the new auditor key; old notes stay readable by the old key, which we document.' },
    ], note: 'Happy to jump on a call if useful.' }, to(A.app4)))
    await call(A.app4, 'answerQuestions', [state.apps.payroll, a4])
  }],
  ['rotation', async () => {
    // a vote is open when the signatories change: the panel update cancels it
    await ballot(A.ada, 'proposeDecision', [state.apps.anoncreds, 'Answers on revocation were convincing; time to decide.'], { ada: 1, ben: 2 }, false)
    // ben leaves the curator multisig, dee joins: on the bounty's chain the new multisig becomes the curator's
    // proxy and publishes the new roster; the old one copies it onto the panel, handing control over, and is removed
    await govProxy(M2, true)
    await asMulti(M2, [A.ada, A.cleo], await rosterTx(M2, [A.ada.h160, A.cleo.h160, A.dee.h160]), 'publish the new roster')
    await asController(M1, [A.cleo, A.ada], 'setPanel', [Number(await view('panelEpoch')) + 1, [A.ada.h160, A.cleo.h160, A.dee.h160], M2.account])
    await govProxy(M1, false)
    // ben stays involved as a read-only observer, by panel vote
    await ballot(A.cleo, 'proposeRole', [6, A.ben.h160, 'Ben left the curator multisig but offered to keep reading along so his notes stay in context.'], { ada: 1, cleo: 1, dee: 1 })
  }],
  ['notices', async () => {
    await call(A.ada, 'postNotice', ['Transparency report: first review round', [
      'Since opening we received 10 applications. 3 were accepted (zk voting, mixnet, privacy workshops), 1 was rejected, 1 was withdrawn by the applicant, and the rest are in review or waiting on answers.',
      'Paid so far: 2 milestones. Every payout is linked from its milestone, so it can be checked on chain.',
      'Next round: we will review the remaining applications in the coming weeks and post the outcome here.',
    ].join('\n\n'), ''])
    await call(A.cleo, 'postNotice', ['Call for proposals: private messaging and metadata protection', 'We especially welcome proposals for private messaging, metadata-resistant transport and wallet-side privacy. Apply from the Apply page; milestones of 4 to 8 weeks work best.', 'https://kusama.subsquare.io/treasury/multi-asset-bounties/3'])
    await call(A.dee, 'postNotice', ['Office hours on Thursday', 'Office hours move to Thursday 16:00 UTC.', ''])
    await call(A.dee, 'retractNotice', [2n])
  }],
  ['governance-replaces', async () => {
    // governance removes the curators' proxy: their roster stops counting and the panel drops off the dashboard
    await govProxy(M2, false)
    // ... and appoints a new curator multisig, which publishes a roster naming the same panel to keep its history
    await govProxy(M3, true)
    await asMulti(M3, [A.cleo, A.dee], await rosterTx(M3, [A.ada.h160, A.cleo.h160, A.dee.h160]), 'publish its roster')
    // the old multisig won't copy it, so the relay (the bridge stand-in) copies it and hands control to the new one
    await call(admin, 'setPanel', [Number(await view('panelEpoch')) + 1, [A.ada.h160, A.cleo.h160, A.dee.h160], M3.account])
    console.log(`   the relay copied ${M3.name}'s roster and handed control to it`)
  }],
  ['poll', async () => {
    const p = await panelKeys()
    const body = bytesToHex(seal({ type: 'poll', question: 'When should we hold the next review call?', options: ['Monday 15:00 UTC', 'Tuesday 17:00 UTC', 'Thursday 09:00 UTC'] }, p.keys))
    await call(A.dee, 'proposePoll', [body, 3, sealCommonSaltFor(p)])
    const id = Number(await view('ballotCount'))
    const common = pollCommon!
    const votes: [Actor, number][] = [[A.ada, 2], [A.cleo, 2], [A.dee, 3]]
    await all(votes.map(([a, v]) => call(a, 'commitVote', [id, commitment(v, oneTimeSalt(a.kp!, id, a.h160), common, a.h160, id)])))
    await all(votes.map(([a]) => call(a, 'revealSalt', [id, oneTimeSalt(a.kp!, id, a.h160)])))
    await call(A.ada, 'finalize', [id])
    console.log(`   poll #${id}: Tuesday 2, Thursday 1 (closed early: everyone voted and opened)`)
  }],
  ['applicant-message', async () => {
    if (!(await bulletinReady())) throw new Error(`WAITING: Bulletin storage is not authorized for the demo uploader ${A.storage.ss58}. Authorize it, then re-run.`)
    const p = await panelKeys()
    const cid = await upload(seal({ type: 'message', text: 'Quick update while you review: we published a security review of the stealth derivation (example.org/stealth-audit). Happy to answer anything before you decide.' }, { ...p.keys, [A.app8.h160]: pub(A.app8) }))
    await call(A.app8, 'messagePanel', [state.apps.stealth, cid])
  }],
  ['applicant-shares', async () => {
    // two applicants make details public after submitting (lib/disclose.ts): permanent, on chain
    await call(A.app8, 'messagePanel', [state.apps.stealth, encodeDisclosure('name', 'Team Umbra')])
    await call(A.app1, 'messagePanel', [state.apps.workshops, encodeDisclosure('country', 'Portugal')])
    await call(A.app1, 'messagePanel', [state.apps.workshops, encodeDisclosure('name', 'Rita M.')])
  }],
  ['you-join', async () => {
    const seats = await view<any[]>('seatRequests')
    const asked = seats.some((r) => r.who.toLowerCase() === ME)
    const key = await view<string>('encKey', [ME])
    if (!asked || /^0x0+$/.test(key)) throw new Error('WAITING: open the panel in cvisionfund02.dot, publish your encryption key and request a seat (Governance page), then re-run.')
    await rosterAndCopy(M3, [A.dee, A.cleo], [A.ada.h160, A.cleo.h160, A.dee.h160, ME])
  }],
  ['open-ballots', async () => {
    await ballot(A.ada, 'proposeDecision', [state.apps.anoncreds, 'Reopening the decision that the panel change cancelled.'], { ada: 1, dee: 2 }, false)
    await ballot(A.cleo, 'proposeStartReview', [state.apps.analytics, 'Privacy-preserving analytics fits the fund; worth a closer look.'], { ada: 1 }, false)
    await ballot(A.ada, 'proposeMilestoneReview', [state.apps.zkvote, 1, 'Verifier is deployed on devnet; please check the gas report before voting.'], {}, false)
  }],
]

/**
 * `--add-testers`: seat every pending seat request whose encryption key is published, by having the current
 * controller (multisig C) publish the roster and copy it, as in the `you-join` step. Lists only, unless `--submit`.
 */
async function addTesters() {
  const [seats, curators, controller] = await Promise.all([
    view<{ who: `0x${string}`; at: bigint; note: string }[]>('seatRequests'),
    view<`0x${string}`[]>('curators'),
    view<`0x${string}`>('controller'),
  ])
  const have = new Set(curators.map((c) => c.toLowerCase()))
  const pending = seats.filter((r) => !have.has(r.who.toLowerCase()))
  const ready: `0x${string}`[] = []
  for (const r of pending) {
    const key = await view<string>('encKey', [r.who])
    const ok = !/^0x0+$/.test(key)
    console.log(`${ok ? '+' : '·'} ${r.who}  "${r.note}"${ok ? '' : '  (no encryption key yet: skipped)'}`)
    if (ok) ready.push(r.who.toLowerCase() as `0x${string}`)
  }
  if (!ready.length) { console.log('no seat requests to add'); return }
  if (controller.toLowerCase() !== h160OfAccount(M3.ss58).toLowerCase()) console.log(`note: the panel's controller is ${controller}, not ${M3.name}; the copy will fail unless ${M3.name} is still in control`)
  const next = [...curators.map((c) => c.toLowerCase() as `0x${string}`), ...ready]
  console.log(`roster: ${curators.length} → ${next.length} curators`)
  if (!process.argv.includes('--submit')) { console.log('dry run: add --submit to publish the roster and copy it'); return }
  await rosterAndCopy(M3, [A.dee, A.cleo], next)
  console.log(`added ${ready.length} curator${ready.length === 1 ? '' : 's'}`)
}

async function main() {
  if (process.argv.includes('--status')) { for (const [n] of steps) console.log(state.done.includes(n) ? '✓' : '·', n); return }
  if (process.argv.includes('--add-testers')) return addTesters()
  console.log(`panel ${CONTRACT}; controllers ${M1.name} ${M1.ss58} → ${M2.name} ${M2.ss58} → ${M3.name} ${M3.ss58}`)
  for (const [name, fn] of steps) {
    if (state.done.includes(name)) continue
    console.log(`▶ ${name}`)
    try { await fn() } catch (e: any) {
      if (String(e.message).startsWith('WAITING')) { console.log('⏸ ' + e.message); return }
      throw e
    }
    state.done.push(name); save()
    console.log(`✓ ${name}`)
  }
  console.log('all steps done')
}
main().then(() => { ah.destroy(); bulletin.destroy(); process.exit(0) }, (e) => { console.error('✗', e.message ?? e); ah.destroy(); bulletin.destroy(); process.exit(1) })
