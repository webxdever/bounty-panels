// Every finished ballot, newest first, in a section that starts collapsed. Opening it loads the vote
// cards (each decrypts its own tally for panel members), ten at a time.
import { useState } from 'react'
import type { AppSummary, Ballot } from '../lib/bounty'
import { Collapsible, Empty } from './ui'
import { VotePanel } from './VotePanel'

type Filter = 'all' | 'applications' | 'governance'
const PAGE = 10

export function PastBallots({ ballots, apps, title = 'Past ballots', filters = true }: {
  ballots: Ballot[]; apps?: AppSummary[]; title?: string; filters?: boolean
}) {
  const past = ballots.filter((b) => b.finalized).sort((a, b) => b.id - a.id)
  const [filter, setFilter] = useState<Filter>('all')
  const [shown, setShown] = useState(PAGE)
  const passed = past.filter((b) => b.passed && !b.cancelled).length
  const cancelled = past.filter((b) => b.cancelled).length
  const summary = past.length
    ? `${past.length} · ${passed} passed · ${past.length - passed - cancelled} failed${cancelled ? ` · ${cancelled} cancelled` : ''}`
    : 'none yet'
  const list = past.filter((b) => filter === 'all' || (filter === 'applications' ? b.appId > 0 : b.appId === 0))

  return (
    <Collapsible title={`${title} (${past.length})`} summary={summary}>
      {filters && past.length > 0 && (
        <div className="flex gap-2 pb-1" role="group" aria-label="Filter past ballots">
          {(['all', 'applications', 'governance'] as const).map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => { setFilter(f); setShown(PAGE) }}
              className={`rounded-full border px-3 py-1 text-xs capitalize ${filter === f ? 'border-[var(--accent)] text-[var(--accent)]' : 'border-[var(--line)] muted hover:text-[var(--text)]'}`}>
              {f}
            </button>
          ))}
        </div>
      )}
      {!list.length && <Empty>No finished ballots here.</Empty>}
      {list.slice(0, shown).map((b) => <VotePanel key={b.id} ballot={b} apps={apps} compact />)}
      {list.length > shown && (
        <button type="button" className="text-sm text-[var(--accent)] hover:underline" onClick={() => setShown(shown + PAGE)}>
          Show {Math.min(PAGE, list.length - shown)} more of {list.length - shown}
        </button>
      )}
    </Collapsible>
  )
}
