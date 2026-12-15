// Everything the curators need on one application.
import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { Link } from '../components/links'
import { useQuery } from '@tanstack/react-query'
import { useAccount } from '../lib/signer'
import {
  useApplication, useMilestones, useHistory, useMessages, useNotes, useBallots, useApplications, useAllMilestones, useRole, useEncKey, useWrite,
  fmtUsd, fmtDate, fmtDateTime, short,
} from '../lib/bounty'
import { usePanelKeys, sealForPanel, panelPlus, uploadSealed, fetchSealed, openHex, type PanelNote, type PrivateInfo, type QuestionsDoc } from '../lib/panel'
import { usePropose } from '../lib/propose'
import { ProposalDetails, MilestoneList, HistoryList, Thread, parseBody } from '../components/appParts'
import { KeySetup, useMyKey } from '../components/KeySetup'
import { PastBallots } from '../components/PastBallots'
import { ProposeButton } from '../components/ProposeButton'
import { VotePanel } from '../components/VotePanel'
import { Button, Card, Empty, ErrorText, StageBadge, Stepper } from '../components/ui'
import { childStatus } from '../components/funds'
import { useKsmBounty, parseChildRef, childRef, fmtDot } from '../lib/kusama'
import { ACTIVE } from '../config'
import type { Milestone } from '../lib/bounty'
import { PayoutAssistant } from '../components/PayoutAssistant'

export default function CuratorApp() {
  const id = Number(useParams().id)
  const acct = useAccount()
  const role = useRole(acct?.h160)
  const { kp } = useMyKey()
  const app = useApplication(id)
  const ms = useMilestones(id).data ?? []
  const hist = useHistory(id).data ?? []
  const msgs = useMessages(id).data ?? []
  const ballots = (useBallots().data ?? []).filter((b) => b.appId === id)
  const apps = useApplications().data
  const propose = usePropose()
  const a = app.data
  if (!acct || !role.panel) return <Empty>Curators and observers only.</Empty>
  if (!a) return <p className="muted">Loading…</p>
  const priv = kp ? openHex<PrivateInfo>(a.privateBox, acct.h160, kp) : null
  const openBallot = ballots.find((b) => b.id === a.openBallot)
  const free = !a.openBallot && role.curator

  return (
    <div className="space-y-5">
      <div>
        <Link to="/curator" className="text-sm muted hover:underline">← Workspace</Link>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold">#{a.id} {a.title}</h1>
          <div className="flex items-center gap-3"><StageBadge stage={a.stage} /><span className="font-semibold">{fmtUsd(a.amount)}</span></div>
        </div>
        <div className="mt-1 text-sm muted">{a.category} · applied {fmtDate(a.createdAt)} · applicant account {short(a.applicant)}</div>
      </div>
      <Card><Stepper stage={a.stage} /></Card>
      <KeySetup reason="Applicant details, drafts and ballots are encrypted to the panel." />

      {/* ── what happens next ── */}
      <Card>
        <h2 className="mb-3 font-semibold">Next step</h2>
        {openBallot ? (
          <div className="space-y-3">
            {openBallot.kind === 'SendQuestions' && <QuestionPreview cid={openBallot.cid} />}
            <VotePanel ballot={openBallot} apps={apps} />
          </div>
        ) : !role.curator ? <p className="text-sm muted">No vote open. (Observers can't propose.)</p> : (
          <div className="flex flex-wrap gap-2">
            {a.stage === 'Applied' && <ProposeButton label="Propose: start review" busy={propose.isPending} placeholder="e.g. In scope for the fund and the budget looks realistic" onPropose={(r) => propose.mutate({ fn: 'proposeStartReview', args: [id, r] })} />}
            {(a.stage === 'Applied' || a.stage === 'UnderReview') && <ProposeButton kind="ghost" label="Propose the final accept / reject vote" busy={propose.isPending} placeholder="e.g. Questions answered; ready for a decision" onPropose={(r) => propose.mutate({ fn: 'proposeDecision', args: [id, r] })} />}
            {a.stage === 'Clarification' && <p className="text-sm muted">Waiting for the applicant to answer.</p>}
            {a.stage === 'Accepted' && <p className="text-sm muted">Accepted. Milestone reviews are proposed below.</p>}
            {['Rejected', 'Withdrawn', 'Completed'].includes(a.stage) && <p className="text-sm muted">Closed.</p>}
          </div>
        )}
        <ErrorText error={propose.error} />
      </Card>

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          {(a.stage === 'Applied' || a.stage === 'UnderReview') && <QuestionDesk id={id} applicant={a.applicant} canPropose={free} />}
          <Card><h2 className="mb-3 font-semibold">Messages with the applicant</h2><Thread messages={msgs} /></Card>
          <Card>
            <h2 className="mb-3 font-semibold">Milestones</h2>
            <MilestoneList milestones={ms} actions={role.curator && a.stage === 'Accepted' ? (m, i) => (
              <MilestoneActions id={id} index={i} m={m} status={m.status} free={free} appTitle={a.title} payoutAddress={parseBody(a.body).payoutAddress ?? priv?.payoutAddress} />
            ) : undefined} />
          </Card>
          <Card><h2 className="mb-3 font-semibold">Proposal</h2><ProposalDetails app={a} /></Card>
        </div>
        <div className="space-y-5">
          <Card>
            <h2 className="mb-2 font-semibold">🔒 Applicant (private)</h2>
            {priv ? (
              <dl className="space-y-1 text-sm">
                <div><dt className="label">Name</dt><dd>{priv.name}</dd></div>
                <div><dt className="label">Contact</dt><dd className="break-words">{priv.contact}</dd></div>
                {priv.country && <div><dt className="label">Country of residence</dt><dd>{priv.country}</dd></div>}
                {priv.team && <div><dt className="label">Team</dt><dd className="whitespace-pre-wrap">{priv.team}</dd></div>}
                {priv.payoutAddress && <div><dt className="label">Payout address</dt><dd className="break-all font-mono text-xs">{priv.payoutAddress}</dd></div>}
                {priv.notes && <div><dt className="label">Notes</dt><dd className="whitespace-pre-wrap">{priv.notes}</dd></div>}
              </dl>
            ) : <p className="text-sm muted">Not readable with your key (you may have joined after this was submitted, or your key isn't set up).</p>}
          </Card>
          <Card><h2 className="mb-3 font-semibold">History</h2><HistoryList history={hist} /></Card>
          <PastBallots ballots={ballots} apps={apps} title="Past ballots on this application" filters={false} />
        </div>
      </div>
    </div>
  )
}

/** Curators collect draft questions (panel-only, encrypted), then vote to send a bundle. */
function QuestionDesk({ id, applicant, canPropose }: { id: number; applicant: `0x${string}`; canPropose: boolean }) {
  const acct = useAccount()!
  const { kp, ready } = useMyKey()
  const notes = useNotes(id).data ?? []
  const panel = usePanelKeys().data
  const applicantKey = useEncKey(applicant).data
  const w = useWrite()
  const propose = usePropose()
  const [draft, setDraft] = useState('')
  const [picked, setPicked] = useState<Record<number, string>>({})
  const [intro, setIntro] = useState('')
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const drafts = notes.map((n) => ({ at: n.at, note: kp ? openHex<PanelNote>(n.box, acct.h160, kp) : null }))
  const applicantReady = !!applicantKey && !/^0x0*$/.test(applicantKey)

  const addDraft = async () => {
    setErr(null)
    try { await w.mutateAsync({ fn: 'addNote', args: [id, sealForPanel({ type: 'draft', text: draft } satisfies PanelNote, panel!)] }); setDraft('') } catch (e) { setErr(e) }
  }
  const send = async () => {
    setErr(null); setBusy(true)
    try {
      const questions = Object.values(picked).map((q) => q.trim()).filter(Boolean)
      const doc: QuestionsDoc = { type: 'questions', intro: intro || undefined, questions }
      const cid = await uploadSealed(doc, panelPlus(panel!, applicant, applicantKey!))
      await propose.mutateAsync({ fn: 'proposeQuestions', args: [id, cid, ''] })
      setPicked({}); setIntro('')
    } catch (e) { setErr(e) } finally { setBusy(false) }
  }

  return (
    <Card>
      <h2 className="font-semibold">Questions for the applicant</h2>
      <p className="mt-1 text-sm muted">Collect draft questions here (only the panel can read them; no author is shown). Pick the ones to send and put the bundle to a vote. If it passes, the applicant receives it from “the curator panel”.</p>
      <div className="mt-4 space-y-2">
        {!drafts.length && <Empty>No draft questions yet.</Empty>}
        {drafts.map((d, i) => (
          <label key={i} className="flex items-start gap-3 rounded-lg border border-[var(--line)] p-2 text-sm">
            {canPropose && d.note && (
              <input type="checkbox" className="mt-1" checked={i in picked}
                onChange={(e) => { const p = { ...picked }; if (e.target.checked) p[i] = d.note!.text; else delete p[i]; setPicked(p) }} />
            )}
            <div className="flex-1">
              {d.note ? (i in picked
                ? <textarea className="input text-sm" value={picked[i]} onChange={(e) => setPicked({ ...picked, [i]: e.target.value })} />
                : <p className="whitespace-pre-wrap">{d.note.text}</p>)
                : <p className="muted">🔒 Not readable with your key.</p>}
              <div className="mt-0.5 text-xs muted">{fmtDateTime(d.at)}</div>
            </div>
          </label>
        ))}
      </div>
      {ready && panel && (
        <div className="mt-3 flex gap-2">
          <textarea className="input min-h-16 text-sm" placeholder="Add a draft question…" value={draft} onChange={(e) => setDraft(e.target.value)} />
          <Button busy={w.isPending} disabled={!draft.trim()} onClick={addDraft}>Add draft</Button>
        </div>
      )}
      {canPropose && Object.keys(picked).length > 0 && (
        <div className="mt-4 rounded-xl bg-[var(--surface-2)] p-3">
          <textarea className="input text-sm" placeholder="Optional intro for the applicant" value={intro} onChange={(e) => setIntro(e.target.value)} />
          {!applicantReady && <p className="mt-2 text-sm text-[var(--warning)]">The applicant hasn't published an encryption key, so they couldn't read the questions yet.</p>}
          <Button className="mt-2" busy={busy} disabled={!applicantReady} onClick={send}>Propose sending {Object.keys(picked).length} question(s) (opens a vote)</Button>
          <p className="mt-1 text-xs muted">The bundle is encrypted to the panel and the applicant, then stored on Bulletin; the ballot references its CID.</p>
        </div>
      )}
      <ErrorText error={err} />
    </Card>
  )
}

function QuestionPreview({ cid }: { cid: string }) {
  const acct = useAccount()!
  const { kp } = useMyKey()
  const q = useQuery({ queryKey: ['sealed', cid, acct.h160], queryFn: () => fetchSealed<QuestionsDoc>(cid, acct.h160, kp!), enabled: !!kp, staleTime: Infinity })
  return (
    <div className="rounded-xl border border-[var(--line)] p-3 text-sm">
      <div className="label mb-1">Question bundle under vote</div>
      {q.data ? (<>{q.data.intro && <p className="mb-1">{q.data.intro}</p>}<ol className="list-decimal pl-5">{q.data.questions.map((x, i) => <li key={i}>{x}</li>)}</ol></>)
        : <p className="muted">{q.isLoading ? 'Decrypting…' : q.error ? String(q.error) : '🔒 Not readable with your key.'}</p>}
    </div>
  )
}

function MilestoneActions({ id, index, m, status, free, appTitle, payoutAddress }: { id: number; index: number; m: Milestone; status: string; free: boolean; appTitle: string; payoutAddress?: string }) {
  const propose = usePropose()
  const w = useWrite()
  const [ref, setRef] = useState('')
  if (status === 'Submitted') {
    return free ? <><ProposeButton kind="ghost" label="Propose approval vote" busy={propose.isPending} placeholder="e.g. Checked the release and benchmarks; matches the milestone" onPropose={(r) => propose.mutate({ fn: 'proposeMilestoneReview', args: [id, index, r] })} /><ErrorText error={propose.error} /></>
      : <span className="text-xs muted">A vote is open on this application.</span>
  }
  if (status === 'Approved') return (
    <div className="space-y-3">
      <PayoutAssistant appId={id} index={index} m={m} appTitle={appTitle} payoutAddress={payoutAddress} onLink={setRef} />
      <PayoutForm id={id} index={index} ref_={ref} setRef={setRef} w={w} />
    </div>
  )
  return null
}

/**
 * Record a payout: pick the child bounty (of the panel's bounty) that paid this milestone, or
 * type another reference. Child bounties already linked to a milestone are left out.
 */
function PayoutForm({ id, index, ref_, setRef, w }: { id: number; index: number; ref_: string; setRef: (v: string) => void; w: ReturnType<typeof useWrite> }) {
  const ksm = useKsmBounty()
  const apps = useApplications()
  const ms = useAllMilestones(apps.data)
  const taken = new Set(Object.values(ms.data ?? {}).flat().map((m) => parseChildRef(m.paymentRef)).filter((x): x is number => x != null))
  const options = (ksm.data?.children ?? []).filter((c) => !taken.has(c.index))
  const picked = parseChildRef(ref_)
  const c = picked != null ? ksm.data?.children.find((x) => x.index === picked) : undefined
  return (
    <div className="space-y-2">
      <div className="text-xs muted">
        Pay this milestone on {ACTIVE.bounty.net.chain} as a child bounty of bounty #{ACTIVE.bounty.id} (the curator multisig signs there), then link it here.
      </div>
      <div className="flex flex-wrap gap-2">
        <select className="input max-w-xs text-sm" value={picked != null ? childRef(picked) : ''} onChange={(e) => setRef(e.target.value)}>
          <option value="">{ksm.isLoading ? 'Reading the bounty chain…' : options.length ? 'Choose the child bounty…' : 'No unlinked child bounties'}</option>
          {options.map((o) => (
            <option key={o.index} value={childRef(o.index)}>#{o.index} · {fmtDot(o.value, 2)} · {o.title || 'untitled'} · {childStatus(o).label}</option>
          ))}
        </select>
        <input className="input min-w-[12rem] flex-1 text-sm" placeholder="…or another reference (tx hash or note)" value={picked != null ? '' : ref_} onChange={(e) => setRef(e.target.value)} />
        <Button kind="good" busy={w.isPending} disabled={!ref_} onClick={() => w.mutateAsync({ fn: 'markMilestonePaid', args: [id, index, ref_] }).catch(() => {})}>Record payout</Button>
      </div>
      {c && c.status !== 'Paid' && <p className="text-xs text-[var(--warning)]">◷ Child bounty #{c.index} isn't paid on chain yet ({childStatus(c).label}). You can still link it; the dashboard will show its live status.</p>}
      <ErrorText error={w.error} />
    </div>
  )
}

