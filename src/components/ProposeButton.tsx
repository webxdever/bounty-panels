// A button that opens a ballot after asking the proposer why. The reason is stored on chain with the ballot and
// shown to every curator, observer and visitor next to the question.
import { useState } from 'react'
import { Button } from './ui'

export function ProposeButton({ label, onPropose, busy, required, placeholder, kind, disabled }: {
  label: string
  onPropose: (reason: string) => void
  busy?: boolean
  /** Panel and rule changes must say why; application ballots may skip it. */
  required?: boolean
  placeholder?: string
  kind?: 'ghost' | 'good'
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  if (!open) return <Button kind={kind} busy={busy} disabled={disabled} onClick={() => setOpen(true)}>{label}</Button>
  const ok = !required || reason.trim().length > 0
  return (
    <div className="w-full max-w-xl space-y-2 rounded-xl border border-[var(--line)] p-3">
      <label className="block text-xs">
        <span className="label">Why? {required ? '(required)' : '(optional)'}</span>
        <textarea className="input mt-1 min-h-16 text-sm" maxLength={600} value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder={placeholder ?? 'One or two sentences every curator and visitor will see next to this vote'} />
      </label>
      <div className="flex gap-2">
        <Button busy={busy} disabled={!ok || disabled} onClick={() => onPropose(reason.trim())}>Open the vote</Button>
        <Button kind="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </div>
  )
}
