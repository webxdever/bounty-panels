// Details an applicant chooses to make public. Everything private stays encrypted to the panel; a field the
// applicant shares is published in the clear, permanently:
//  - at submission, in the public proposal body (`shared`), or
//  - later, as a short applicant message whose "cid" is the disclosure itself (`public:{"country":"…"}`),
//    so it lives on chain with the application and never expires on Bulletin.
// Shared details can't be made private again.

export type SharedField = 'name' | 'country' | 'team'
export const SHARED_FIELDS: SharedField[] = ['name', 'country', 'team']
export const SHARED_LABEL: Record<SharedField, string> = { name: 'Name', country: 'Country of residence', team: 'Team members' }
export type Shared = Partial<Record<SharedField, string>>

export const PUBLIC_PREFIX = 'public:'
/** The contract keeps message references up to this many bytes. */
export const MAX_DISCLOSURE_BYTES = 100

const enc = new TextEncoder()
export const encodeDisclosure = (field: SharedField, value: string) => PUBLIC_PREFIX + JSON.stringify({ [field]: value.trim() })
export const disclosureBytes = (field: SharedField, value: string) => enc.encode(encodeDisclosure(field, value)).length
export const disclosureFits = (field: SharedField, value: string) => !!value.trim() && disclosureBytes(field, value) <= MAX_DISCLOSURE_BYTES

/** Keeps only known fields with non-empty text. */
export function cleanShared(o: unknown): Shared {
  const out: Shared = {}
  if (!o || typeof o !== 'object') return out
  for (const k of SHARED_FIELDS) {
    const v = (o as Record<string, unknown>)[k]
    if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 600)
  }
  return out
}

/** A disclosure message's content, or null if the message isn't one. */
export function parseDisclosure(cid: string): Shared | null {
  if (!cid.startsWith(PUBLIC_PREFIX)) return null
  try { return cleanShared(JSON.parse(cid.slice(PUBLIC_PREFIX.length))) } catch { return null }
}

export const isDisclosure = (m: { fromPanel: boolean; cid: string }) => !m.fromPanel && m.cid.startsWith(PUBLIC_PREFIX)

export interface SharedItem { field: SharedField; value: string; at?: number }

/** What the applicant has shared: the proposal's `shared` first, then later disclosures (a later one replaces). */
export function sharedOf(bodyShared: unknown, msgs: { fromPanel: boolean; at: number; cid: string }[]): SharedItem[] {
  const m = new Map<SharedField, SharedItem>()
  for (const [field, value] of Object.entries(cleanShared(bodyShared)) as [SharedField, string][]) m.set(field, { field, value })
  for (const msg of msgs) {
    if (!isDisclosure(msg)) continue
    for (const [field, value] of Object.entries(parseDisclosure(msg.cid) ?? {}) as [SharedField, string][]) m.set(field, { field, value, at: msg.at })
  }
  return SHARED_FIELDS.flatMap((f) => (m.has(f) ? [m.get(f)!] : []))
}
