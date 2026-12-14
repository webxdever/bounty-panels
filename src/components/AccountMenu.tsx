// The signed-in account: a header button that opens a panel with the full address and a copy
// button, so a person can send it to the panel (or the setup admin) to be added as a curator.
import { useEffect, useRef, useState } from 'react'
import { useAccount, signOut } from '../lib/signer'
import { short, type Role } from '../lib/bounty'

/** Full address, selectable in one click, with a copy button (clipboard can be blocked inside the host). */
export function AddressBox({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null)
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setCopied('ok') } catch { setCopied('fail') }
    setTimeout(() => setCopied(null), 2000)
  }
  return (
    <div>
      <div className="label mb-1">{label}</div>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 select-all break-all rounded-lg bg-[var(--surface-2)] px-2 py-1.5 text-xs">{value}</code>
        <button className="shrink-0 rounded-lg border border-[var(--line)] px-2 py-1.5 text-xs hover:border-[var(--accent)]" onClick={copy}>
          {copied === 'ok' ? '✓ Copied' : copied === 'fail' ? 'Select & copy' : 'Copy'}
        </button>
      </div>
    </div>
  )
}

export function roleText(role: Role | null) {
  if (!role) return ''
  if (role.curator) return 'Curator'
  if (role.observer) return 'Observer (read-only)'
  return 'Not on the panel'
}

export default function AccountMenu({ role }: { role: Role | null }) {
  const acct = useAccount()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  if (!acct) return null
  return (
    <div className="relative" ref={box}>
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className="flex items-center gap-2 rounded-lg border border-[var(--line)] px-2.5 py-1.5 hover:border-[var(--accent)]">
        <span className="h-2 w-2 rounded-full bg-[var(--good)]" aria-hidden />
        <code className="text-xs">{short(acct.h160)}</code>
        <span className="text-xs muted">▾</span>
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-2 w-[22rem] max-w-[90vw] space-y-3 rounded-xl border border-[var(--line)] bg-[var(--surface-1)] p-4 shadow-xl">
          <div className="flex items-center justify-between">
            <span className="font-medium">Your account</span>
            <span className="text-xs muted">{roleText(role)}</span>
          </div>
          <AddressBox label="Address (your app account on every bounty panel)" value={acct.h160} />
          <AddressBox label="Substrate address" value={acct.ss58} />
          <p className="text-xs muted">This account is specific to this app: it is not the same address as your main Polkadot account.</p>
          <button className="text-sm muted hover:text-[var(--text-primary)]" onClick={() => { setOpen(false); signOut() }}>Sign out</button>
        </div>
      )}
    </div>
  )
}
