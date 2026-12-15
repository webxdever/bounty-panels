import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encodeSubmission, parseSubmission, submissionFits, parseLinks, badLinks, MAX_SUBMISSION_BYTES } from '../src/lib/submission.ts'

test('round-trips a note with links, and reads old plain-text deliverables', () => {
  const s = { note: 'Verifier deployed.\nGas report attached.', links: ['https://github.com/x/y', 'https://example.org/report'] }
  assert.deepEqual(parseSubmission(encodeSubmission(s)), s)
  assert.deepEqual(parseSubmission('https://github.com/x/y v1 release'), { note: 'https://github.com/x/y v1 release', links: [] })
  assert.deepEqual(parseSubmission('{not json'), { note: '{not json', links: [] })
  assert.deepEqual(parseSubmission('{"v":1,"n":"ok","l":["javascript:alert(1)","https://a.b"]}'), { note: 'ok', links: ['https://a.b'] })
})

test('limits: needs content, only http(s) links, at most 600 bytes', () => {
  assert.equal(submissionFits({ note: '', links: [] }), false)
  assert.equal(submissionFits({ note: '', links: ['https://a.b'] }), true)
  assert.deepEqual(badLinks(parseLinks('https://a.b  ftp://c\nwww.d.e')), ['ftp://c', 'www.d.e'])
  assert.equal(submissionFits({ note: 'x'.repeat(MAX_SUBMISSION_BYTES), links: [] }), false)
  assert.equal(submissionFits({ note: 'x'.repeat(500), links: [] }), true)
  assert.deepEqual(parseLinks('https://a.b\nhttps://a.b https://c.d'), ['https://a.b', 'https://c.d'])
})
