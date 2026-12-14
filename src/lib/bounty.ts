// Typed views over CvfBounty + react-query hooks.
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query'
import { read, write } from './chain'
import { CONTRACT } from '../config'

export const STAGES = ['None', 'Applied', 'UnderReview', 'Clarification', 'Voting', 'Accepted', 'Rejected', 'Withdrawn', 'Completed'] as const
export type StageName = (typeof STAGES)[number]
export const STAGE_LABEL: Record<StageName, string> = {
  None: '—',
  Applied: 'Applied',
  UnderReview: 'Under review',
  Clarification: 'Questions sent to applicant',
  Voting: 'Curators voting',
  Accepted: 'Accepted',
  Rejected: 'Rejected',
  Withdrawn: 'Withdrawn by applicant',
  Completed: 'Completed',
}
/** The main path, shown as a stepper (Clarification loops back to UnderReview). */
export const PIPELINE: StageName[] = ['Applied', 'UnderReview', 'Voting', 'Accepted', 'Completed']

export const MSTATUS = ['Pending', 'Submitted', 'Approved', 'ChangesRequested', 'Paid'] as const
export type MStatusName = (typeof MSTATUS)[number]
export const MSTATUS_LABEL: Record<MStatusName, string> = {
  Pending: 'Not started', Submitted: 'Submitted for review', Approved: 'Approved, awaiting payout',
  ChangesRequested: 'Changes requested', Paid: 'Paid',
}

export const KINDS = [
  'StartReview', 'SendQuestions', 'Decision', 'MilestoneReview',
  'AddCurator', 'RemoveCurator', 'AddObserver', 'RemoveObserver', 'SetParams', 'Poll',
] as const
export type KindName = (typeof KINDS)[number]
export const KIND_INDEX = Object.fromEntries(KINDS.map((k, i) => [k, i])) as Record<KindName, number>
export const KIND_LABEL: Record<KindName, string> = {
  StartReview: 'Start review', SendQuestions: 'Send questions to applicant', Decision: 'Accept or reject',
  MilestoneReview: 'Approve milestone', AddCurator: 'Add curator', RemoveCurator: 'Remove curator',
  AddObserver: 'Add read-only observer', RemoveObserver: 'Remove observer', SetParams: 'Change voting rules',
  Poll: 'Panel poll',
}
/** What a Yes / No means for each ballot kind. */
export const KIND_OUTCOME: Record<KindName, [string, string]> = {
  StartReview: ['moves to Under review', 'stays Applied'],
  SendQuestions: ['questions go to the applicant', 'questions are not sent'],
  Decision: ['accepted', 'rejected'],
  MilestoneReview: ['milestone approved', 'changes requested'],
  AddCurator: ['added', 'not added'], RemoveCurator: ['removed', 'stays'],
  AddObserver: ['added', 'not added'], RemoveObserver: ['removed', 'stays'],
  SetParams: ['new rules apply', 'rules unchanged'],
  Poll: ['', ''],
}

export const PHASES = ['Commit', 'Reveal', 'Attest', 'Done'] as const
export type PhaseName = (typeof PHASES)[number]

export const ACTIONS = [
  'Submitted', 'ReviewStarted', 'QuestionsSent', 'Answered', 'VotingOpened', 'Accepted', 'Rejected', 'Withdrawn',
  'MilestoneSubmitted', 'MilestoneApproved', 'MilestoneChangesRequested', 'MilestonePaid', 'Completed', 'VoteCancelled',
] as const
export const ACTION_LABEL: Record<(typeof ACTIONS)[number], string> = {
  Submitted: 'Application submitted', ReviewStarted: 'Curators voted to start review',
  QuestionsSent: 'Curators voted to send questions', Answered: 'Applicant answered; back to curators',
  VotingOpened: 'Final curator vote opened', Accepted: 'Accepted by vote', Rejected: 'Rejected by vote',
  Withdrawn: 'Withdrawn by applicant', MilestoneSubmitted: 'Milestone submitted', MilestoneApproved: 'Milestone approved by vote',
  MilestoneChangesRequested: 'Changes requested on milestone', MilestonePaid: 'Milestone paid', Completed: 'All milestones paid',
  VoteCancelled: 'Open vote cancelled by a panel change',
}

export interface Params { passBps: number; quorumBps: number; commitWindow: number; revealWindow: number }
export interface AppSummary {
  id: number; stage: StageName; createdAt: number; updatedAt: number; amount: bigint; openBallot: number
  decisionBallot: number; milestoneCount: number; milestonesPaid: number; title: string; category: string; summary: string
}
export interface Application extends AppSummary { applicant: `0x${string}`; body: string; privateBox: `0x${string}` }
export interface Milestone {
  due: number; amount: bigint; status: MStatusName; round: number; updatedAt: number
  title: string; deliverable: string; paymentRef: string
}
export interface HistoryEntry { action: (typeof ACTIONS)[number]; milestone: number; at: number }
export interface Message { fromPanel: boolean; at: number; cid: string }
export interface Note { at: number; box: `0x${string}` }
export interface Ballot {
  id: number; kind: KindName; appId: number; milestone: number; target: `0x${string}`; newParams: Params; cid: string; reason: string
  openedAt: number; commitEnd: number; revealEnd: number; attestEnd: number; eligible: number; commits: number
  reveals: number; attestYes: number; attestNo: number; passBps: number; quorumBps: number
  finalized: boolean; passed: boolean; cancelled: boolean
}
export interface BallotVotes {
  voters: `0x${string}`[]; readers: `0x${string}`[]; saltBoxes: `0x${string}`[]
  commits: `0x${string}`[]; salts: `0x${string}`[]; attests: number[]
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const n = (v: any) => Number(v)
const lower = (a: string) => a.toLowerCase() as `0x${string}`
const toParams = (p: any): Params => ({
  passBps: n(p.passBps), quorumBps: n(p.quorumBps), commitWindow: n(p.commitWindow), revealWindow: n(p.revealWindow),
})
const toSummary = (a: any, id: number): AppSummary => ({
  id, stage: STAGES[n(a.stage)], createdAt: n(a.createdAt), updatedAt: n(a.updatedAt), amount: BigInt(a.amount),
  openBallot: n(a.openBallot), decisionBallot: n(a.decisionBallot), milestoneCount: n(a.milestoneCount),
  milestonesPaid: n(a.milestonesPaid), title: a.title, category: a.category, summary: a.summary,
})
const toBallot = (b: any, id: number): Ballot => ({
  id, kind: KINDS[n(b.kind)], appId: n(b.appId), milestone: n(b.milestone), target: lower(b.target),
  newParams: toParams(b.newParams), cid: b.cid, reason: b.reason ?? '', openedAt: n(b.openedAt), commitEnd: n(b.commitEnd),
  revealEnd: n(b.revealEnd), attestEnd: n(b.attestEnd), eligible: n(b.eligible), commits: n(b.commits),
  reveals: n(b.reveals), attestYes: n(b.attestYes), attestNo: n(b.attestNo), passBps: n(b.passBps),
  quorumBps: n(b.quorumBps), finalized: b.finalized, passed: b.passed, cancelled: b.cancelled,
})

/** The ballot phase, computed like the contract's phaseOf() so the UI doesn't need a call per ballot. */
export function phaseOf(b: Ballot, now = Date.now() / 1000): PhaseName {
  if (b.finalized) return 'Done'
  const allCommitted = b.commits === b.eligible
  if (now <= b.commitEnd && !allCommitted) return 'Commit'
  if (now <= b.revealEnd && !(allCommitted && b.reveals === b.commits)) return 'Reveal'
  return 'Attest'
}

// ── reads ──
export const fetchParams = async () => toParams(await read('getParams'))
export const fetchCurators = async () => (await read<string[]>('curators')).map(lower)
export const fetchObservers = async () => (await read<string[]>('observers')).map(lower)

export async function fetchApplications(): Promise<AppSummary[]> {
  const count = n(await read('applicationCount'))
  const out: AppSummary[] = []
  for (let from = 1; from <= count; from += 50) {
    const page = await read<any[]>('listApplications', [from, 50])
    page.forEach((a) => out.push(toSummary(a, n(a.id))))
  }
  return out
}

export async function fetchApplication(id: number): Promise<Application> {
  const a: any = await read('getApplication', [id])
  return { ...toSummary(a, id), applicant: lower(a.applicant), body: a.body, privateBox: a.privateBox }
}

export async function fetchMilestones(id: number): Promise<Milestone[]> {
  return (await read<any[]>('getMilestones', [id])).map((m) => ({
    due: n(m.due), amount: BigInt(m.amount), status: MSTATUS[n(m.status)], round: n(m.round), updatedAt: n(m.updatedAt),
    title: m.title, deliverable: m.deliverable, paymentRef: m.paymentRef,
  }))
}

export const fetchHistory = async (id: number): Promise<HistoryEntry[]> =>
  (await read<any[]>('getHistory', [id])).map((h) => ({ action: ACTIONS[n(h.action)], milestone: n(h.milestone), at: n(h.at) }))
export const fetchMessages = async (id: number): Promise<Message[]> =>
  (await read<any[]>('getMessages', [id])).map((m) => ({ fromPanel: m.fromPanel, at: n(m.at), cid: m.cid }))
export const fetchNotes = async (id: number): Promise<Note[]> =>
  (await read<any[]>('getNotes', [id])).map((m) => ({ at: n(m.at), box: m.box }))

export async function fetchBallots(): Promise<Ballot[]> {
  const count = n(await read('ballotCount'))
  const out: Ballot[] = []
  for (let from = 1; from <= count; from += 50) {
    const page = await read<any[]>('listBallots', [from, 50])
    page.forEach((b, i) => out.push(toBallot(b, from + i)))
  }
  return out
}

export async function fetchBallotVotes(id: number): Promise<BallotVotes> {
  const [voters, readers, saltBoxes, commits, salts, attests] = await read<any[]>('ballotVotes', [id])
  return {
    voters: voters.map(lower), readers: readers.map(lower), saltBoxes, commits, salts, attests: attests.map(n),
  }
}

export const fetchEncKey = (who: string) => read<`0x${string}`>('encKey', [who])

// ── hooks ──
// CONTRACT is the active panel (set at render time), so read it when each hook runs, not at module load.
const live = { get enabled() { return !!CONTRACT }, refetchInterval: 15_000 }
export const useParams = () => useQuery({ queryKey: ['params'], queryFn: fetchParams, ...live })
export const useCurators = () => useQuery({ queryKey: ['curators'], queryFn: fetchCurators, ...live })
export const useObservers = () => useQuery({ queryKey: ['observers'], queryFn: fetchObservers, ...live })
export const useApplications = () => useQuery({ queryKey: ['apps'], queryFn: fetchApplications, ...live })
export const useApplication = (id: number) => useQuery({ queryKey: ['app', id], queryFn: () => fetchApplication(id), ...live })
export const useMilestones = (id: number) => useQuery({ queryKey: ['milestones', id], queryFn: () => fetchMilestones(id), ...live })
export const useHistory = (id: number) => useQuery({ queryKey: ['history', id], queryFn: () => fetchHistory(id), ...live })
export const useMessages = (id: number) => useQuery({ queryKey: ['messages', id], queryFn: () => fetchMessages(id), ...live })
export const useNotes = (id: number, on = true) => useQuery({ queryKey: ['notes', id], queryFn: () => fetchNotes(id), ...live, enabled: !!CONTRACT && on })
export const useBallots = () => useQuery({ queryKey: ['ballots'], queryFn: fetchBallots, ...live })
export const useBallotVotes = (id: number, on = true) =>
  useQuery({ queryKey: ['ballotVotes', id], queryFn: () => fetchBallotVotes(id), ...live, enabled: !!CONTRACT && on && id > 0 })
export const useEncKey = (who?: string) =>
  useQuery({ queryKey: ['encKey', who], queryFn: () => fetchEncKey(who!), enabled: !!CONTRACT && !!who })
export const useMissingKeys = () =>
  useQuery({ queryKey: ['missingKeys'], queryFn: async () => (await read<string[]>('missingKeys')).map(lower), ...live })
export const useMyApplications = (who?: string) =>
  useQuery({ queryKey: ['mine', who], queryFn: async () => (await read<any[]>('applicationsOf', [who])).map(n), enabled: !!CONTRACT && !!who })

/** Milestones of every accepted application, for the timeline and alerts. */
export function useAllMilestones(apps: AppSummary[] | undefined) {
  const ids = (apps ?? []).filter((a) => a.stage === 'Accepted' || a.stage === 'Completed').map((a) => a.id)
  return useQuery({
    queryKey: ['allMilestones', ids.join(',')],
    queryFn: async () => Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await fetchMilestones(id)] as const))) as Record<number, Milestone[]>,
    enabled: !!CONTRACT && !!apps,
    refetchInterval: 30_000,
  })
}

export interface Role { curator: boolean; observer: boolean; panel: boolean }
export function useRole(h160?: string): Role {
  const c = useCurators().data ?? []
  const o = useObservers().data ?? []
  const me = h160?.toLowerCase() as `0x${string}` | undefined
  const curator = !!me && c.includes(me)
  const observer = !!me && o.includes(me)
  return { curator, observer, panel: curator || observer }
}

/** A contract write; refreshes every read afterwards. */
export function useWrite() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ fn, args }: { fn: Parameters<typeof write>[0]; args?: readonly unknown[] }) => write(fn, args ?? []),
    onSuccess: () => qc.invalidateQueries(),
  })
}

export const fmtUsd = (v: bigint | number) => '$' + Number(v).toLocaleString('en-US')
export const fmtDate = (s: number) => (s ? new Date(s * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—')
export const fmtDateTime = (s: number) => (s ? new Date(s * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')
export const short = (a?: string) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '')
export function fmtDuration(secs: number) {
  if (secs <= 0) return 'now'
  const d = Math.floor(secs / 86400), h = Math.floor((secs % 86400) / 3600), m = Math.floor((secs % 3600) / 60)
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`
}

// ── controller, seats, grants ──

/** The panel's public notice board: transparency reports, calls for proposals, scope changes. */
export interface Notice { id: number; author: `0x${string}`; at: number; retracted: boolean; title: string; body: string; cid: string }
export async function fetchNotices(): Promise<Notice[]> {
  const count = Number(await read<bigint>('noticeCount'))
  const ns = await Promise.all(Array.from({ length: count }, (_, i) => read<any>('getNotice', [BigInt(i)]).then((x) => ({
    id: i, author: lower(x.author), at: n(x.at), retracted: x.retracted, title: x.title, body: x.body, cid: x.cid,
  }))))
  return ns.reverse()
}
export const useNotices = () => useQuery({ queryKey: ['notices'], queryFn: fetchNotices, ...live })

export interface ControllerState { account: `0x${string}`; h160: `0x${string}`; epoch: number; relayAccount: `0x${string}` | null }
export const useController = () =>
  useQuery({
    queryKey: ['controller'],
    queryFn: async (): Promise<ControllerState> => {
      const [account, h160, epoch, relay] = await Promise.all([
        read<`0x${string}`>('controllerAccount'), read<string>('controller'), read<number>('panelEpoch'), read<`0x${string}`>('relayAccount'),
      ])
      return { account, h160: lower(h160), epoch: Number(epoch), relayAccount: /^0x0*$/.test(relay) ? null : relay }
    },
    ...live,
  })

export interface SeatRequest { who: `0x${string}`; at: number; note: string }
export const useSeatRequests = () =>
  useQuery({
    queryKey: ['seatRequests'],
    queryFn: async (): Promise<SeatRequest[]> =>
      (await read<{ who: string; at: bigint; note: string }[]>('seatRequests')).map((r) => ({ who: lower(r.who), at: Number(r.at), note: r.note })),
    ...live,
  })

export const useOpenBallotIds = () => useQuery({ queryKey: ['openBallots'], queryFn: async () => (await read<number[]>('openBallots')).map(Number), ...live })

export async function fetchGrants(who: string): Promise<Map<string, `0x${string}`>> {
  const [refs, boxes] = await read<[`0x${string}`[], `0x${string}`[]]>('grantsOf', [who])
  return new Map(refs.map((r, i) => [r.toLowerCase(), boxes[i]]))
}
