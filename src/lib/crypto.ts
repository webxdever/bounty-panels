// Panel encryption + CoReVo-style private voting (after corevo_sc/frontend/src/crypto.ts).
//
// Keys: each person has a 32-byte seed kept in this browser (localStorage) and exportable as a backup.
// The X25519 keypair comes from it and the public half is published on chain (registerEncKey).
// The same seed makes every one-time vote salt deterministic, so the backup alone restores everything:
//   oneTimeSalt = keccak256(seed ‖ ballotId ‖ voter)
//
// Envelopes ("boxes"): a random content key K encrypts the payload (XChaCha20-Poly1305); K is sealed
// (anonymous sealed box) to every recipient's X25519 key. Sealed boxes carry no sender, so a question
// bundle reads as coming from "the panel".
//
// Votes: commit = keccak256(abi.encodePacked(uint8 vote, oneTimeSalt, commonSalt, voter, uint32 ballotId)).
// The commonSalt is sealed to every curator and observer when the ballot opens and never touches the chain,
// so only the panel can match revealed salts to votes and tally.
import { sealedBoxEncrypt, sealedBoxDecrypt, xchachaEncryptPacked, xchachaDecryptPacked, randomBytes, nacl } from '@parity/product-sdk-crypto'
import { bytesToHex, hexToBytes, keccak256, encodePacked, stringToBytes } from 'viem'

// ── seed / keypair ──

const seedKey = (h160: string) => `cvf:seed:${h160.toLowerCase()}`

export interface KeyPair { publicKey: Uint8Array; secretKey: Uint8Array; seed: Uint8Array }

export function loadKeyPair(h160: string): KeyPair | null {
  const hex = localStorage.getItem(seedKey(h160))
  if (!hex || !/^0x[0-9a-f]{64}$/i.test(hex)) return null
  return fromSeed(hexToBytes(hex as `0x${string}`))
}

export function createKeyPair(h160: string): KeyPair {
  const seed = randomBytes(32)
  localStorage.setItem(seedKey(h160), bytesToHex(seed))
  return fromSeed(seed)
}

/** Import a backup (the 0x… seed shown by exportSeed). */
export function importSeed(h160: string, hex: string): KeyPair {
  const clean = hex.trim().startsWith('0x') ? hex.trim() : `0x${hex.trim()}`
  if (!/^0x[0-9a-f]{64}$/i.test(clean)) throw new Error('A key backup is 64 hex characters.')
  localStorage.setItem(seedKey(h160), clean.toLowerCase())
  return fromSeed(hexToBytes(clean as `0x${string}`))
}

export const exportSeed = (h160: string) => localStorage.getItem(seedKey(h160))

function fromSeed(seed: Uint8Array): KeyPair {
  const kp = nacl.box.keyPair.fromSecretKey(seed)
  return { publicKey: kp.publicKey, secretKey: kp.secretKey, seed }
}

export const pubKeyHex = (kp: KeyPair) => bytesToHex(kp.publicKey)

// ── envelopes ──

export interface Envelope { v: 1; to: Record<string, string>; c: string }

/** Encrypt `payload` (JSON-able) to the given address → X25519 key map. */
export function seal(payload: unknown, recipients: Record<string, `0x${string}`>): Uint8Array {
  const k = randomBytes(32)
  const to: Record<string, string> = {}
  for (const [addr, pub] of Object.entries(recipients)) {
    if (!pub || /^0x0+$/.test(pub)) continue
    to[addr.toLowerCase()] = b64(sealedBoxEncrypt(k, hexToBytes(pub)))
  }
  const c = b64(xchachaEncryptPacked(new TextEncoder().encode(JSON.stringify(payload)), k))
  return new TextEncoder().encode(JSON.stringify({ v: 1, to, c } satisfies Envelope))
}

// ── history grants ──
// Someone who joins the panel later gets each old record's content key sealed to them on chain
// (BountyPanel.addGrants). A grant is found by the record's ref.

const grants = new Map<string, Map<string, `0x${string}`>>()
export function setGrants(h160: string, m: Map<string, `0x${string}`>) { grants.set(h160.toLowerCase(), m) }
export const grantOf = (h160: string, ref: string) => grants.get(h160.toLowerCase())?.get(ref.toLowerCase())
/** A record's ref: keccak256 of its envelope ciphertext. */
export const envRef = (env: Envelope) => keccak256(stringToBytes(env.c))
/** A ballot's ref (its commonSalt is what a newcomer needs to read the tally). */
export const ballotRef = (id: number) => keccak256(encodePacked(['string', 'uint32'], ['ballot', id]))

export function envelopeOf(bytes: Uint8Array): Envelope | null {
  try { return JSON.parse(new TextDecoder().decode(bytes)) as Envelope } catch { return null }
}
/** The content key of an envelope I can open (to re-share it), or null. */
export function contentKeyOf(bytes: Uint8Array, h160: string, kp: KeyPair): Uint8Array | null {
  const env = envelopeOf(bytes)
  if (!env) return null
  const sealed = env.to[h160.toLowerCase()] ?? (grantOf(h160, envRef(env)) ? b64(hexToBytes(grantOf(h160, envRef(env))!)) : undefined)
  if (!sealed) return null
  try { return sealedBoxDecrypt(unb64(sealed), kp.secretKey) } catch { return null }
}
/** Seal a content key (or a ballot's commonSalt) to someone's encryption key. */
export const grantBox = (secret: Uint8Array, pub: `0x${string}`) => bytesToHex(sealedBoxEncrypt(secret, hexToBytes(pub)))

/** Decrypt an envelope addressed to `h160` (directly, or through a history grant). Null when it isn't. */
export function open<T = unknown>(bytes: Uint8Array, h160: string, kp: KeyPair): T | null {
  try {
    const env = JSON.parse(new TextDecoder().decode(bytes)) as Envelope
    const g = env.to[h160.toLowerCase()] ? undefined : grantOf(h160, envRef(env))
    const sealed = env.to[h160.toLowerCase()] ?? (g ? b64(hexToBytes(g)) : undefined)
    if (!sealed) return null
    const k = sealedBoxDecrypt(unb64(sealed), kp.secretKey)
    return JSON.parse(new TextDecoder().decode(xchachaDecryptPacked(unb64(env.c), k))) as T
  } catch {
    return null
  }
}

export const recipientCount = (bytes: Uint8Array) => {
  try { return Object.keys((JSON.parse(new TextDecoder().decode(bytes)) as Envelope).to).length } catch { return 0 }
}

// ── private voting ──

export const VOTE = { Yes: 1, No: 2, Abstain: 3 } as const
export type VoteName = keyof typeof VOTE
export const VOTE_NAMES: Record<number, VoteName> = { 1: 'Yes', 2: 'No', 3: 'Abstain' }

export const newCommonSalt = () => randomBytes(32)

/** The commonSalt sealed to each panel member, in the order the contract expects. */
export function sealCommonSalt(commonSalt: Uint8Array, keys: `0x${string}`[]): `0x${string}`[] {
  return keys.map((k) => bytesToHex(sealedBoxEncrypt(commonSalt, hexToBytes(k))))
}

export function openCommonSalt(box: `0x${string}`, kp: KeyPair): `0x${string}` | null {
  try { return bytesToHex(sealedBoxDecrypt(hexToBytes(box), kp.secretKey)) } catch { return null }
}

export function oneTimeSalt(kp: KeyPair, ballotId: number, voter: string): `0x${string}` {
  return keccak256(encodePacked(['bytes32', 'uint32', 'address'], [bytesToHex(kp.seed), ballotId, voter as `0x${string}`]))
}

export function commitment(vote: number, salt: `0x${string}`, common: `0x${string}`, voter: string, ballotId: number) {
  return keccak256(encodePacked(['uint8', 'bytes32', 'bytes32', 'address', 'uint32'], [vote, salt, common, voter as `0x${string}`, ballotId]))
}

/** Which vote a revealed salt opens (null = no match: wrong salt or tampered commit). */
export function matchVote(commit: `0x${string}`, salt: `0x${string}`, common: `0x${string}`, voter: string, ballotId: number, options = 3) {
  for (let v = 1; v <= options; v++) if (commitment(v, salt, common, voter, ballotId) === commit) return v
  return null
}

/** A poll's count per option (1..options), plus who hasn't voted or opened their vote yet. */
export function tallyOptions(voters: string[], commits: `0x${string}`[], salts: `0x${string}`[], common: `0x${string}`, ballotId: number, options: number) {
  const counts = Array.from({ length: options }, () => 0)
  let unrevealed = 0, notVoted = 0, invalid = 0
  voters.forEach((v, i) => {
    const zero = /^0x0+$/
    if (zero.test(commits[i])) { notVoted++; return }
    if (zero.test(salts[i])) { unrevealed++; return }
    const m = matchVote(commits[i], salts[i], common, v, ballotId, options)
    if (m) counts[m - 1]++
    else invalid++
  })
  return { counts, unrevealed, notVoted, invalid }
}

export interface Tally { yes: number; no: number; abstain: number; unrevealed: number; notVoted: number; invalid: number; passed: boolean; quorumMet: boolean }

/** Tally a ballot locally with the ballot's own passBps / quorumBps snapshot (mirrors the contract's comments). */
export function tally(
  voters: string[], commits: `0x${string}`[], salts: `0x${string}`[], common: `0x${string}`, ballotId: number,
  passBps: number, quorumBps: number,
): Tally & { votes: Record<string, number | null> } {
  const t = { yes: 0, no: 0, abstain: 0, unrevealed: 0, notVoted: 0, invalid: 0 }
  const votes: Record<string, number | null> = {}
  voters.forEach((v, i) => {
    const zero = /^0x0+$/
    if (zero.test(commits[i])) { t.notVoted++; votes[v] = null; return }
    if (zero.test(salts[i])) { t.unrevealed++; votes[v] = null; return }
    const m = matchVote(commits[i], salts[i], common, v, ballotId)
    votes[v] = m
    if (m === 1) t.yes++
    else if (m === 2) t.no++
    else if (m === 3) t.abstain++
    else t.invalid++
  })
  const revealed = t.yes + t.no + t.abstain
  const quorumMet = revealed * 10_000 >= quorumBps * voters.length
  const passed = quorumMet && t.yes > 0 && t.yes * 10_000 >= passBps * (t.yes + t.no)
  return { ...t, passed, quorumMet, votes }
}

// ── base64 ──
function b64(u: Uint8Array) { let s = ''; u.forEach((c) => (s += String.fromCharCode(c))); return btoa(s) }
function unb64(s: string) { return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)) }
