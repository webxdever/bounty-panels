// Public view of one application; the applicant also gets their own actions here.
import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { Link } from '../components/links'
import { useQueryClient } from '@tanstack/react-query'
import { useApplication, useMilestones, useHistory, useMessages, useWrite, useRole, fmtUsd, fmtDate } from '../lib/bounty'
import { useAccount } from '../lib/signer'
import { encodeDisclosure, disclosureFits, disclosureBytes, MAX_DISCLOSURE_BYTES, sharedOf, SHARED_FIELDS, SHARED_LABEL, type SharedField } from '../lib/disclose'
import { parseBody } from '../components/appParts'
import { fetchPanelKeys, uploadSealed, fetchSealed, openHex, type QuestionsDoc, type PrivateInfo, type MessageDoc, type EvidenceDoc } from '../lib/panel'
import { encodeSubmission, submissionBytes, submissionFits, parseLinks, badLinks, MAX_SUBMISSION_BYTES } from '../lib/submission'
import { pubKeyHex } from '../lib/crypto'
import { ProposalDetails, MilestoneList, HistoryList, Thread } from '../components/appParts'
import { KeySetup, useMyKey } from '../components/KeySetup'
import { Button, Card, ErrorText, StageBadge, Stepper } from '../components/ui'

export default function ApplicationPage() {
  const id = Number(useParams().id)
  const app = useApplication(id)
  const ms = useMilestones(id)
  const hist = useHistory(id)
  const acct = useAccount()
  const role = useRole(acct?.h160)
  const a = app.data
  if (app.isLoading) return <p className="muted">Loading…</p>
  if (!a) return <p className="text-[var(--critical)]">Application #{id} not found.</p>
  const isApplicant = acct?.h160 === a.applicant

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link to="/" className="text-sm muted hover:underline">← All applications</Link>
          <h1 className="mt-1 text-2xl font-semibold">#{a.id} {a.title}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-3 text-sm muted">
            <StageBadge stage={a.stage} /><span>{a.category}</span><span>applied {fmtDate(a.createdAt)}</span>
            <span className="font-semibold text-[var(--text-primary)]">{fmtUsd(a.amount)}</span>
          </div>
        </div>
        {role.panel && <Link to={`/curator/app/${a.id}`} className="rounded-lg border border-[var(--line)] px-3 py-2 text-sm">Open in curator workspace →</Link>}
      </div>
      <Card><Stepper stage={a.stage} /></Card>

      {isApplicant && <ApplicantPanel id={id} />}

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2"><h2 className="mb-3 font-semibold">Proposal</h2><ProposalDetails app={a} /></Card>
        <Card><h2 className="mb-3 font-semibold">Progress</h2><HistoryList history={hist.data ?? []} /></Card>
      </div>
      <Card>
        <h2 className="mb-3 font-semibold">Milestones</h2>
        <MilestoneList milestones={ms.data ?? []} actions={isApplicant ? (m, i) => <SubmitMilestone id={id} index={i} status={m.status} accepted={a.stage === 'Accepted'} round={m.round} /> : undefined} />
      </Card>
    </div>
  )
}

function ApplicantPanel({ id }: { id: number }) {
  const acct = useAccount()!
  const { kp, ready } = useMyKey()
  const app = useApplication(id).data!
  const msgs = useMessages(id).data ?? []
  const w = useWrite()
  const qc = useQueryClient()
  const [err, setErr] = useState<unknown>(null)
  const [answers, setAnswers] = useState<Record<number, string>>({})
  const [note, setNote] = useState('')
  const [questions, setQuestions] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const priv = kp ? openHex<PrivateInfo>(app.privateBox, acct.h160, kp) : null
  const lastPanel = [...msgs].reverse().find((m) => m.fromPanel)
  const canWithdraw = ['Applied', 'UnderReview', 'Clarification', 'Voting'].includes(app.stage)

  const loadQuestions = async () => {
    if (!lastPanel || !kp) return
    const doc = await fetchSealed<QuestionsDoc>(lastPanel.cid, acct.h160, kp)
    setQuestions(doc?.questions ?? [])
  }

  const sendAnswers = async () => {
    setErr(null); setBusy(true)
    try {
      const p = await fetchPanelKeys()
      const doc = { type: 'answers' as const, answers: (questions ?? []).map((q, i) => ({ q, a: answers[i] ?? '' })), note: note || undefined }
      const cid = await uploadSealed(doc, { ...p.keys, [acct.h160]: pubKeyHex(kp!) })
      await w.mutateAsync({ fn: 'answerQuestions', args: [id, cid] })
      setQuestions(null); setAnswers({}); setNote('')
      await qc.invalidateQueries()
    } catch (e) { setErr(e) } finally { setBusy(false) }
  }

  return (
    <Card className="border-[var(--accent)]/50">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Your application</h2>
        {canWithdraw && (
          <Button kind="danger" busy={w.isPending} onClick={() => { if (confirm('Withdraw this application? This cannot be undone.')) w.mutateAsync({ fn: 'withdraw', args: [id] }).catch(setErr) }}>Withdraw application</Button>
        )}
      </div>
      <div className="mt-3"><KeySetup reason="The curators' questions and your private details are encrypted to this key." /></div>
      {priv && <p className="mt-3 text-sm muted">Your private details (you and the panel; anything you shared publicly is listed in the proposal): {priv.name} · {priv.contact}{priv.team ? ` · ${priv.team}` : ''}</p>}

      <h3 className="mb-2 mt-5 text-sm font-semibold">Messages with the panel</h3>
      <Thread messages={msgs} />
      {ready && <MessagePanel id={id} />}
      {priv && <MakePublic id={id} priv={priv} body={app.body} msgs={msgs} />}

      {app.stage === 'Clarification' && ready && (
        <div className="mt-4 rounded-xl bg-[var(--surface-2)] p-4">
          {!questions ? (
            <Button onClick={() => loadQuestions().catch(setErr)}>Answer the questions</Button>
          ) : (
            <div className="space-y-3">
              {questions.map((q, i) => (
                <div key={i}>
                  <div className="mb-1 text-sm">{i + 1}. {q}</div>
                  <textarea className="input min-h-20" value={answers[i] ?? ''} onChange={(e) => setAnswers({ ...answers, [i]: e.target.value })} />
                </div>
              ))}
              <textarea className="input" placeholder="Anything else (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
              <p className="text-xs muted">Your answers are encrypted to the curator panel and stored on Bulletin; sending them returns the application to the curators.</p>
              <Button busy={busy} onClick={sendAnswers}>Send answers</Button>
            </div>
          )}
        </div>
      )}
      <ErrorText error={err} />
    </Card>
  )
}

/** Share a private detail publicly, after submitting. Posted as a short applicant message holding the detail
 *  itself (see lib/disclose.ts), so it stays on chain with the application. Permanent. */
function MakePublic({ id, priv, body, msgs }: { id: number; priv: PrivateInfo; body: string; msgs: { fromPanel: boolean; at: number; cid: string }[] }) {
  const w = useWrite()
  const qc = useQueryClient()
  const shared = sharedOf(parseBody(body).shared, msgs)
  const left = SHARED_FIELDS.filter((f) => !shared.some((x) => x.field === f))
  const fromPriv: Record<SharedField, string> = { name: priv.name ?? '', country: priv.country ?? '', team: priv.team ?? '' }
  const [open, setOpen] = useState(false)
  const [field, setField] = useState<SharedField>(left[0] ?? 'name')
  const [value, setValue] = useState(fromPriv[left[0] ?? 'name'])
  const [sure, setSure] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  if (!left.length) return null
  const pick = (f: SharedField) => { setField(f); setValue(fromPriv[f]); setSure(false) }
  const send = async () => {
    setErr(null)
    try {
      await w.mutateAsync({ fn: 'messagePanel', args: [id, encodeDisclosure(field, value)] })
      setOpen(false); setSure(false)
      await qc.invalidateQueries()
    } catch (e) { setErr(e) }
  }
  if (!open) return <div className="mt-2"><Button kind="ghost" onClick={() => { pick(left[0]!); setOpen(true) }}>Make a detail public…</Button></div>
  const bytes = disclosureBytes(field, value)
  return (
    <div className="mt-3 space-y-2 rounded-xl bg-[var(--surface-2)] p-4">
      <div className="flex flex-wrap gap-2">
        {left.map((f) => <Button key={f} kind={f === field ? 'primary' : 'ghost'} onClick={() => pick(f)}>{SHARED_LABEL[f]}</Button>)}
      </div>
      <input className="input" value={value} onChange={(e) => { setValue(e.target.value); setSure(false) }} />
      <p className={`text-xs ${bytes > MAX_DISCLOSURE_BYTES ? 'text-[var(--critical)]' : 'muted'}`}>
        {bytes > MAX_DISCLOSURE_BYTES ? 'Too long to share after submitting; shorten it (about 80 characters at most).' : 'Shown on the public dashboard and this page. Your private copy stays as it is.'}
        {field === 'country' ? ' Think twice: your country can put you at risk under some governments or sanctions rules.' : ''}
      </p>
      <label className="flex items-center gap-2 text-sm text-[var(--warning)]">
        <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />
        I understand this is public forever and can't be made private again.
      </label>
      <div className="flex gap-2">
        <Button busy={w.isPending} disabled={!sure || !disclosureFits(field, value)} onClick={send}>Make it public</Button>
        <Button kind="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
      <ErrorText error={err} />
    </div>
  )
}

/** The applicant writes to the panel at any stage: a question, an update, a correction. */
function MessagePanel({ id }: { id: number }) {
  const acct = useAccount()!
  const { kp } = useMyKey()
  const w = useWrite()
  const qc = useQueryClient()
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const send = async () => {
    setErr(null); setBusy(true)
    try {
      const p = await fetchPanelKeys()
      const cid = await uploadSealed({ type: 'message', text: text.trim() } satisfies MessageDoc, { ...p.keys, [acct.h160]: pubKeyHex(kp!) })
      await w.mutateAsync({ fn: 'messagePanel', args: [id, cid] })
      setText(''); setOpen(false)
      await qc.invalidateQueries()
    } catch (e) { setErr(e) } finally { setBusy(false) }
  }
  if (!open) return <div className="mt-3"><Button kind="ghost" onClick={() => setOpen(true)}>Message the panel</Button></div>
  return (
    <div className="mt-3 space-y-2 rounded-xl bg-[var(--surface-2)] p-4">
      <textarea className="input min-h-24" placeholder="A question for the curators, an update on your work, or a correction to your proposal" value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} />
      <p className="text-xs muted">Encrypted to the curator panel (curators and observers) and stored on Bulletin. It doesn't change your application's stage; the panel replies by sending questions or updates the same way.</p>
      <div className="flex gap-2">
        <Button busy={busy} disabled={!text.trim()} onClick={send}>Send to the panel</Button>
        <Button kind="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
      <ErrorText error={err} />
    </div>
  )
}

function SubmitMilestone({ id, index, status, accepted, round }: { id: number; index: number; status: string; accepted: boolean; round: number }) {
  const acct = useAccount()!
  const { kp, ready } = useMyKey()
  const w = useWrite()
  const qc = useQueryClient()
  const [note, setNote] = useState('')
  const [linksText, setLinksText] = useState('')
  const [evidence, setEvidence] = useState('')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  if (!accepted || (status !== 'Pending' && status !== 'ChangesRequested')) return null
  const links = parseLinks(linksText)
  const sub = { note, links }
  const bytes = submissionBytes(sub)
  const bad = badLinks(links)
  const send = async () => {
    setErr(null); setBusy(true)
    try {
      if (evidence.trim()) {
        const p = await fetchPanelKeys()
        const cid = await uploadSealed({ type: 'evidence', milestone: index, round: round + 1, text: evidence.trim() } satisfies EvidenceDoc, { ...p.keys, [acct.h160]: pubKeyHex(kp!) })
        await w.mutateAsync({ fn: 'messagePanel', args: [id, cid] })
      }
      await w.mutateAsync({ fn: 'submitMilestone', args: [id, index, encodeSubmission(sub)] })
      setOpen(false); setNote(''); setLinksText(''); setEvidence('')
      await qc.invalidateQueries()
    } catch (e) { setErr(e) } finally { setBusy(false) }
  }
  if (!open) return <Button kind="ghost" onClick={() => setOpen(true)}>{status === 'ChangesRequested' ? 'Resubmit milestone' : 'Submit this milestone'}</Button>
  return (
    <div className="space-y-3 rounded-xl bg-[var(--surface-2)] p-4">
      <label className="block text-sm">
        <span className="font-medium">What you delivered</span> <span className="muted">(public)</span>
        <textarea className="input mt-1 min-h-20" placeholder="What is done, how the panel can check it, and anything left open" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <label className="block text-sm">
        <span className="font-medium">Links</span> <span className="muted">(public; one per line: release, repository, report, demo)</span>
        <textarea className="input mt-1 min-h-16 font-mono text-xs" placeholder="https://…" value={linksText} onChange={(e) => setLinksText(e.target.value)} />
      </label>
      <p className={`text-xs ${bytes > MAX_SUBMISSION_BYTES || bad.length ? 'text-[var(--critical)]' : 'muted'}`}>
        {bad.length ? `Links must start with https:// (check ${bad[0]}). ` : ''}
        {bytes > MAX_SUBMISSION_BYTES ? `Too long: ${bytes}/${MAX_SUBMISSION_BYTES} bytes. Shorten the note, or put details in the private evidence or a linked document.`
          : `${bytes}/${MAX_SUBMISSION_BYTES} bytes. Stored openly on chain so anyone can check what was delivered.`}
      </p>
      <label className="block text-sm">
        <span className="font-medium">Private evidence for the panel</span> <span className="muted">(optional; encrypted to you and the panel)</span>
        <textarea className="input mt-1 min-h-16" placeholder="Access to unreleased code, test credentials for a demo, draft audit results…" value={evidence} onChange={(e) => setEvidence(e.target.value)} maxLength={4000} disabled={!ready} />
        {!ready && <span className="text-xs muted">Set up your encryption key above to add private evidence.</span>}
      </label>
      <div className="flex gap-2">
        <Button busy={busy} disabled={!submissionFits(sub)} onClick={send}>{evidence.trim() ? 'Submit (2 signatures)' : 'Submit'}</Button>
        <Button kind="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
      <ErrorText error={err} />
    </div>
  )
}

