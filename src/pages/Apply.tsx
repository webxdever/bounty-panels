// Application form. Public fields go on chain in the clear; name/contact/team are encrypted to the
// curator panel (and the applicant) so the public dashboard never shows who applied.
import { useState } from 'react'
import { useNavigate } from '../components/links'
import { ss58ToBytes } from '../lib/multisig'
import { ACTIVE } from '../config'
import { useQueryClient } from '@tanstack/react-query'
import { bytesToHex } from 'viem'
import { useAccount, signIn } from '../lib/signer'
import { useWrite, fmtUsd } from '../lib/bounty'
import { read } from '../lib/chain'
import { fetchPanelKeys } from '../lib/panel'
import { seal, pubKeyHex } from '../lib/crypto'
import { KeySetup, useMyKey } from '../components/KeySetup'
import { Button, Card, ErrorText } from '../components/ui'
import { SHARED_LABEL, type SharedField } from '../lib/disclose'

interface MsDraft { title: string; due: string; amount: string }
const CATEGORIES = ['privacy', 'cryptography', 'identity', 'infrastructure', 'research', 'tooling', 'other']

export default function Apply() {
  const acct = useAccount()
  const { kp, ready } = useMyKey()
  const w = useWrite()
  const qc = useQueryClient()
  const nav = useNavigate()
  const [f, setF] = useState({ title: '', category: 'privacy', summary: '', problem: '', approach: '', team: '', links: '', name: '', contact: '', privateTeam: '', privateNotes: '', payout: '', country: '' })
  const [ms, setMs] = useState<MsDraft[]>([{ title: '', due: '', amount: '' }])
  const [pub, setPub] = useState<Record<SharedField, boolean>>({ name: false, country: false, team: false })
  const sharedValues: Record<SharedField, string> = { name: f.name.trim(), country: f.country.trim(), team: f.privateTeam.trim() }
  const shared = Object.fromEntries((Object.keys(pub) as SharedField[]).filter((k) => pub[k] && sharedValues[k]).map((k) => [k, sharedValues[k]]))
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const total = ms.reduce((t, m) => t + (Number(m.amount) || 0), 0)
  const body = JSON.stringify({ problem: f.problem, approach: f.approach, team: f.team, links: f.links.split(/\s+/).filter(Boolean), payoutAddress: f.payout.trim() || undefined, shared: Object.keys(shared).length ? shared : undefined })
  const payoutOk = (() => { try { ss58ToBytes(f.payout.trim()); return true } catch { return false } })()
  const valid = f.title && f.summary && f.name && f.contact && f.country.trim() && payoutOk && ms.every((m) => m.title && m.due && Number(m.amount) > 0) && body.length <= 8000

  const submit = async () => {
    setErr(null); setBusy(true)
    try {
      const p = await fetchPanelKeys()
      const priv = seal({ name: f.name, contact: f.contact, country: f.country.trim(), team: f.privateTeam, notes: f.privateNotes }, { ...p.keys, [acct!.h160]: pubKeyHex(kp!) })
      const milestones = ms.map((m) => ({ title: m.title, due: BigInt(Math.floor(new Date(m.due).getTime() / 1000)), amount: BigInt(m.amount) }))
      await w.mutateAsync({ fn: 'submitApplication', args: [f.title, f.category, f.summary, body, bytesToHex(priv), BigInt(total), milestones] })
      const count = Number(await read('applicationCount'))
      await qc.invalidateQueries()
      nav(`/app/${count}`)
    } catch (e) { setErr(e) } finally { setBusy(false) }
  }

  if (!acct) {
    return (
      <Card className="mx-auto max-w-xl text-center">
        <h1 className="text-xl font-semibold">Apply for the bounty</h1>
        <p className="mt-2 text-sm muted">Sign in with the Polkadot App to apply. Your identity stays between you and the curators.</p>
        <Button className="mt-4" onClick={() => signIn().catch(setErr)}>Sign in</Button>
        <ErrorText error={err} />
      </Card>
    )
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold">Apply for the bounty</h1>
        <p className="mt-1 text-sm muted">The proposal and milestones are public. Your name, contact, country and private team details are encrypted so only the curators (and you) can read them, unless you choose to share some of them publicly.</p>
      </div>
      <KeySetup reason="You need a key to receive the curators' questions and read your own private details." />

      <Card className="space-y-4">
        <h2 className="font-semibold">Public proposal</h2>
        <Field label="Title"><input className="input" maxLength={120} value={f.title} onChange={set('title')} /></Field>
        <Field label="Category">
          <select className="input" value={f.category} onChange={set('category')}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
        </Field>
        <Field label="Summary (one paragraph)"><textarea className="input min-h-20" maxLength={600} value={f.summary} onChange={set('summary')} /></Field>
        <Field label="Problem"><textarea className="input min-h-24" value={f.problem} onChange={set('problem')} /></Field>
        <Field label="Approach"><textarea className="input min-h-32" value={f.approach} onChange={set('approach')} /></Field>
        <Field label="Team (public description, no names needed)"><textarea className="input" value={f.team} onChange={set('team')} /></Field>
        <Field label="Links (space separated)"><input className="input" value={f.links} onChange={set('links')} /></Field>
        <Field label={`Payout address on ${ACTIVE.bounty.net.chain} (public: milestone payments go here, so anyone can check them)`}>
          <input className="input font-mono text-sm" value={f.payout} onChange={set('payout')} placeholder="SS58 address" />
          {f.payout.trim() && !payoutOk && <span className="mt-1 block text-xs text-[var(--critical)]">That isn't a valid address.</span>}
        </Field>
        <p className={`text-xs ${body.length > 8000 ? 'text-[var(--critical)]' : 'muted'}`}>{body.length}/8000 characters</p>
      </Card>

      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Milestones</h2>
          <span className="text-sm">Total request: <b className="tabular-nums">{fmtUsd(total)}</b></span>
        </div>
        {ms.map((m, i) => (
          <div key={i} className="grid grid-cols-12 items-end gap-2">
            <div className="col-span-12 md:col-span-6"><Field label={`Milestone ${i + 1}`}><input className="input" value={m.title} onChange={(e) => setMs(ms.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} /></Field></div>
            <div className="col-span-5 md:col-span-3"><Field label="Due"><input type="date" className="input" value={m.due} onChange={(e) => setMs(ms.map((x, j) => (j === i ? { ...x, due: e.target.value } : x)))} /></Field></div>
            <div className="col-span-5 md:col-span-2"><Field label="USD"><input inputMode="numeric" className="input" value={m.amount} onChange={(e) => setMs(ms.map((x, j) => (j === i ? { ...x, amount: e.target.value.replace(/\D/g, '') } : x)))} /></Field></div>
            <button className="col-span-2 pb-2 text-sm muted md:col-span-1" disabled={ms.length === 1} onClick={() => setMs(ms.filter((_, j) => j !== i))}>✕</button>
          </div>
        ))}
        {ms.length < 12 && <Button kind="ghost" onClick={() => setMs([...ms, { title: '', due: '', amount: '' }])}>+ Add milestone</Button>}
      </Card>

      <Card className="space-y-4">
        <h2 className="font-semibold">🔒 Private to the curators</h2>
        <p className="-mt-2 text-sm muted">Curators and observers always see these. You can also share your name, country or team publicly: shared details show on the public dashboard and are <b>public forever</b>. They can't be made private again.</p>
        <Field label="Your name (or a handle)"><input className="input" value={f.name} onChange={set('name')} /></Field>
        <ShareToggle field="name" on={pub.name} set={(v) => setPub({ ...pub, name: v })} />
        <Field label="Contact (email, Matrix, Signal…)"><input className="input" value={f.contact} onChange={set('contact')} /></Field>
        <Field label="Country of residence"><input className="input" value={f.country} onChange={set('country')} autoComplete="country-name" /></Field>
        <ShareToggle field="country" on={pub.country} set={(v) => setPub({ ...pub, country: v })} warn="Think twice: your country can put you at risk under some governments or sanctions rules." />
        <Field label="Team members"><textarea className="input" value={f.privateTeam} onChange={set('privateTeam')} /></Field>
        <ShareToggle field="team" on={pub.team} set={(v) => setPub({ ...pub, team: v })} />
        <Field label="Anything else the curators should know"><textarea className="input" value={f.privateNotes} onChange={set('privateNotes')} /></Field>
      </Card>

      <div className="flex items-center gap-3">
        <Button busy={busy} disabled={!valid || !ready} onClick={submit}>Submit application</Button>
        {!ready && <span className="text-sm muted">Set up your key first.</span>}
      </div>
      <ErrorText error={err} />
    </div>
  )
}

function ShareToggle({ field, on, set, warn }: { field: SharedField; on: boolean; set: (v: boolean) => void; warn?: string }) {
  return (
    <div className="-mt-2">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
        Show my {SHARED_LABEL[field].toLowerCase()} publicly
      </label>
      {on && <p className="mt-1 text-xs text-[var(--warning)]">Public forever: anyone can see it, and it can't be made private again.{warn ? ` ${warn}` : ''}</p>}
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block"><span className="label mb-1 block">{label}</span>{children}</label>
}
