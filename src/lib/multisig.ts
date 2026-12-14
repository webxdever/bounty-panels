// Substrate multisig accounts: the same signatories + threshold give the same AccountId32 on every
// chain (pallet_multisig::multi_account_id), so a devnet multisig and the Kusama curator multisig with
// the same members are the same account. Pure functions, shared by the app and the scripts.
import { blake2b } from '@noble/hashes/blake2.js'
import { keccak256 } from 'viem'
import { AccountId } from 'polkadot-api'

const enc = new TextEncoder()
export const ss58ToBytes = (a: string) => AccountId().enc(a)
export const bytesToSs58 = (b: Uint8Array, prefix = 42) => AccountId(prefix).dec(b)
export const toHex = (b: Uint8Array) => ('0x' + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')) as `0x${string}`
export const fromHex = (h: string) => Uint8Array.from((h.replace(/^0x/, '').match(/../g) ?? []).map((x) => parseInt(x, 16)))

/** Any account string (SS58 of any network, or 0x 32-byte hex) → 32 bytes. */
export function accountBytes(a: string): Uint8Array {
  const s = a.trim()
  if (/^0x[0-9a-fA-F]{64}$/.test(s)) return fromHex(s)
  return ss58ToBytes(s)
}

function compact(n: number): Uint8Array {
  if (n < 1 << 6) return Uint8Array.of(n << 2)
  if (n < 1 << 14) return Uint8Array.of(((n << 2) | 1) & 0xff, n >> 6)
  throw new Error('too many signatories')
}

const cmp = (a: Uint8Array, b: Uint8Array) => { for (let i = 0; i < 32; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0 }

/** pallet_multisig::multi_account_id(sorted signatories, threshold). */
export function multisigAccount(signatories: string[], threshold: number): Uint8Array {
  const who = signatories.map(accountBytes).sort(cmp)
  const parts = [enc.encode('modlpy/utilisuba'), compact(who.length), ...who, Uint8Array.of(threshold & 0xff, threshold >> 8)]
  const buf = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) { buf.set(p, o); o += p.length }
  return blake2b(buf, { dkLen: 32 })
}

/** pallet-revive's H160 for an AccountId32 (not an eth-derived one): keccak256(id)[12:]. */
export const reviveH160 = (id: Uint8Array) => ('0x' + keccak256(id).slice(26)) as `0x${string}`

export const sortedOthers = (signatories: string[], me: string) =>
  signatories.map(accountBytes).sort(cmp).filter((b) => cmp(b, accountBytes(me)) !== 0)
