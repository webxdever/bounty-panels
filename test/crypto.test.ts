// Cross-checks the browser's crypto against the contract's conventions (run: npm test).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { keccak256, encodePacked } from 'viem'
import nacl from 'tweetnacl'
import { sealedBoxEncrypt, sealedBoxDecrypt, xchachaEncryptPacked, xchachaDecryptPacked, randomBytes } from '@parity/product-sdk-crypto'

// Same vector as contracts/test/CvfBounty.t.sol test_commitVectorMatchesClient
const SALT = keccak256(encodePacked(['string'], ['one-time']))
const COMMON = keccak256(encodePacked(['string'], ['common']))
const VOTER = '0x00000000000000000000000000000000000000c1'
export const commit = (vote: number, ballot: number) =>
  keccak256(encodePacked(['uint8', 'bytes32', 'bytes32', 'address', 'uint32'], [vote, SALT, COMMON, VOTER, ballot]))

test('commitment vector matches the Solidity test', () => {
  assert.equal(commit(2, 7), '0xaca6aab721fab2c1b4623b9d7283cd82f54f0784e3efa18ea094e29b0dd921c3')
})

test('sealed common salt round-trips through an X25519 key', () => {
  const kp = nacl.box.keyPair.fromSecretKey(randomBytes(32))
  const salt = randomBytes(32)
  assert.deepEqual(sealedBoxDecrypt(sealedBoxEncrypt(salt, kp.publicKey), kp.secretKey), salt)
})

test('envelope: content key decrypts payload', () => {
  const k = randomBytes(32)
  const msg = new TextEncoder().encode('hello panel')
  assert.deepEqual(xchachaDecryptPacked(xchachaEncryptPacked(msg, k), k), msg)
})
