// For an approved milestone: prepare the bounty-chain calls the curator multisig signs to pay it, and spot
// the resulting child bounty by its tag so it links to the milestone without anyone typing a reference.
import { useState } from 'react'
import { useKsmBounty, toDot, fmtDot, childRef, subsquareChildUrl } from '../lib/kusama'
import { useController, type Milestone } from '../lib/bounty'
import { verifyController } from '../lib/panels'
import { prepareFund, prepareAward, payoutTag, parsePayoutTag, type PreparedKsmCall } from '../lib/payout'
import { ACTIVE, CONTRACT } from '../config'
import { AddressBox } from './AccountMenu'
import { Button, ErrorText, StatusChip } from './ui'
import { Ext, childStatus } from './funds'

export function PayoutAssistant({ appId, index, m, appTitle, payoutAddress, onLink }: {
  appId: number; index: number; m: Milestone; appTitle: string; payoutAddress?: string; onLink: (ref: string) => void
}) {
  const K = ACTIVE.bounty
  const ksm = useKsmBounty().data
  const ctrl = useController().data
  const tag = payoutTag(CONTRACT as string, appId, index)
  const child = ksm?.children.find((c) => { const t = parsePayoutTag(c.title, CONTRACT as string); return t?.app === appId && t.milestone === index })
  const suggested = ksm?.priceUsd ? Math.round((Number(m.amount) / ksm.priceUsd) * 100) / 100 : 0
  const [amount, setAmount] = useState('')
  const [title, setTitle] = useState(`${m.title} · ${appTitle}`.slice(0, 180))
  const [to, setTo] = useState(payoutAddress ?? '')
  const [prep, setPrep] = useState<PreparedKsmCall | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)

  if (K.pallet !== 'multiAssetBounties') return <p className="text-xs muted">The payout assistant supports multi-asset bounties; record the payment below.</p>
  if (!ksm || !ctrl) return <p className="text-xs muted">Reading {K.net.chain}…</p>
  if (!ksm.curator) return <p className="text-xs muted">The bounty has no curator on {K.net.chain}, so nobody can pay from it right now.</p>
  const curator = ksm.curator
  const v = verifyController(ctrl.account, ksm, { network: K.network, pallet: K.pallet, bountyId: K.id })
  // who dispatches on the bounty chain: the controller if it is the curator or its proxy; otherwise (demo) the curator's Any proxy
  const origin = v.state === 'curator' ? curator
    : v.state === 'proxy' ? ksm.curatorProxies.find((p) => verifyController(ctrl.account, { ...ksm, curatorProxies: [p] }, { network: K.network, pallet: K.pallet, bountyId: K.id }).state === 'proxy')!.delegate
    : ksm.curatorProxies.find((p) => p.type === 'Any')?.delegate ?? curator
  const units = amount || (suggested ? String(suggested) : '')
  const planck = (() => { try { return BigInt(Math.round(Number(units) * 10 ** ksm.asset.decimals)) } catch { return 0n } })()

  async function run(fn: () => Promise<PreparedKsmCall>) {
    setErr(null); setPrep(null); setBusy(true)
    try { setPrep(await fn()) } catch (e) { setErr(e) } finally { setBusy(false) }
  }

  return (
    <div className="space-y-3 rounded-lg border border-[var(--line)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">Pay on {K.net.chain}</span>
        {child ? (
          <span className="text-xs">
            <Ext href={subsquareChildUrl(child.index)}>child bounty #{child.index}</Ext> · {fmtDot(child.value, 2)} · <StatusChip status={childStatus(child).status}>{childStatus(child).label}</StatusChip>
          </span>
        ) : <span className="text-xs muted">no child bounty for this milestone yet</span>}
      </div>

      {!child && (
        <div className="space-y-2">
          <div className="text-xs muted">Step 1: the multisig funds a child bounty for this milestone.</div>
          <div className="flex flex-wrap gap-2">
            <label className="text-xs">Amount ({ksm.asset.symbol})<input className="input w-36" value={units} onChange={(e) => setAmount(e.target.value)} /></label>
            <label className="min-w-[14rem] flex-1 text-xs">Title<input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          </div>
          <p className="text-xs muted">
            {ksm.priceUsd ? `$${Number(m.amount).toLocaleString('en-US')} at $${ksm.priceUsd.toLocaleString('en-US', { maximumFractionDigits: 4 })} per ${ksm.asset.symbol} ≈ ${suggested} ${ksm.asset.symbol}. ` : ''}
            The tag <code>{tag}</code> is added to the title so this milestone links to the payment by itself.
          </p>
          <Button busy={busy} disabled={planck <= 0n} onClick={() => run(() => prepareFund(K, { value: planck, title: `${title} ${tag}`, curator, origin }))}>Prepare the funding call</Button>
        </div>
      )}

      {child && child.status === 'Active' && !child.beneficiary && (
        <div className="space-y-2">
          <div className="text-xs muted">Step 2: award it to the applicant; the payment goes out right away.</div>
          <input className="input font-mono text-xs" placeholder={`applicant's address on ${K.net.chain}`} value={to} onChange={(e) => setTo(e.target.value)} />
          {payoutAddress && <p className="text-xs muted">Pre-filled from the application's payout address.</p>}
          <Button busy={busy} disabled={!to.trim()} onClick={() => run(() => prepareAward(K, { child: child.index, beneficiary: to.trim(), curator, origin }))}>Prepare the award call</Button>
        </div>
      )}

      {child && (child.status === 'Paid' || child.beneficiary) && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span>{child.status === 'Paid' ? `Paid ${toDot(child.value).toLocaleString('en-US')} ${ksm.asset.symbol}.` : 'Awarded; payment in progress.'}</span>
          <Button kind="good" onClick={() => onLink(childRef(child.index))}>Use child bounty #{child.index} as the payout record</Button>
        </div>
      )}

      {prep && (
        <div className="space-y-2 rounded-lg bg-[var(--surface-2)] p-3 text-sm">
          {prep.ok ? <StatusChip status="good">Dry run on {K.net.chain}: succeeds</StatusChip> : <StatusChip status="critical">Dry run fails: {prep.error}</StatusChip>}
          {prep.step === 'fund' && prep.nextChild != null && <p className="text-xs muted">It will create child bounty #{prep.nextChild}.</p>}
          <AddressBox label={`Call data, dispatched by ${prep.origin.slice(0, 8)}…${origin !== curator ? ' through the curator proxy' : ''}`} value={prep.callData} />
          <AddressBox label="Call hash" value={prep.callHash} />
          <p className="text-xs muted">
            Signers: in <Ext href={K.net.multix}>Multix</Ext> (or Polkadot.js Apps on {K.net.chain}), start a new transaction from this call data as
            the multisig; the others approve until the threshold executes it.
            {v.state === 'mismatch' && ' This panel\'s controller is a devnet stand-in, so the dry run uses the curator\'s own proxy account.'}
          </p>
        </div>
      )}
      <ErrorText error={err} />
    </div>
  )
}
