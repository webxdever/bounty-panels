// A milestone submission's public part, stored on chain in the milestone's `deliverable` (at most 600 bytes):
// a short note plus links, as compact JSON. Older submissions are plain text and still read as a note.
// Private evidence for the panel goes separately, as an encrypted EvidenceDoc message on Bulletin.

export const MAX_SUBMISSION_BYTES = 600
export type Submission = { note: string; links: string[] }

const enc = new TextEncoder()
const isUrl = (s: string) => /^https?:\/\/\S+$/i.test(s)

/** Split a links box (one per line, or spaces) into clean, unique http(s) links. */
export function parseLinks(text: string): string[] {
  return [...new Set(text.split(/\s+/).map((s) => s.trim()).filter(Boolean))]
}
export const badLinks = (links: string[]) => links.filter((l) => !isUrl(l))

export function encodeSubmission(s: Submission): string {
  const note = s.note.trim()
  const links = s.links.map((l) => l.trim()).filter(Boolean)
  return JSON.stringify(links.length ? { v: 1, n: note, l: links } : { v: 1, n: note })
}
export const submissionBytes = (s: Submission) => enc.encode(encodeSubmission(s)).length
export const submissionFits = (s: Submission) =>
  (!!s.note.trim() || s.links.length > 0) && badLinks(s.links).length === 0 && submissionBytes(s) <= MAX_SUBMISSION_BYTES

/** Read a stored deliverable: the JSON form, or older plain text (as the note). */
export function parseSubmission(deliverable: string): Submission {
  if (deliverable.startsWith('{')) {
    try {
      const o = JSON.parse(deliverable) as { v?: number; n?: unknown; l?: unknown }
      if (o && o.v === 1) {
        return {
          note: typeof o.n === 'string' ? o.n : '',
          links: Array.isArray(o.l) ? o.l.filter((x): x is string => typeof x === 'string' && isUrl(x)) : [],
        }
      }
    } catch { /* plain text */ }
  }
  return { note: deliverable, links: [] }
}
