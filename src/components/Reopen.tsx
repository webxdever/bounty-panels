// Votes a panel change cancelled: list the ones that still make sense and reopen each with one click, keeping the
// original reason. Votes cancelled because the applicant withdrew, or already reopened, are left out.
import { useQuery } from '@tanstack/react-query'
import { Link } from './links'
import { usePropose } from '../lib/propose'
import { read } from '../lib/chain'
import { KIND_INDEX, type AppSummary, type Ballot, type Milestone } from '../lib/bounty'
import { ballotText } from './ballotText'
import { Button, Card, ErrorText } from './ui'
import { CONTRACT } from '../config'

const sameSubject = (a: Ballot, b: Ballot) =>
  a.kind === b.kind && a.appId === b.appId && a.milestone === b.milestone && a.target === b.target &&
  (a.kind !== 'SetParams' || JSON.stringify(a.newParams) === JSON.stringify(b.newParams))

/** Cancelled ballots that were not reopened since and could still be opened today. */
export function reopenable(ballots: Ballot[], apps: AppSummary[], ms: Record<number, Milestone[]>, observers: string[]): Ballot[] {
  return ballots.filter((b) => {
    if (!b.cancelled || b.kind === 'SendQuestions' || b.kind === 'AddCurator' || b.kind === 'RemoveCurator') return false
    if (ballots.some((c) => c.id > b.id && sameSubject(b, c))) return false
    const a = apps.find((x) => x.id === b.appId)
    switch (b.kind) {
      case 'StartReview': return !!a && a.stage === 'Applied' && !a.openBallot
      case 'Decision': return !!a && (a.stage === 'Applied' || a.stage === 'UnderReview') && !a.openBallot
      case 'MilestoneReview': return !!a && a.stage === 'Accepted' && !a.openBallot && ms[b.appId]?.[b.milestone]?.status === 'Submitted'
      case 'AddObserver': return !observers.includes(b.target)
      case 'RemoveObserver': return observers.includes(b.target)
      default: return true // SetParams, Poll
    }
  })
}

export function ReopenList({ items, apps, canAct }: { items: Ballot[]; apps: AppSummary[]; canAct: boolean }) {
  if (!items.length) return null
  return (
    <Card className="border-[var(--warning)]">
      <h2 className="font-semibold">Votes cancelled by a panel change ({items.length})</h2>
      <p className="mt-1 text-sm muted">
        When the curator multisig changes the panel, open votes stop, because their list of voters is out of date.
        Everything decided before stays in place. Reopen a vote to let the current panel decide it.
      </p>
      <ul className="mt-3 space-y-2">{items.map((b) => <ReopenItem key={b.id} b={b} apps={apps} canAct={canAct} />)}</ul>
    </Card>
  )
}

function ReopenItem({ b, apps, canAct }: { b: Ballot; apps: AppSummary[]; canAct: boolean }) {
  const propose = usePropose()
  const t = ballotText(b, apps)
  const poll = useQuery({
    queryKey: ['pollBodyRaw', b.id], enabled: b.kind === 'Poll' && !!CONTRACT,
    queryFn: () => read<`0x${string}`>('pollBody', [b.id]),
  })
  const reopen = () => {
    const r = b.reason
    switch (b.kind) {
      case 'StartReview': return propose.mutate({ fn: 'proposeStartReview', args: [b.appId, r] })
      case 'Decision': return propose.mutate({ fn: 'proposeDecision', args: [b.appId, r] })
      case 'MilestoneReview': return propose.mutate({ fn: 'proposeMilestoneReview', args: [b.appId, b.milestone, r] })
      case 'AddObserver': case 'RemoveObserver': return propose.mutate({ fn: 'proposeRole', args: [KIND_INDEX[b.kind], b.target, r] })
      case 'SetParams': return propose.mutate({ fn: 'proposeParams', args: [b.newParams, r] })
      case 'Poll': return poll.data && propose.mutate({ fn: 'proposePoll', args: [poll.data, b.milestone] })
    }
  }
  return (
    <li className="rounded-lg border border-[var(--line)] p-3">
      <div className="text-xs muted">Ballot #{b.id}, cancelled</div>
      <div className="font-medium">{b.appId ? <Link className="hover:underline" to={`/curator/app/${b.appId}`}>{t.question}</Link> : t.question}</div>
      {b.reason && <p className="mt-1 text-sm"><span className="muted">Reason given: </span>{b.reason}</p>}
      {canAct && (
        <div className="mt-2 flex items-center gap-2">
          <Button busy={propose.isPending} disabled={b.kind === 'Poll' && !poll.data} onClick={reopen}>Reopen this vote</Button>
          <span className="text-xs muted">Same question and reason, voted by the current panel.</span>
        </div>
      )}
      <ErrorText error={propose.error} />
    </li>
  )
}
