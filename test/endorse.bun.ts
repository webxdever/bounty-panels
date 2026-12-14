// Roster standings (run: bun test test/endorse.bun.ts). Pure logic only; the chain reads run live.
import { test, expect } from 'bun:test'
import { keccak256 } from 'viem'
import { standingOf, speaksFor, writersOf, rosterDiff, h160OfAccount, isListedOnDashboard, type Resolution, type DirEntry } from '../src/lib/endorse'
import { accountBytes, bytesToSs58, toHex } from '../src/lib/multisig'

const CUR = '5Dx9kE1ztQbPJ6AfSfoBGTc2KxkG1py82jdoBUgMUKepycjG'
const M = '5DM98Z5YA1fwVPwduw9xd7NHY7dSHLq35d8PYGuP5ZRSGfAs'
const OTHER = '5EDJJQFk4aoSsugMtyxmsDc7aYJWCR6J3e4eAs5kDZFoaShG'
const P = '0xc5c27474b2aab5866ebd965da66e1bdfbe586228' as const
const Q = '0x1111111111111111111111111111111111111111' as const
const C1 = '0x00000000000000000000000000000000000000c1' as const
const C2 = '0x00000000000000000000000000000000000000c2' as const
const C3 = '0x00000000000000000000000000000000000000c3' as const
const acct = (ss: string) => toHex(accountBytes(ss)) as `0x${string}`
const side = { curator: CUR, proxies: [{ delegate: M, type: 'Governance' }, { delegate: OTHER, type: 'Staking' }] }
const entry = (panel: `0x${string}` | null, o: Partial<DirEntry> = {}): DirEntry => ({
  writer: M, as: "the curator's Governance proxy", panelChain: 'paseo-asset-hub', panel, curators: [C1, C2], updatedAt: 1, blockNumber: 10, version: 1, ...o,
})
const res = (entries: DirEntry[], s = side, directory: `0x${string}` | '' = '0xd1'): Resolution => ({
  side: s, directory, entries, current: entries.find((e) => e.as) ?? null, checkedAt: 0, chain: 'test',
})

test('who may speak for the bounty', () => {
  expect(speaksFor(CUR, side)).toBe('the curator account')
  expect(speaksFor(bytesToSs58(accountBytes(M), 2), side)).toBe("the curator's Governance proxy") // any SS58 prefix
  expect(speaksFor(OTHER, side)).toBeNull() // a Staking proxy can't act on bounties
  expect(writersOf(side)).toEqual([CUR, M])
})

test("pallet-revive's H160 of an account", () => {
  expect(h160OfAccount(M)).toBe(`0x${keccak256(accountBytes(M)).slice(26)}`)
  const ethDerived = new Uint8Array(32).fill(0xee); ethDerived.set(new Uint8Array(20).fill(0xab))
  expect(h160OfAccount(ethDerived)).toBe(`0x${'ab'.repeat(20)}`)
})

test('roster vs copy', () => {
  expect(rosterDiff([C1, C2], [C2, C3])).toEqual({ missing: [C1], extra: [C3] })
  expect(rosterDiff([C1, C2], [C2, C1])).toEqual({ missing: [], extra: [] })
})

test('standings', () => {
  const facts = { controllerAccount: acct(M), curators: [C1, C2] as `0x${string}`[] }
  // named, copy matches, controller speaks for the bounty
  const ok = standingOf(P, facts, res([entry(P)]))
  expect(ok.state).toBe('official')
  expect(isListedOnDashboard(ok)).toBe(true)
  // named, but the copy differs: still listed, flagged
  const sync = standingOf(P, { ...facts, curators: [C1] }, res([entry(P)]))
  expect(sync.state).toBe('out-of-sync')
  expect(isListedOnDashboard(sync)).toBe(true)
  // the controller no longer speaks for the bounty: official, but the next copy needs the relay
  const stale = standingOf(P, { ...facts, controllerAccount: acct(OTHER) }, res([entry(P)]))
  expect(stale.state === 'official' && stale.controllerStale).toBe(true)
  // the curators name another panel
  expect(standingOf(P, facts, res([entry(Q)])).state).toBe('elsewhere')
  // the newest entry withdraws
  expect(standingOf(P, facts, res([entry(null, { blockNumber: 20 }), entry(P)])).state).toBe('withdrawn')
  // governance removed the proxy that wrote it: the entry doesn't count, the panel lapses
  const lapsed = standingOf(P, facts, res([entry(P, { as: null })], { curator: CUR, proxies: [] }))
  expect(lapsed.state).toBe('lapsed')
  expect(isListedOnDashboard(lapsed)).toBe(false)
  // no directory on that chain yet
  expect(standingOf(P, facts, res([], side, '')).state).toBe('never')
  // a newer entry from a writer that no longer counts doesn't override a valid older one
  const r = res([entry(Q, { as: null, blockNumber: 30, writer: OTHER }), entry(P)])
  expect(standingOf(P, facts, r).state).toBe('official')
})
