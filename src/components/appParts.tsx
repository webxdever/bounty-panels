import { useQuery } from '@tanstack/react-query'
import { PayoutRef } from './funds'
import { accountUrl } from '../lib/kusama'
import { ACTIVE } from '../config'
import { sharedOf, isDisclosure, parseDisclosure, SHARED_LABEL, type Shared, type SharedField } from '../lib/disclose'
import { useMessages, ACTION_LABEL, fmtDate, fmtDateTime, fmtUsd, type Application, type HistoryEntry, type Message, type Milestone } from '../lib/bounty'
import { fetchSealed, type QuestionsDoc, type AnswersDoc, type MessageDoc, type EvidenceDoc } from '../lib/panel'
import { parseSubmission } from '../lib/submission'
import { useAccount } from '../lib/signer'
import { gatewayUrl } from '../lib/storage'
import { useMyKey } from './KeySetup'
import { milestoneStatus, StatusChip, useNow, Empty } from './ui'
import type { ReactNode } from 'react'

export interface ProposalBody { problem?: string; approach?: string; team?: string; links?: string[]; payoutAddress?: string; shared?: Shared }
export function parseBody(body: string): ProposalBody {
  try { return JSON.parse(body) as ProposalBody } catch { return { approach: body } }
}

export function ProposalDetails({ app }: { app: Application }) {
  const b = parseBody(app.body)
  const msgs = useMessages(app.id).data ?? []
  const shared = sharedOf(b.shared, msgs)
  const sec = (title: string, text?: string) => text ? (
    <div><div className="label mb-1">{title}</div><p className="whitespace-pre-wrap text-sm leading-relaxed">{text}</p></div>
  ) : null
  return (
    <div className="space-y-4">
      {shared.length > 0 && (
        <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)] p-3">
          <div className="label mb-1">Shared publicly by the applicant</div>
          <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            {shared.map((x) => (
              <div key={x.field} className="contents">
                <dt className="muted">{SHARED_LABEL[x.field]}</dt>
                <dd className="whitespace-pre-wrap break-words">{x.value}{x.at ? <span className="text-xs muted"> · shared {fmtDate(x.at)}</span> : null}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      {sec('Summary', app.summary)}
      {sec('Problem', b.problem)}
      {sec('Approach', b.approach)}
      {sec('Team (public description)', b.team)}
      {b.payoutAddress && (
        <div><div className="label mb-1">Payout address on {ACTIVE.bounty.net.chain}</div>
          <a className="break-all font-mono text-xs text-[var(--accent)] hover:underline" href={accountUrl(b.payoutAddress)} target="_blank" rel="noreferrer">{b.payoutAddress}</a>
          <p className="text-xs muted">Milestone payments go here; anyone can check them on chain.</p>
        </div>
      )}
      {b.links?.length ? (
        <div><div className="label mb-1">Links</div>
          <ul className="list-disc pl-5 text-sm">{b.links.map((l) => <li key={l}><a className="text-[var(--accent)] hover:underline" href={l} target="_blank" rel="noreferrer">{l}</a></li>)}</ul>
        </div>
      ) : null}
    </div>
  )
}

export function MilestoneList({ milestones, actions }: { milestones: Milestone[]; actions?: (m: Milestone, i: number) => ReactNode }) {
  const now = useNow(60_000)
  if (!milestones.length) return <Empty>No milestones.</Empty>
  const total = milestones.reduce((t, m) => t + Number(m.amount), 0)
  return (
    <div className="space-y-2">
      {milestones.map((m, i) => {
        const s = milestoneStatus(m.status, m.due, now)
        return (
          <div key={i} className="rounded-xl border border-[var(--line)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <span className="grid h-7 w-7 place-items-center rounded-full bg-[var(--surface-2)] text-xs tabular-nums">{i + 1}</span>
                <div>
                  <div className="text-sm font-medium">{m.title}</div>
                  <div className="text-xs muted">due {fmtDate(m.due)} · {fmtUsd(m.amount)} ({total ? Math.round((Number(m.amount) / total) * 100) : 0}%)</div>
                </div>
              </div>
              <StatusChip status={s.status}>{s.label}</StatusChip>
            </div>
            {m.deliverable && <Delivered text={m.deliverable} round={m.round} />}
            {m.paymentRef && <div className="mt-1 break-words text-xs muted"><PayoutRef text={m.paymentRef} /></div>}
            {actions && <div className="mt-2">{actions(m, i)}</div>}
          </div>
        )
      })}
    </div>
  )
}

/** A milestone's public submission: its note and links (older submissions are one line of text). */
function Delivered({ text, round }: { text: string; round: number }) {
  const s = parseSubmission(text)
  return (
    <div className="mt-2 rounded-lg bg-[var(--surface-2)] p-2 text-xs">
      <div className="muted">Submitted{round > 1 ? ` (round ${round})` : ''}</div>
      {s.note && <p className="mt-1 whitespace-pre-wrap break-words"><Linkish text={s.note} /></p>}
      {!!s.links.length && (
        <ul className="mt-1 space-y-0.5">
          {s.links.map((l) => <li key={l} className="break-all"><a className="text-[var(--accent)] hover:underline" href={l} target="_blank" rel="noreferrer noopener">{l}</a></li>)}
        </ul>
      )}
    </div>
  )
}

function Linkish({ text }: { text: string }) {
  return /^https?:\/\//.test(text) ? <a className="text-[var(--accent)] hover:underline" href={text} target="_blank" rel="noreferrer">{text}</a> : <span>{text}</span>
}

export function HistoryList({ history }: { history: HistoryEntry[] }) {
  return (
    <ol className="relative space-y-3 border-l border-[var(--line)] pl-4">
      {[...history].reverse().map((h, i) => (
        <li key={i} className="relative">
          <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-[var(--accent)] ring-4 ring-[var(--surface-1)]" />
          <div className="text-sm">{ACTION_LABEL[h.action]}{h.action.startsWith('Milestone') ? ` (milestone ${h.milestone + 1})` : ''}</div>
          <div className="text-xs muted">{fmtDateTime(h.at)}</div>
        </li>
      ))}
    </ol>
  )
}

/** One encrypted thread entry (question bundle or answers), fetched from Bulletin and decrypted. */
export function ThreadEntry({ msg }: { msg: Message }) {
  const acct = useAccount()
  const { kp } = useMyKey()
  const disclosure = isDisclosure(msg) ? parseDisclosure(msg.cid) : null
  const q = useQuery({
    queryKey: ['sealed', msg.cid, acct?.h160],
    queryFn: () => fetchSealed<QuestionsDoc | AnswersDoc | MessageDoc | EvidenceDoc>(msg.cid, acct!.h160, kp!),
    enabled: !!acct && !!kp && !isDisclosure(msg),
    staleTime: Infinity,
  })
  if (isDisclosure(msg)) return (
    <div className="ml-8 rounded-xl border border-dashed border-[var(--line)] p-3">
      <div className="mb-1 flex justify-between text-xs muted"><span>📢 The applicant made this public</span><span>{fmtDateTime(msg.at)}</span></div>
      <p className="text-sm">{Object.entries(disclosure ?? {}).map(([k, v]) => `${SHARED_LABEL[k as SharedField]}: ${v}`).join(' · ') || 'Unreadable disclosure.'}</p>
    </div>
  )
  return (
    <div className={`rounded-xl border p-3 ${msg.fromPanel ? 'border-[var(--line)] bg-[var(--surface-2)]' : 'ml-8 border-[var(--accent)]/40'}`}>
      <div className="mb-1 flex justify-between text-xs muted">
        <span>{msg.fromPanel ? '🗳 The curator panel (sent by vote)' : q.data?.type === 'message' ? '✉ Message from the applicant' : q.data?.type === 'evidence' ? `🔒 Private evidence for milestone ${q.data.milestone + 1}${q.data.round > 1 ? ` (round ${q.data.round})` : ''}` : q.data?.type === 'answers' ? '✍ The applicant’s answers' : '✍ Applicant'}</span>
        <span>{fmtDateTime(msg.at)}</span>
      </div>
      {!acct || !kp ? <p className="text-sm muted">🔒 Encrypted. Sign in with your key to read.</p>
        : q.isLoading ? <p className="text-sm muted">Decrypting…</p>
        : q.error ? <p className="text-sm text-[var(--critical)]">{String(q.error)} <a className="underline" href={gatewayUrl(msg.cid)} target="_blank" rel="noreferrer">raw</a></p>
        : !q.data ? <p className="text-sm muted">🔒 Not addressed to your key.</p>
        : q.data.type === 'questions' ? (
          <div className="text-sm">
            {q.data.intro && <p className="mb-2 whitespace-pre-wrap">{q.data.intro}</p>}
            <ol className="list-decimal space-y-1 pl-5">{q.data.questions.map((x, i) => <li key={i} className="whitespace-pre-wrap">{x}</li>)}</ol>
          </div>
        ) : q.data.type === 'message' || q.data.type === 'evidence' ? (
          <p className="whitespace-pre-wrap text-sm">{q.data.text}</p>
        ) : (
          <div className="space-y-2 text-sm">
            {q.data.answers.map((x, i) => (
              <div key={i}><div className="muted">Q{i + 1}. {x.q}</div><div className="whitespace-pre-wrap">{x.a}</div></div>
            ))}
            {q.data.note && <p className="whitespace-pre-wrap muted">{q.data.note}</p>}
          </div>
        )}
    </div>
  )
}

export function Thread({ messages }: { messages: Message[] }) {
  if (!messages.length) return <Empty>No messages yet.</Empty>
  return <div className="space-y-2">{messages.map((m, i) => <ThreadEntry key={i} msg={m} />)}</div>
}
