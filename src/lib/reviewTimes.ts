// How long the panel takes, measured from each application's on-chain history. No targets or deadlines:
// just the numbers, in public, so anyone can see whether reviews are moving.
import { useQuery } from '@tanstack/react-query'
import { fetchHistory, type AppSummary, type HistoryEntry } from './bounty'
import { CONTRACT } from '../config'

export type Waiting = 'panel' | 'applicant' | 'payment' | null

/** Who the next step is up to after an action. */
const NEXT: Record<HistoryEntry['action'], Waiting> = {
  Submitted: 'panel', ReviewStarted: 'panel', QuestionsSent: 'applicant', Answered: 'panel', VotingOpened: 'panel',
  Accepted: 'applicant', Rejected: null, Withdrawn: null, MilestoneSubmitted: 'panel', MilestoneApproved: 'payment',
  MilestoneChangesRequested: 'applicant', MilestonePaid: 'applicant', Completed: null, VoteCancelled: 'panel',
}

export interface Metric { key: string; label: string; help: string; samples: number[] }

export interface ReviewTimes {
  metrics: Metric[]
  /** Applications whose next step is up to the panel (or to payment), longest wait first. */
  waiting: { id: number; title: string; on: Exclude<Waiting, null | 'applicant'>; since: number; what: string }[]
}

const WHAT: Partial<Record<HistoryEntry['action'], string>> = {
  Submitted: 'new application', ReviewStarted: 'under review', Answered: 'applicant answered', VotingOpened: 'being voted on',
  MilestoneSubmitted: 'milestone to review', MilestoneApproved: 'approved milestone to pay', VoteCancelled: 'vote cancelled, to reopen',
}

export function computeReviewTimes(apps: AppSummary[], hist: Record<number, HistoryEntry[]>): ReviewTimes {
  const m = {
    start: [] as number[], respond: [] as number[], decide: [] as number[], milestone: [] as number[], pay: [] as number[],
  }
  const waiting: ReviewTimes['waiting'] = []
  for (const a of apps) {
    const h = [...(hist[a.id] ?? [])].sort((x, y) => x.at - y.at)
    const first = (act: HistoryEntry['action'], from = 0) => h.find((e) => e.action === act && e.at >= from)
    const sub = first('Submitted')
    const rev = first('ReviewStarted')
    if (sub && rev) m.start.push(rev.at - sub.at)
    const decided = h.find((e) => e.action === 'Accepted' || e.action === 'Rejected')
    if (rev && decided) m.decide.push(decided.at - rev.at)
    for (const ans of h.filter((e) => e.action === 'Answered')) {
      const next = h.find((e) => e.at >= ans.at && e !== ans && ['QuestionsSent', 'VotingOpened', 'Accepted', 'Rejected'].includes(e.action))
      if (next) m.respond.push(next.at - ans.at)
    }
    for (const s of h.filter((e) => e.action === 'MilestoneSubmitted')) {
      const r = h.find((e) => e.at >= s.at && e.milestone === s.milestone && (e.action === 'MilestoneApproved' || e.action === 'MilestoneChangesRequested'))
      if (r) m.milestone.push(r.at - s.at)
    }
    for (const ap of h.filter((e) => e.action === 'MilestoneApproved')) {
      const p = h.find((e) => e.at >= ap.at && e.milestone === ap.milestone && e.action === 'MilestonePaid')
      if (p) m.pay.push(p.at - ap.at)
    }
    const last = h[h.length - 1]
    const on = last ? NEXT[last.action] : null
    if (last && (on === 'panel' || on === 'payment')) waiting.push({ id: a.id, title: a.title, on, since: last.at, what: WHAT[last.action] ?? '' })
  }
  waiting.sort((x, y) => x.since - y.since)
  return {
    metrics: [
      { key: 'start', label: 'Starting a review', help: 'from applying to the review starting', samples: m.start },
      { key: 'respond', label: 'Answering applicants', help: 'from an applicant answering questions to the panel’s next step', samples: m.respond },
      { key: 'decide', label: 'Deciding', help: 'from the review starting to accepted or rejected', samples: m.decide },
      { key: 'milestone', label: 'Reviewing milestones', help: 'from a milestone being reported done to approved or sent back', samples: m.milestone },
      { key: 'pay', label: 'Paying milestones', help: 'from approval to the payment being linked', samples: m.pay },
    ],
    waiting,
  }
}

export const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const i = Math.floor(s.length / 2)
  return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2
}

export function useReviewTimes(apps: AppSummary[] | undefined) {
  return useQuery({
    queryKey: ['reviewTimes', (apps ?? []).map((a) => `${a.id}:${a.updatedAt}`).join(',')],
    queryFn: async () => {
      const hist = Object.fromEntries(await Promise.all(apps!.map(async (a) => [a.id, await fetchHistory(a.id)] as const)))
      return computeReviewTimes(apps!, hist)
    },
    enabled: !!CONTRACT && !!apps?.length,
    staleTime: 60_000,
  })
}

