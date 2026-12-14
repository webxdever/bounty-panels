import { useMemo, useState } from 'react'
import { HashRouter, Navigate, NavLink as RNavLink, Route, Routes, useLocation, useParams } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useAccount, useSignerState, signIn, insideHost } from './lib/signer'
import { useRole, short } from './lib/bounty'
import { usePanelInfo, usePanelSummary } from './lib/panels'
import { useStanding, EndorsementBanner } from './components/Endorsement'
import { APP_NAME, DOT_DOMAIN, KNOWN_PANELS, setActivePanel, ACTIVE, bountyConfig, bountyLabel } from './config'
import { KeyProvider } from './components/KeySetup'
import { NavLink } from './components/links'
import AccountMenu from './components/AccountMenu'
import Home from './pages/Home'
import Dashboard from './pages/Dashboard'
import ApplicationPage from './pages/ApplicationPage'
import Apply from './pages/Apply'
import Mine from './pages/Mine'
import Curator from './pages/Curator'
import CuratorApp from './pages/CuratorApp'
import Governance from './pages/Governance'
import Funds from './pages/Funds'
import { NoticeBoard } from './components/Notices'

export default function App() {
  return (
    <HashRouter>
      <Routes>
        <Route path="/" element={<Shell><Home /></Shell>} />
        <Route path="/b/:panel/*" element={<BountyLayout />} />
        {/* links from before there were several bounties: open them on the first panel */}
        <Route path="*" element={<Legacy />} />
      </Routes>
    </HashRouter>
  )
}

function Legacy() {
  const loc = useLocation()
  return KNOWN_PANELS[0] ? <Navigate to={`/b/${KNOWN_PANELS[0]}${loc.pathname === '/governance' ? '/curator/governance' : loc.pathname}`} replace /> : <Navigate to="/" replace />
}

/** Pages outside any panel (the bounty list). */
function Shell({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Header />
      <main className="mx-auto max-w-6xl px-5 py-6">{children}</main>
      <footer className="mx-auto max-w-6xl px-5 pb-10 text-xs muted">{DOT_DOMAIN}.dot · Paseo devnet Asset Hub · Test tokens have no value; data may reset.</footer>
    </>
  )
}

const caches = new Map<string, QueryClient>()
const cacheFor = (panel: string) => {
  let c = caches.get(panel)
  if (!c) { c = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 5_000 } } }); caches.set(panel, c) }
  return c
}

/** One bounty's panel: every page below reads this panel's contract, with its own query cache. */
function BountyLayout() {
  const panel = (useParams().panel ?? '').toLowerCase() as `0x${string}`
  const valid = /^0x[0-9a-f]{40}$/.test(panel)
  const info = usePanelInfo(valid ? panel : undefined)
  const qc = useMemo(() => cacheFor(panel), [panel])
  if (!valid) return <Shell><p className="muted">That isn't a panel address.</p></Shell>
  if (info.isLoading) return <Shell><p className="muted">Opening the panel…</p></Shell>
  if (!info.data) return <Shell><p className="text-[var(--critical)]">No bounty panel at {panel}.</p></Shell>
  setActivePanel(panel, info.data.name, info.data.target) // before any page below renders
  return (
    <QueryClientProvider client={qc}>
      <KeyProvider key={panel}>
        <Header inPanel />
        <main className="mx-auto max-w-6xl px-5 py-6">
          <PanelBanner panel={panel} />
          <Routes>
            <Route index element={<Dashboard />} />
            <Route path="app/:id" element={<ApplicationPage />} />
            <Route path="funds" element={<Funds />} />
            <Route path="notices" element={<div className="space-y-4"><h1 className="text-2xl font-semibold">Notices</h1><NoticeBoard /></div>} />
            <Route path="apply" element={<Apply />} />
            <Route path="mine" element={<Mine />} />
            <Route path="curator" element={<Curator />} />
            <Route path="curator/app/:id" element={<CuratorApp />} />
            <Route path="curator/governance" element={<Governance />} />
            <Route path="governance" element={<Navigate to={`/b/${panel}/curator/governance`} replace />} />
          </Routes>
        </main>
        <footer className="mx-auto max-w-6xl px-5 pb-10 text-xs muted">
          {DOT_DOMAIN}.dot · {bountyLabel(bountyConfig(info.data.target))} · panel {short(panel)} on Paseo devnet Asset Hub · Test tokens have no value; data may reset.
        </footer>
      </KeyProvider>
    </QueryClientProvider>
  )
}

/** Every page of an unendorsed panel says so (and why). */
function PanelBanner({ panel }: { panel: `0x${string}` }) {
  const s = usePanelSummary(panel)
  const { standing } = useStanding(panel, { controllerAccount: s.data?.controllerAccount, curators: s.data?.curatorList }, { network: ACTIVE.bounty.network, pallet: ACTIVE.bounty.pallet, bountyId: ACTIVE.bounty.id })
  return <EndorsementBanner standing={standing} />
}

function Header({ inPanel = false }: { inPanel?: boolean }) {
  const state = useSignerState()
  const acct = useAccount()
  const [err, setErr] = useState<string | null>(null)
  const link = ({ isActive }: { isActive: boolean }) =>
    `rounded-lg px-3 py-1.5 text-sm ${isActive ? 'bg-[var(--surface-2)] text-[var(--text-primary)]' : 'muted hover:text-[var(--text-primary)]'}`
  return (
    <header className="border-b border-[var(--line)] bg-[var(--surface-1)]">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-5 py-3">
        <RNavLink to="/" className="mr-1 flex items-center gap-2 font-semibold">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-[var(--accent)] font-mono text-sm text-white">Ξ</span>
          <span>{inPanel ? '' : APP_NAME}</span>
        </RNavLink>
        {inPanel && <span className="mr-2 font-semibold">{ACTIVE.name}</span>}
        {inPanel ? <PanelNav link={link} /> : null}
        <div className="ml-auto flex items-center gap-2 text-sm">
          {inPanel ? <PanelRole /> : acct ? <AccountMenu role={null} /> : null}
          {!acct && (
            <button className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-white" disabled={state.status === 'connecting'}
              onClick={() => { setErr(null); signIn().catch((e) => setErr(e instanceof Error ? e.message : String(e))) }}>
              {state.status === 'connecting' ? 'Connecting…' : insideHost ? 'Sign in' : 'Sign in (local dev account)'}
            </button>
          )}
        </div>
        {err && <p className="w-full text-xs text-[var(--critical)]">{err}</p>}
      </div>
    </header>
  )
}

function PanelNav({ link }: { link: (a: { isActive: boolean }) => string }) {
  const acct = useAccount()
  const role = useRole(acct?.h160)
  return (
    <nav className="flex flex-wrap gap-1">
      <RNavLink to="/" end className={link}>All bounties</RNavLink>
      <NavLink to="/" end className={link}>Dashboard</NavLink>
      <NavLink to="/funds" className={link}>Funds</NavLink>
      <NavLink to="/notices" className={link}>Notices</NavLink>
      <NavLink to="/apply" className={link}>Apply</NavLink>
      {acct && <NavLink to="/mine" className={link}>My applications</NavLink>}
      {role.panel && <NavLink to="/curator" end className={link}>Curator workspace</NavLink>}
      <NavLink to="/curator/governance" className={link}>Governance</NavLink>
    </nav>
  )
}

function PanelRole() {
  const acct = useAccount()
  const role = useRole(acct?.h160)
  if (!acct) return null
  return (
    <>
      {role.curator && <span className="rounded-full bg-[var(--accent)]/20 px-2 py-0.5 text-xs text-[var(--accent)]">Curator</span>}
      {role.observer && !role.curator && <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-xs muted">Observer (read-only)</span>}
      <AccountMenu role={role} />
    </>
  )
}
