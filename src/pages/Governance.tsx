// Governance, in public: the roster the bounty's curators publish on the bounty's chain and this panel's copy
// of it, seat requests, and the votes the panel runs itself (observers, voting rules, polls).
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { isAddress } from 'viem'
import { useAccount } from '../lib/signer'
import {
  useParams as useRules, useCurators, useObservers, useBallots, useApplications, useRole, useWrite, useController, useSeatRequests,
  fetchEncKey, fmtDuration, fmtDate, short, KIND_INDEX, type KindName, type ControllerState, type SeatRequest,
} from '../lib/bounty'
import { read } from '../lib/chain'
import { usePropose } from '../lib/propose'
import { useKsmBounty, accountUrl } from '../lib/kusama'
import { controllerSs58, devnetSs58 } from '../lib/panels'
import { usePendingOps } from '../lib/devnet'
import { usePanelKeys, sealForPanel, type PollDoc } from '../lib/panel'
import { ACTIVE, CONTRACT, bountyLabel } from '../config'
import { PastBallots } from '../components/PastBallots'
import { VotePanel } from '../components/VotePanel'
import { RosterCard, EndorsementBadge, useStanding } from '../components/Endorsement'
import { authorityFor } from '../lib/endorse'
import { HistoryShare } from '../components/HistoryShare'
import { useMyKey } from '../components/KeySetup'
import { ProposeButton } from '../components/ProposeButton'
import { pubKeyHex } from '../lib/crypto'
import { Button, Card, Empty, ErrorText } from '../components/ui'
import { Ext } from '../components/funds'

export default function Governance() {
  const acct = useAccount()
  const role = useRole(acct?.h160)
  const rules = useRules().data
  const curators = useCurators().data ?? []
  const observers = useObservers().data ?? []
  const ballots = (useBallots().data ?? []).filter((b) => b.appId === 0)
  const apps = useApplications().data
  const ctrl = useController().data
  const seats = useSeatRequests().data ?? []
  const open = ballots.filter((b) => !b.finalized)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Governance</h1>
        <p className="max-w-3xl text-sm muted">
          The bounty's curators decide who curates: their multisig publishes the roster on the bounty's chain, and this panel
          keeps a copy. The panel itself votes, privately, on observers, its voting rules, polls, and every application.
        </p>
      </div>

      <RosterCard panel={CONTRACT as `0x${string}`} ctrl={ctrl} copy={curators} seats={seats} target={{ network: ACTIVE.bounty.network, pallet: ACTIVE.bounty.pallet, bountyId: ACTIVE.bounty.id }} />
      <ControllerCard ctrl={ctrl} curators={curators} />

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <h2 className="mb-3 font-semibold">Curators ({curators.length}) <span className="text-xs font-normal muted">panel #{ctrl?.epoch ?? '…'}</span></h2>
          {curators.length ? <MemberList list={curators} me={acct?.h160} showMissed /> : <p className="text-sm muted">None yet: the roster hasn't been copied here.</p>}
        </Card>
        <Card>
          <h2 className="mb-3 font-semibold">Observers ({observers.length}) <span className="text-xs font-normal muted">read-only</span></h2>
          {observers.length ? <MemberList list={observers} me={acct?.h160} /> : <p className="text-sm muted">None. Observers read everything the curators can (including vote tallies) but cannot propose or vote.</p>}
        </Card>
      </div>

      <SeatRequests seats={seats} isCurator={role.curator} />
      {role.panel && <HistoryShare />}

      {rules && (
        <Card>
          <h2 className="mb-3 font-semibold">Voting rules</h2>
          <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
            <Rule label="Pass threshold" value={`${(rules.passBps / 100).toFixed(2)}%`} sub="Yes share of Yes + No" />
            <Rule label="Quorum" value={`${(rules.quorumBps / 100).toFixed(0)}%`} sub="of curators must reveal" />
            <Rule label="Commit window" value={fmtDuration(rules.commitWindow)} sub="to cast a sealed vote" />
            <Rule label="Reveal window" value={fmtDuration(rules.revealWindow)} sub="to reveal, then the same to confirm" />
          </div>
          <p className="mt-3 text-xs muted">Changed by a panel vote. Votes end early once everyone has voted and opened their vote, so generous windows cost nothing when the panel is quick.</p>
        </Card>
      )}

      {role.curator && <ProposeForms rules={rules} />}

      {role.panel && (
        <section className="space-y-3">
          <h2 className="font-semibold">Open governance ballots</h2>
          {!open.length && <Empty>None.</Empty>}
          {open.map((b) => <VotePanel key={b.id} ballot={b} apps={apps} />)}
        </section>
      )}
      <PastBallots ballots={ballots} apps={apps} title="Past governance ballots" filters={false} />
    </div>
  )
}

// ── who is in charge ──

function ControllerCard({ ctrl, curators }: { ctrl?: ControllerState; curators: `0x${string}`[] }) {
  const K = ACTIVE.bounty
  const ksm = useKsmBounty()
  const ops = usePendingOps(ctrl?.account)
  const target = { network: K.network, pallet: K.pallet, bountyId: K.id }
  const { standing } = useStanding(CONTRACT as `0x${string}`, { controllerAccount: ctrl?.account, curators }, target)
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Who copies the roster here</h2>
          <p className="text-sm muted">This panel can't read {K.net.chain}, so these accounts copy the bounty's roster onto it (numbered panel updates). They can't do anything else here.</p>
        </div>
        <EndorsementBadge standing={standing} />
      </div>
      {ctrl && (
        <dl className="mt-4 grid gap-3 text-sm md:grid-cols-2">
          <div>
            <dt className="label">Controller: the curators' multisig</dt>
            <dd><code className="break-all text-xs">{controllerSs58(ctrl.account, target)}</code></dd>
            <dd className="text-xs muted">on the devnet: <code>{short(devnetSs58(ctrl.account))}</code> · contract caller {short(ctrl.h160)}</dd>
            <dt className="label mt-2">Relay (bridge stand-in)</dt>
            <dd>{ctrl.relayAccount ? <code className="break-all text-xs">{short(devnetSs58(ctrl.relayAccount))}</code> : <span className="muted">none</span>}</dd>
            <dd className="text-xs muted">Copies the roster when the curators' multisig changed and the old one can't. Later replaced by the bounty's curator calling over the bridge.</dd>
          </div>
          <div>
            <dt className="label">Curator of {bountyLabel(K)} on {K.net.chain}{authorityFor(target).where === 'devnet' ? ' (the demo uses a stand-in, above)' : ''}</dt>
            <dd>{ksm.data?.curator ? <Ext href={accountUrl(ksm.data.curator)}><code className="text-xs">{ksm.data.curator}</code></Ext> : <span className="muted">{ksm.isLoading ? 'reading…' : 'none'}</span>}</dd>
            {!!ksm.data?.curatorProxies.length && (
              <dd className="text-xs muted">proxies: {ksm.data.curatorProxies.map((p) => `${short(p.delegate)} (${p.type})`).join(', ')}</dd>
            )}
          </div>
        </dl>
      )}
      <p className="mt-3 text-xs muted">
        The controller is the curators' multisig: the same signatories and threshold give the same account here and on {K.net.chain}.
        A wrong copy can't hide: every app compares it with the roster above.
      </p>
      {!!ops.data?.length && (
        <div className="mt-3 rounded-lg bg-[var(--surface-2)] p-3 text-sm">
          <div className="font-medium">Waiting for signatures at the controller</div>
          {ops.data.map((o) => (
            <div key={o.callHash} className="mt-1 text-xs">
              call <code>{short(o.callHash)}</code> · {o.approvals.length} approval{o.approvals.length === 1 ? '' : 's'} so far · started at block {o.height}
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

// ── seats ──

function SeatRequests({ seats, isCurator }: { seats: SeatRequest[]; isCurator: boolean }) {
  const acct = useAccount()
  const w = useWrite()
  const [note, setNote] = useState('')
  const mine = acct && seats.find((s) => s.who === acct.h160.toLowerCase())
  const keyState = useMyKey()
  const { ready } = keyState
  const [joining, setJoining] = useState(false)
  const [joinErr, setJoinErr] = useState<unknown>(null)
  // One tap: publish the encryption key first if it isn't on chain yet (two signatures), then request the seat.
  const requestWithKey = async () => {
    setJoinErr(null); setJoining(true)
    try {
      if (!ready && keyState.kp) { await w.mutateAsync({ fn: 'registerEncKey', args: [pubKeyHex(keyState.kp)] }); keyState.refresh() }
      await w.mutateAsync({ fn: 'requestSeat', args: [note] })
    } catch (e) { setJoinErr(e) } finally { setJoining(false) }
  }
  return (
    <Card>
      <h2 className="mb-1 font-semibold">Seat requests ({seats.length})</h2>
      <p className="text-sm muted">
        A new curator links their app account here; the curators' multisig then adds every request to its next roster. Say which
        signatory key you hold so the other signers can check it's you.
      </p>
      {seats.length > 0 && (
        <ul className="mt-3 space-y-1.5 text-sm">
          {seats.map((s) => (
            <li key={s.who} className="flex flex-wrap items-center justify-between gap-2">
              <code className="text-xs">{s.who}</code>
              <span className="text-xs muted">{s.note || 'no note'} · {fmtDate(s.at)}</span>
            </li>
          ))}
        </ul>
      )}
      {acct && !isCurator && !mine && !ready && (
        <p className="mt-3 text-xs muted">
          {keyState.kp
            ? 'Requesting a seat also publishes your encryption key (two signatures), so ballots and applicant details can be encrypted to you once you are added.'
            : keyState.source === 'pending' ? 'Getting your encryption key…' : `Couldn't get an encryption key in the Polkadot App${keyState.keyErr ? `: ${keyState.keyErr}` : ''}. Update the app and reload.`}
        </p>
      )}
      {acct && !isCurator && (
        <div className="mt-3 flex flex-wrap gap-2">
          {mine ? (
            <Button kind="ghost" busy={w.isPending} onClick={() => w.mutate({ fn: 'cancelSeatRequest', args: [] })}>Withdraw my request</Button>
          ) : (
            <>
              <input className="input min-w-[16rem] flex-1 text-sm" placeholder="Who you are, e.g. signatory 5Gx… of the curator multisig" value={note} onChange={(e) => setNote(e.target.value)} maxLength={600} />
              <Button busy={w.isPending || joining} disabled={!keyState.kp} onClick={requestWithKey}>{ready ? 'Request a seat' : 'Publish key & request a seat'}</Button>
            </>
          )}
        </div>
      )}
      {!acct && <p className="mt-2 text-xs muted">Sign in to request a seat.</p>}
      {mine && <p className="mt-2 text-xs text-[var(--good)]">✓ Your request is on chain. The multisig adds you in its next roster.</p>}
      <ErrorText error={joinErr ?? w.error} />
    </Card>
  )
}

// ── members ──

function Rule({ label, value, sub }: { label: string; value: string; sub: string }) {
  return <div className="rounded-xl bg-[var(--surface-2)] p-3"><div className="label">{label}</div><div className="text-xl font-semibold">{value}</div><div className="text-xs muted">{sub}</div></div>
}

function MemberList({ list, me, showMissed }: { list: `0x${string}`[]; me?: string; showMissed?: boolean }) {
  const info = useQuery({
    queryKey: ['members', list.join()],
    queryFn: () => Promise.all(list.map(async (a) => ({ a, key: await fetchEncKey(a), missed: showMissed ? Number(await read('missedReveals', [a])) : 0 }))),
  })
  return (
    <ul className="space-y-1.5 text-sm">
      {(info.data ?? list.map((a) => ({ a, key: '0x', missed: 0 }))).map(({ a, key, missed }) => (
        <li key={a} className="flex items-center justify-between gap-2">
          <code className="truncate">{a}{a === me?.toLowerCase() && <span className="ml-2 text-xs text-[var(--accent)]">you</span>}</code>
          <span className="shrink-0 text-xs muted">
            {/^0x0*$/.test(key) ? <span className="text-[var(--warning)]">⚠ no key</span> : '🔑'}
            {missed > 0 && <span className="ml-2 text-[var(--serious)]">! {missed} missed reveal{missed > 1 ? 's' : ''}</span>}
          </span>
        </li>
      ))}
    </ul>
  )
}

// ── votes the panel still runs ──

function ProposeForms({ rules }: { rules?: { passBps: number; quorumBps: number; commitWindow: number; revealWindow: number } }) {
  const propose = usePropose()
  const [kind, setKind] = useState<KindName>('AddObserver')
  const [who, setWho] = useState('')
  const [p, setP] = useState<{ pass: string; quorum: string; commitH: string; revealH: string } | null>(null)
  const form = p ?? (rules ? { pass: String(rules.passBps / 100), quorum: String(rules.quorumBps / 100), commitH: String(rules.commitWindow / 3600), revealH: String(rules.revealWindow / 3600) } : null)

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card>
        <h2 className="mb-3 font-semibold">Propose an observer change</h2>
        <div className="flex flex-wrap gap-2">
          {(['AddObserver', 'RemoveObserver'] as KindName[]).map((k) => (
            <button key={k} onClick={() => setKind(k)} className={`rounded-full px-3 py-1 text-xs ${kind === k ? 'bg-[var(--accent)] text-white' : 'border border-[var(--line)] muted'}`}>
              {k.replace(/([A-Z])/g, ' $1').trim()}
            </button>
          ))}
        </div>
        <input className="input mt-3 font-mono text-sm" placeholder="0x… app account" value={who} onChange={(e) => setWho(e.target.value.trim())} />
        <p className="mt-1 text-xs muted">Observers are community members with read access. Curators themselves come only from the bounty's roster.</p>
        <div className="mt-3"><ProposeButton required label="Open the vote" disabled={!isAddress(who)} busy={propose.isPending}
          placeholder={kind === 'AddObserver' ? 'Who this is and why they should read along, e.g. Dana, Kusama Fellowship member, community observer' : 'Why their access should end'}
          onPropose={(r) => propose.mutate({ fn: 'proposeRole', args: [KIND_INDEX[kind], who, r] })} /></div>
      </Card>
      {form && (
        <Card>
          <h2 className="mb-3 font-semibold">Propose new voting rules</h2>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <label><span className="label">Pass %</span><input className="input" value={form.pass} onChange={(e) => setP({ ...form, pass: e.target.value })} /></label>
            <label><span className="label">Quorum %</span><input className="input" value={form.quorum} onChange={(e) => setP({ ...form, quorum: e.target.value })} /></label>
            <label><span className="label">Commit window (hours)</span><input className="input" value={form.commitH} onChange={(e) => setP({ ...form, commitH: e.target.value })} /></label>
            <label><span className="label">Reveal window (hours)</span><input className="input" value={form.revealH} onChange={(e) => setP({ ...form, revealH: e.target.value })} /></label>
          </div>
          <p className="mt-2 text-xs muted">Pass 50.01% = simple majority; 66.67% = two thirds. Windows: 5 minutes to 30 days; votes end early once everyone has acted.</p>
          <div className="mt-3"><ProposeButton required label="Open the vote" busy={propose.isPending} placeholder="What the new rules fix, e.g. 3 hours is too short for curators in other time zones"
            onPropose={(r) => propose.mutate({
              fn: 'proposeParams',
              args: [{ passBps: Math.round(Number(form.pass) * 100), quorumBps: Math.round(Number(form.quorum) * 100), commitWindow: Math.round(Number(form.commitH) * 3600), revealWindow: Math.round(Number(form.revealH) * 3600) }, r],
            })} /></div>
        </Card>
      )}
      <PollForm />
      <ErrorText error={propose.error} />
    </div>
  )
}

function PollForm() {
  const propose = usePropose()
  const keys = usePanelKeys()
  const [question, setQuestion] = useState('')
  const [opts, setOpts] = useState('')
  const options = opts.split('\n').map((o) => o.trim()).filter(Boolean)
  const ok = question.trim() && options.length >= 2 && options.length <= 10
  const start = () => {
    if (!keys.data) return
    const doc: PollDoc = { type: 'poll', question: question.trim(), options }
    propose.mutate({ fn: 'proposePoll', args: [sealForPanel(doc, keys.data), options.length] }, { onSuccess: () => { setQuestion(''); setOpts('') } })
  }
  return (
    <Card className="md:col-span-2">
      <h2 className="font-semibold">Start a poll</h2>
      <p className="mt-1 text-sm muted">
        An internal question for the panel, e.g. when to meet. Votes are sealed like any panel vote; the question, the options and
        the result are visible to curators and observers only, and nothing changes on chain.
      </p>
      <div className="mt-3 grid gap-2 md:grid-cols-2">
        <input className="input text-sm" placeholder="Question, e.g. When should we meet next week?" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={300} />
        <textarea className="input h-24 text-sm" placeholder={'One option per line (2 to 10), e.g.\nMonday 15:00 UTC\nTuesday 17:00 UTC'} value={opts} onChange={(e) => setOpts(e.target.value)} />
      </div>
      <div className="mt-3 flex items-center gap-2">
        <Button busy={propose.isPending} disabled={!ok || !keys.data} onClick={start}>Open the poll</Button>
        <span className="text-xs muted">{options.length} option{options.length === 1 ? '' : 's'}</span>
      </div>
      <ErrorText error={propose.error} />
    </Card>
  )
}
