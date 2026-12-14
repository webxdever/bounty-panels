import { Link } from '../components/links'
import { useAccount } from '../lib/signer'
import { useApplications, useMyApplications, fmtUsd, STAGE_LABEL } from '../lib/bounty'
import { Card, Empty, Stepper } from '../components/ui'

export default function Mine() {
  const acct = useAccount()
  const ids = useMyApplications(acct?.h160).data ?? []
  const apps = (useApplications().data ?? []).filter((a) => ids.includes(a.id))
  if (!acct) return <Empty>Sign in to see your applications.</Empty>
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">My applications</h1>
      {!apps.length && <Empty>You haven't applied yet. <Link to="/apply" className="text-[var(--accent)]">Apply →</Link></Empty>}
      {apps.map((a) => {
        const action = a.stage === 'Clarification' ? 'The curators sent you questions: answer them'
          : a.stage === 'Accepted' ? 'Submit milestones when they are done' : null
        return (
          <Link key={a.id} to={`/app/${a.id}`} className="block">
            <Card className={action ? 'border-[var(--warning)]' : ''}>
              <div className="flex justify-between"><span className="font-medium">#{a.id} {a.title}</span><span className="tabular-nums">{fmtUsd(a.amount)}</span></div>
              <div className="mt-3"><Stepper stage={a.stage} /></div>
              <div className="mt-2 text-sm">{action ? <span className="text-[var(--warning)]">◷ {action}</span> : <span className="muted">{STAGE_LABEL[a.stage]}</span>}</div>
            </Card>
          </Link>
        )
      })}
    </div>
  )
}
