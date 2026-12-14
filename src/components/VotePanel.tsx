// One ballot, start to finish: commit (hidden), reveal (salt only), attest (panel-tallied outcome), done.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { read } from '../lib/chain'
import { Link } from './links'
import { useAccount } from '../lib/signer'
import {
  KIND_LABEL, PHASES, phaseOf, useParams, useCurators, useObservers, useSeatRequests, fmtDuration, fmtDateTime, short, useWrite, useRole,
  type Ballot, type AppSummary,
} from '../lib/bounty'
import { useBallotVotesFor, myCommonSalt, myCommittedVote, commitFor, openHex, type PollDoc } from '../lib/panel'
import { oneTimeSalt, tally, tallyOptions, VOTE, VOTE_NAMES } from '../lib/crypto'
import { useMyKey } from './KeySetup'
import { Button, ErrorText, useNow } from './ui'
import { ballotText, whoLabel, PHASE_LABEL } from './ballotText'

export function ballotSubject(b: Ballot, apps?: AppSummary[]) {
  if (b.appId) {
    const a = apps?.find((x) => x.id === b.appId)
    const base = `#${b.appId}${a ? ` ${a.title}` : ''}`
    return b.kind === 'MilestoneReview' ? `${base}, milestone ${b.milestone + 1}` : base
  }
  if (b.kind === 'SetParams') {
    const p = b.newParams
    return `pass ${(p.passBps / 100).toFixed(2)}%, quorum ${(p.quorumBps / 100).toFixed(0)}%, commit ${fmtDuration(p.commitWindow)}, reveal ${fmtDuration(p.revealWindow)}`
  }
  return short(b.target)
}

export function VotePanel({ ballot: b, apps, compact }: { ballot: Ballot; apps?: AppSummary[]; compact?: boolean }) {
  const acct = useAccount()
  const role = useRole(acct?.h160)
  const { kp, ready } = useMyKey()
  const votes = useBallotVotesFor(b.id)
  const w = useWrite()
  const now = useNow()
  const [err, setErr] = useState<unknown>(null)
  const phase = phaseOf(b, now)
  const me = acct?.h160
  const v = votes.data
  const isVoter = !!me && !!v?.voters.includes(me)
  const common = v && me && kp ? myCommonSalt(v, me, kp, b.id) : null
  const myIdx = v && me ? v.voters.indexOf(me) : -1
  const committed = myIdx >= 0 && !/^0x0*$/.test(v!.commits[myIdx])
  const revealed = myIdx >= 0 && !/^0x0*$/.test(v!.salts[myIdx])
  const attested = myIdx >= 0 ? v!.attests[myIdx] : 0
  const isPoll = b.kind === 'Poll'
  const options = isPoll ? b.milestone : 3
  const myVote = v && me && kp && common ? myCommittedVote(v, b.id, me, kp, common, options) : null
  const t = v && common && !isPoll ? tally(v.voters, v.commits, v.salts, common, b.id, b.passBps, b.quorumBps) : null
  const pt = v && common && isPoll ? tallyOptions(v.voters, v.commits, v.salts, common, b.id, options) : null
  const poll = useQuery({
    queryKey: ['pollBody', b.id, me], enabled: isPoll && !!me && !!kp,
    queryFn: async () => openHex<PollDoc>(await read<`0x${string}`>('pollBody', [b.id]), me!, kp!),
  })
  const optionName = (n: number) => poll.data?.options[n - 1] ?? `Option ${n}`
  const params = useParams().data
  const curators = useCurators().data, observers = useObservers().data, seats = useSeatRequests().data
  const text = ballotText(b, apps, params)
  const target = b.target && !/^0x0*$/.test(b.target) ? whoLabel(b.target, { curators, observers, seats }) : null
  const [showHow, setShowHow] = useState(false)

  const run = async (fn: Parameters<typeof w.mutateAsync>[0]) => {
    setErr(null)
    try { await w.mutateAsync(fn) } catch (e) { setErr(e) }
  }

  const deadline = phase === 'Commit' ? b.commitEnd : phase === 'Reveal' ? b.revealEnd : b.attestEnd || 0
  const attestWindow = b.revealEnd - b.commitEnd
  const attestDeadline = b.attestEnd || b.revealEnd + attestWindow
  const canFinalize = phase === 'Attest' && (isPoll || b.commits === 0 || now > attestDeadline)

  return (
    <div className={`card ${compact ? 'p-4' : 'p-5'}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="label">Ballot #{b.id} · {KIND_LABEL[b.kind]} · opened {fmtDateTime(b.openedAt)}</div>
          <div className="mt-1 font-medium">
            {b.appId ? <Link className="hover:underline" to={`/curator/app/${b.appId}`}>{text.question}</Link>
              : isPoll ? (poll.data ? `Poll: ${poll.data.question}` : role.panel ? 'Panel poll (opening…)' : 'Panel poll (only the panel can read it)') : text.question}
          </div>
          {b.reason && <p className="mt-1.5 max-w-2xl rounded-lg border-l-2 border-[var(--accent)] bg-[var(--surface-2)] px-3 py-1.5 text-sm"><span className="muted">Why, says the proposer: </span>{b.reason}</p>}
          <p className="mt-1 max-w-2xl text-xs muted">{text.explain}</p>
          {target && (
            <p className="mt-1 text-xs muted">
              Account <code title={b.target}>{target.addr}</code>
              {target.role && <> · currently {target.role}</>}
              {target.note ? <> · says: “{target.note}”</> : phase !== 'Done' && <> · no note on file{!b.reason && '; ask the proposer who this is before voting'}</>}
            </p>
          )}
          {isPoll
            ? poll.data && <div className="mt-1.5 text-xs muted">Options: {poll.data.options.map((o, i) => `${i + 1}. ${o}`).join(' · ')}</div>
            : <div className="mt-1.5 flex flex-wrap gap-x-4 text-xs"><span><b>Yes</b> → {text.yes}</span><span><b>No</b> → {text.no}</span></div>}
        </div>
        <PhaseTrack phase={phase} cancelled={b.cancelled} />
      </div>

      {phase !== 'Done' && (
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs muted">
          <span><b className="text-[var(--text-primary)] tabular-nums">{b.commits}/{b.eligible}</b> curators voted</span>
          <span><b className="text-[var(--text-primary)] tabular-nums">{b.reveals}/{b.commits}</b> votes opened</span>
          {phase === 'Attest' && !isPoll && <span><b className="text-[var(--text-primary)] tabular-nums">{b.attestYes + b.attestNo}</b> confirmed the result (needs more than {Math.floor(b.eligible / 2)})</span>}
          {deadline > 0 && <span>“{PHASE_LABEL[phase]}” ends in <b className="text-[var(--text-primary)]">{fmtDuration(deadline - now)}</b> ({fmtDateTime(deadline)})</span>}
          <button className="underline" onClick={() => setShowHow((x) => !x)}>{showHow ? 'Hide' : 'How does this vote work?'}</button>
          {phase === 'Reveal' && <span>· soft deadline: late reveals count until the ballot closes</span>}
          {phase !== 'Attest' && <span>· ends early once everyone has voted and opened their vote</span>}
        </div>
      )}

      {showHow && (
        <ol className="mt-2 list-decimal space-y-1 rounded-xl bg-[var(--surface-2)] p-3 pl-7 text-xs muted">
          <li><b>Voting (sealed):</b> each curator picks Yes, No or Abstain. The vote is locked in on chain but nobody can read it yet.</li>
          <li><b>Opening votes:</b> each curator opens their vote, so only panel members (curators and observers) can count it. Outsiders still can't.</li>
          <li><b>Confirming result:</b> curators confirm the count. Once more than half agree, the decision takes effect.</li>
          <li><b>Closed:</b> only the decision is public, never who voted how.</li>
        </ol>
      )}

      {/* ── my action ── */}
      {isVoter && role.curator && !ready && phase !== 'Done' && (
        <p className="mt-3 text-sm text-[var(--warning)]">Set up your encryption key to vote.</p>
      )}

      {isVoter && ready && phase === 'Commit' && isPoll && (
        <div className="mt-4">
          <div className="grid gap-2 sm:grid-cols-2">
            {Array.from({ length: options }, (_, i) => i + 1).map((n) => (
              <button key={n} disabled={w.isPending || !common}
                onClick={() => run({ fn: 'commitVote', args: [b.id, commitFor(n, b.id, me!, kp!, common!)] })}
                className={`rounded-xl border px-3 py-2.5 text-left text-sm font-medium transition disabled:opacity-40 ${myVote === n ? 'border-[var(--accent)] bg-[var(--accent)]/15' : 'border-[var(--line)] hover:bg-[var(--surface-2)]'}`}>
                {optionName(n)}
                {myVote === n && <div className="mt-0.5 text-[10px] font-normal muted">your sealed vote</div>}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs muted">{w.isPending ? 'Sending your sealed vote…' : committed ? 'Your vote is locked in. You can change it until voting ends.' : 'Sealed like every panel vote; only the panel sees the result.'}</p>
        </div>
      )}

      {isVoter && ready && phase === 'Commit' && !isPoll && (
        <div className="mt-4">
          <div className="grid grid-cols-3 gap-2">
            {(['Yes', 'No', 'Abstain'] as const).map((name) => {
              const val = VOTE[name]
              const selected = myVote === val
              return (
                <button key={name} disabled={w.isPending || !common}
                  onClick={() => run({ fn: 'commitVote', args: [b.id, commitFor(val, b.id, me!, kp!, common!)] })}
                  className={`rounded-xl border px-3 py-3 text-sm font-semibold transition disabled:opacity-40 ${selected ? 'border-[var(--accent)] bg-[var(--accent)]/15' : 'border-[var(--line)] hover:bg-[var(--surface-2)]'}`}>
                  {name === 'Yes' ? '👍 ' : name === 'No' ? '👎 ' : '🤷 '}{name}
                  {selected && <div className="mt-0.5 text-[10px] font-normal muted">your sealed vote</div>}
                </button>
              )
            })}
          </div>
          <p className="mt-2 text-xs muted">
            {w.isPending ? 'Sending your sealed vote… approve it in the Polkadot App if it asks; it takes a few seconds to confirm.' : committed ? 'Your vote is locked in. You can change it until voting ends.' : 'Your vote is sealed: outsiders never see it, and the panel only sees it after you reveal.'}
          </p>
        </div>
      )}

      {isVoter && ready && phase === 'Reveal' && committed && !revealed && (
        <div className="mt-4 flex items-center gap-3">
          <Button busy={w.isPending} onClick={() => run({ fn: 'revealSalt', args: [b.id, oneTimeSalt(kp!, b.id, me!)] })}>Open my vote to the panel</Button>
          <span className="text-xs muted">Lets panel members count it; outsiders still can't. Your vote: {myVote ? (isPoll ? optionName(myVote) : VOTE_NAMES[myVote]) : '?'}</span>
        </div>
      )}
      {isVoter && (phase === 'Reveal' || phase === 'Attest') && committed && revealed && (
        <p className="mt-3 text-xs muted">✓ You opened your vote ({myVote ? (isPoll ? optionName(myVote) : VOTE_NAMES[myVote]) : '?'}).</p>
      )}
      {isVoter && phase === 'Attest' && committed && !revealed && (
        <div className="mt-3"><Button kind="ghost" busy={w.isPending} onClick={() => run({ fn: 'revealSalt', args: [b.id, oneTimeSalt(kp!, b.id, me!)] })}>Open my vote (late)</Button></div>
      )}

      {/* ── private tally: panel only ── */}
      {t && (phase === 'Attest' || phase === 'Done' || b.reveals > 0) && !b.cancelled && (
        <div className="mt-4 rounded-xl bg-[var(--surface-2)] p-3">
          <div className="label mb-2">🔒 Panel-only tally {phase !== 'Attest' && phase !== 'Done' && '(so far)'}</div>
          <TallyBars yes={t.yes} no={t.no} abstain={t.abstain} unrevealed={t.unrevealed + t.notVoted} total={b.eligible} />
          <div className="mt-2 text-xs muted">
            Passes with more than {(b.passBps / 100).toFixed(0)}% Yes (of Yes and No) if at least {(b.quorumBps / 100).toFixed(0)}% of curators opened their votes.
            {' '}Result by the rules: <b className="text-[var(--text-primary)]">{t.passed ? 'PASSES' : 'FAILS'}</b>{!t.quorumMet && ' (no quorum)'}
            {t.invalid > 0 && <span className="text-[var(--critical)]"> · {t.invalid} reveal(s) did not match a commitment</span>}
          </div>
        </div>
      )}

      {pt && (b.reveals > 0 || phase === 'Done') && !b.cancelled && (
        <div className="mt-4 rounded-xl bg-[var(--surface-2)] p-3">
          <div className="label mb-2">🔒 Panel-only result {phase !== 'Done' && '(so far)'}</div>
          <OptionBars names={Array.from({ length: options }, (_, i) => optionName(i + 1))} counts={pt.counts} rest={pt.unrevealed + pt.notVoted} total={b.eligible} />
          {pt.invalid > 0 && <div className="mt-1 text-xs text-[var(--critical)]">{pt.invalid} reveal(s) did not match a vote</div>}
        </div>
      )}

      {isVoter && ready && phase === 'Attest' && !attested && t && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button kind="good" busy={w.isPending} onClick={() => run({ fn: 'attestOutcome', args: [b.id, t.passed] })}>
            Confirm result: {t.passed ? 'passed' : 'failed'}
          </Button>
          <span className="text-xs muted">Enacted once more than half of the curators confirm the same result. Only the decision becomes public.</span>
        </div>
      )}
      {attested > 0 && phase === 'Attest' && <p className="mt-2 text-xs muted">✓ You confirmed: {attested === 1 ? 'passed' : 'failed'}.</p>}
      {canFinalize && role.curator && (
        <div className="mt-3"><Button kind="ghost" busy={w.isPending} onClick={() => run({ fn: 'finalize', args: [b.id] })}>{isPoll ? 'Close the poll' : `Close ballot (${b.attestYes > b.attestNo ? 'passes' : 'fails'})`}</Button></div>
      )}

      {phase === 'Done' && (
        <p className="mt-3 text-sm">
          {b.cancelled ? '↩ Cancelled before it finished (the application was withdrawn or the panel changed).' : isPoll ? '✓ Poll closed. The result is visible to the panel only.' : b.passed ? `✓ Decided yes. ${text.passed}` : `✕ Decided no. ${text.failed}`}
        </p>
      )}
      <ErrorText error={err} />
    </div>
  )
}

function PhaseTrack({ phase, cancelled }: { phase: (typeof PHASES)[number]; cancelled: boolean }) {
  const idx = PHASES.indexOf(phase)
  return (
    <div className="flex items-center gap-1 text-[10px]">
      {PHASES.map((p, i) => (
        <span key={p} className={`rounded-full px-2 py-0.5 ${i === idx ? 'bg-[var(--accent)] text-white' : i < idx ? 'bg-[var(--surface-2)] muted' : 'border border-[var(--line)] muted'}`}>
          {p === 'Done' && cancelled ? 'Cancelled' : PHASE_LABEL[p]}
        </span>
      ))}
    </div>
  )
}

function TallyBars({ yes, no, abstain, unrevealed, total }: { yes: number; no: number; abstain: number; unrevealed: number; total: number }) {
  const rows: [string, number][] = [['Yes', yes], ['No', no], ['Abstain', abstain], ["Not opened / didn't vote", unrevealed]]
  return (
    <div className="space-y-1.5">
      {rows.map(([label, n]) => (
        <div key={label} className="flex items-center gap-2 text-xs">
          <span className="w-40 shrink-0 muted">{label}</span>
          <div className="h-2.5 flex-1 rounded bg-[var(--surface-1)]">
            <div className="h-2.5 rounded" style={{ width: `${total ? (n / total) * 100 : 0}%`, background: label.startsWith('Not') ? 'var(--line)' : 'var(--accent)' }} />
          </div>
          <span className="w-6 text-right tabular-nums">{n}</span>
        </div>
      ))}
    </div>
  )
}

function OptionBars({ names, counts, rest, total }: { names: string[]; counts: number[]; rest: number; total: number }) {
  const rows: [string, number, boolean][] = [...names.map((n, i): [string, number, boolean] => [n, counts[i], false]), ["Not opened / didn't vote", rest, true]]
  return (
    <div className="space-y-1.5">
      {rows.map(([label, n, muted]) => (
        <div key={label} className="flex items-center gap-2 text-xs">
          <span className="w-40 shrink-0 truncate muted" title={label}>{label}</span>
          <div className="h-2.5 flex-1 rounded bg-[var(--surface-1)]">
            <div className="h-2.5 rounded" style={{ width: `${total ? (n / total) * 100 : 0}%`, background: muted ? 'var(--line)' : 'var(--accent)' }} />
          </div>
          <span className="w-6 text-right tabular-nums">{n}</span>
        </div>
      ))}
    </div>
  )
}
