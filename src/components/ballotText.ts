// Plain-language text for a ballot: the question being decided, why it matters, and what Yes / No do.
import { fmtDuration, short, type AppSummary, type Ballot, type Params } from '../lib/bounty'

export interface BallotText {
  /** The decision, as a question a newcomer understands. */
  question: string
  /** One or two sentences of context. */
  explain: string
  yes: string
  no: string
  /** What happened, once the ballot is done. */
  passed: string
  failed: string
}

/** Who an address is, as far as the panel knows (role and/or seat-request note). */
export function whoLabel(a: string, ctx: { curators?: string[]; observers?: string[]; seats?: { who: string; note: string }[] }) {
  const x = a.toLowerCase()
  const note = ctx.seats?.find((s) => s.who.toLowerCase() === x)?.note
  const role = ctx.curators?.includes(x) ? 'a curator' : ctx.observers?.includes(x) ? 'an observer' : null
  return { addr: short(a), note, role }
}

const rules = (p: Params) =>
  `${(p.passBps / 100).toFixed(2)}% Yes to pass, ${(p.quorumBps / 100).toFixed(0)}% of curators must take part, ${fmtDuration(p.commitWindow)} to vote, ${fmtDuration(p.revealWindow)} to open votes`

export function ballotText(b: Ballot, apps?: AppSummary[], current?: Params): BallotText {
  const a = apps?.find((x) => x.id === b.appId)
  const app = `application #${b.appId}${a ? ` “${a.title}”` : ''}`
  const who = short(b.target)
  switch (b.kind) {
    case 'StartReview':
      return { question: `Start reviewing ${app}?`,
        explain: 'New applications wait until the panel agrees to take them up. Review means curators read it closely, can send questions, and later vote to accept or reject.',
        yes: 'it moves to Under review', no: 'it stays waiting', passed: 'The panel started reviewing it.', failed: 'The panel did not take it up (yet).' }
    case 'SendQuestions':
      return { question: `Send the panel's questions to the applicant of ${app}?`,
        explain: 'Curators collect questions privately; this vote sends the bundle to the applicant, who answers in the app. Questions are sent in the panel’s name, without saying which curator asked.',
        yes: 'the applicant gets the questions', no: 'nothing is sent', passed: 'The questions were sent to the applicant.', failed: 'The questions were not sent.' }
    case 'Decision':
      return { question: `Fund ${app}?`,
        explain: 'The final decision on the proposal. If accepted, its milestones are tracked here and each is paid from the bounty once the panel approves it.',
        yes: 'accepted for funding', no: 'rejected', passed: 'Accepted for funding.', failed: 'Rejected.' }
    case 'MilestoneReview':
      return { question: `Approve milestone ${b.milestone + 1} of ${app} as delivered?`,
        explain: 'The applicant says this milestone is done. Approving it clears it for payout from the bounty.',
        yes: 'approved and ready to be paid', no: 'the applicant is asked for changes', passed: 'Milestone approved for payout.', failed: 'Changes were requested from the applicant.' }
    case 'AddObserver':
      return { question: `Give ${who} read-only access to this panel?`,
        explain: 'Observers see everything curators see (applicant details, questions and answers, vote tallies) but cannot propose or vote.',
        yes: `${who} becomes an observer`, no: 'no access is given', passed: `${who} became an observer.`, failed: `${who} was not given access.` }
    case 'RemoveObserver':
      return { question: `Remove ${who}'s read-only access?`,
        explain: 'They stop seeing new private material. What they could already read stays readable to them.',
        yes: 'access removed', no: 'they keep access', passed: `${who} is no longer an observer.`, failed: `${who} kept read access.` }
    case 'SetParams':
      return { question: 'Change how the panel votes?',
        explain: `New rules: ${rules(b.newParams)}.${current ? ` Now: ${rules(current)}.` : ''} They apply to ballots opened after the change.`,
        yes: 'the new rules apply', no: 'the rules stay as they are', passed: 'The new voting rules apply.', failed: 'The voting rules stayed the same.' }
    case 'Poll':
      return { question: 'Panel poll', explain: `An internal question with ${b.milestone} options, only for the panel. It changes nothing on chain; the result is visible to the panel only.`,
        yes: '', no: '', passed: 'Poll closed.', failed: 'Poll closed.' }
    case 'AddCurator':
      return { question: `Make ${who} a curator?`, explain: 'Curators review applications and vote.', yes: 'added', no: 'not added', passed: `${who} became a curator.`, failed: `${who} was not added.` }
    case 'RemoveCurator':
      return { question: `Remove ${who} as a curator?`, explain: 'Curators review applications and vote.', yes: 'removed', no: 'stays', passed: `${who} is no longer a curator.`, failed: `${who} stayed a curator.` }
  }
}

/** The four steps of a sealed ballot, in plain words. */
export const PHASE_LABEL = { Commit: 'Voting (sealed)', Reveal: 'Opening votes', Attest: 'Confirming result', Done: 'Closed' } as const
