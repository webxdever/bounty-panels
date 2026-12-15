// Applicant disclosures: encoding, size limit and merging (run: npm test).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encodeDisclosure, parseDisclosure, disclosureFits, sharedOf, isDisclosure } from '../src/lib/disclose.ts'

test('a disclosure round-trips and only known fields survive', () => {
  assert.deepEqual(parseDisclosure(encodeDisclosure('country', ' Germany ')), { country: 'Germany' })
  assert.deepEqual(parseDisclosure('public:{"country":"DE","evil":"x","name":""}'), { country: 'DE' })
  assert.equal(parseDisclosure('bafkreiabc'), null)
  assert.deepEqual(parseDisclosure('public:not json'), null)
})

test('disclosures must fit the contract limit, counted in bytes', () => {
  assert.ok(disclosureFits('name', 'Ada Lovelace'))
  assert.ok(!disclosureFits('name', '   '))
  assert.ok(!disclosureFits('team', 'x'.repeat(90)))
  assert.ok(!disclosureFits('name', 'ü'.repeat(45))) // 45 chars, 90 bytes + wrapper
})

test('shared details merge the proposal and later disclosures; panel messages never count', () => {
  const msgs = [
    { fromPanel: false, at: 10, cid: 'bafkreisealed' },
    { fromPanel: false, at: 20, cid: encodeDisclosure('country', 'Portugal') },
    { fromPanel: true, at: 30, cid: encodeDisclosure('name', 'Not the applicant') },
    { fromPanel: false, at: 40, cid: encodeDisclosure('name', 'Ada') },
  ]
  assert.deepEqual(sharedOf({ name: 'A. L.', team: 'Ada, Ben' }, msgs), [
    { field: 'name', value: 'Ada', at: 40 },
    { field: 'country', value: 'Portugal', at: 20 },
    { field: 'team', value: 'Ada, Ben' },
  ])
  assert.ok(!isDisclosure(msgs[2]!))
  assert.deepEqual(sharedOf(undefined, []), [])
})
