// Panel helpers: whose keys to encrypt to, and the ballot plumbing every "propose" button shares.
import { useQuery } from '@tanstack/react-query'
import { bytesToHex, hexToBytes } from 'viem'
import { fetchCurators, fetchObservers, fetchEncKey, fetchBallotVotes, type BallotVotes } from './bounty'
import { newCommonSalt, sealCommonSalt, openCommonSalt, oneTimeSalt, commitment, matchVote, seal, open, grantOf, ballotRef, type KeyPair } from './crypto'
import { uploadBytes, fetchBytes } from './storage'
import { CONTRACT } from '../config'

const ZERO = /^0x0*$/

export interface PanelKeys {
  curators: `0x${string}`[]
  observers: `0x${string}`[]
  keys: Record<string, `0x${string}`>
  missing: `0x${string}`[]
}

export async function fetchPanelKeys(): Promise<PanelKeys> {
  const [curators, observers] = await Promise.all([fetchCurators(), fetchObservers()])
  const all = [...curators, ...observers]
  const ks = await Promise.all(all.map((a) => fetchEncKey(a)))
  const keys: Record<string, `0x${string}`> = {}
  const missing: `0x${string}`[] = []
  all.forEach((a, i) => (ZERO.test(ks[i]) ? missing.push(a) : (keys[a] = ks[i])))
  return { curators, observers, keys, missing }
}

export const usePanelKeys = () =>
  useQuery({ queryKey: ['panelKeys'], queryFn: fetchPanelKeys, enabled: !!CONTRACT, refetchInterval: 30_000 })

/** saltBoxes argument for every propose* call: a fresh commonSalt sealed to curators then observers. */
export async function freshSaltBoxes(): Promise<`0x${string}`[]> {
  const p = await fetchPanelKeys()
  if (p.missing.length) throw new Error(`${p.missing.length} panel member(s) have not set up their encryption key yet; ballots need everyone's key.`)
  return sealCommonSalt(newCommonSalt(), [...p.curators, ...p.observers].map((a) => p.keys[a]))
}

/** The commonSalt of a ballot, opened with my key (or a history grant); null if I can't read it. */
export function myCommonSalt(v: BallotVotes, me: string, kp: KeyPair, ballotId?: number): `0x${string}` | null {
  const order = [...v.voters, ...v.readers]
  const i = order.indexOf(me.toLowerCase() as `0x${string}`)
  if (i >= 0) return openCommonSalt(v.saltBoxes[i], kp)
  const g = ballotId != null ? grantOf(me, ballotRef(ballotId)) : undefined
  return g ? openCommonSalt(g, kp) : null
}

/** The vote I committed (read back from my commit with my own salt), or null. */
export function myCommittedVote(v: BallotVotes, ballotId: number, me: string, kp: KeyPair, common: `0x${string}`, options = 3) {
  const i = v.voters.indexOf(me.toLowerCase() as `0x${string}`)
  if (i < 0 || ZERO.test(v.commits[i])) return null
  return matchVote(v.commits[i], oneTimeSalt(kp, ballotId, me), common, me, ballotId, options)
}

export function commitFor(vote: number, ballotId: number, me: string, kp: KeyPair, common: `0x${string}`) {
  return commitment(vote, oneTimeSalt(kp, ballotId, me), common, me, ballotId)
}

export const useBallotVotesFor = (ballotId: number) =>
  useQuery({ queryKey: ['ballotVotes', ballotId], queryFn: () => fetchBallotVotes(ballotId), enabled: !!CONTRACT && ballotId > 0, refetchInterval: 15_000 })

// ── documents ──

export type PanelNote = { type: 'draft'; text: string }
/** A panel poll's question and options, sealed to the panel. */
export type PollDoc = { type: 'poll'; question: string; options: string[] }
/** An applicant's message to the panel (any stage). */
export type MessageDoc = { type: 'message'; text: string }
/** Private evidence for one milestone submission, from the applicant to the panel. */
export type EvidenceDoc = { type: 'evidence'; milestone: number; round: number; text: string }
export type QuestionsDoc = { type: 'questions'; intro?: string; questions: string[] }
export type AnswersDoc = { type: 'answers'; answers: { q: string; a: string }[]; note?: string }
export type PrivateInfo = { name: string; contact: string; country?: string; team?: string; notes?: string; /** older applications kept it private */ payoutAddress?: string }

/** Seal a note for the panel only (draft questions). */
export function sealForPanel(payload: unknown, p: PanelKeys): `0x${string}` {
  return bytesToHex(seal(payload, p.keys))
}

/** Recipients for applicant-facing documents: the whole panel plus the applicant. */
export function panelPlus(p: PanelKeys, applicant: string, applicantKey: `0x${string}`) {
  return { ...p.keys, [applicant.toLowerCase()]: applicantKey }
}

export async function uploadSealed(payload: unknown, recipients: Record<string, `0x${string}`>): Promise<string> {
  return uploadBytes(seal(payload, recipients))
}

export async function fetchSealed<T>(cid: string, me: string, kp: KeyPair): Promise<T | null> {
  return open<T>(await fetchBytes(cid), me, kp)
}

export const openHex = <T,>(hex: `0x${string}`, me: string, kp: KeyPair) => (hex && hex !== '0x' ? open<T>(hexToBytes(hex), me, kp) : null)
