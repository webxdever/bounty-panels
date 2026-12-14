// Login + signing through the Polkadot host (pattern from contribnet-w3s/src/lib/signer.ts).
// Inside a host the Polkadot App provides a product account for cvisionfund02.dot.
// Outside a host (plain `npm run dev`) a local dev account lets you click around;
// writes still need the host.
import { useSyncExternalStore } from 'react'
import { SignerManager, HostProvider, DevProvider, type SignerState } from '@parity/product-sdk-signer'
import { isInsideContainerSync, getAccountsProvider } from '@parity/product-sdk-host'
import { ss58ToH160 } from '@parity/product-sdk-address'
import { generateMnemonic } from '@polkadot-labs/hdkd-helpers'
import { PRODUCT_ID, APP_NAME } from '../config'

export const insideHost = isInsideContainerSync()

const DEV_SEED_KEY = 'cvf:dev-seed'
function devSeed(): string {
  let s = localStorage.getItem(DEV_SEED_KEY)
  if (!s) { s = generateMnemonic(128); localStorage.setItem(DEV_SEED_KEY, s) }
  return s
}

const CONNECT_ALLOWANCES = [
  { tag: 'SmartContractAllowance' as const, value: { tag: 'Index' as const, value: 0 } },
  { tag: 'BulletinAllowance' as const, value: undefined }, // question / answer documents
  { tag: 'AutoSigning' as const, value: undefined },
]
let asked = false

export const signerManager = new SignerManager({
  dappName: PRODUCT_ID,
  createProvider: (type) =>
    type === 'host'
      ? new HostProvider({ productAccount: { dotNsIdentifier: PRODUCT_ID, derivationIndex: 0 } })
      : new DevProvider({ mnemonic: devSeed(), names: ['local'] }),
  // Ask once per page for the contract-call allowance so the phone isn't prompted for every vote.
  onConnect: async (_account, { requestResourceAllocation }) => {
    if (asked) return
    asked = true
    try {
      const outcomes = await requestResourceAllocation(CONNECT_ALLOWANCES)
      if (outcomes.some((o: unknown) => o !== 'Allocated')) console.warn('[cvf] partial permissions', outcomes)
    } catch (e) {
      console.warn('[cvf] resource allocation failed', e)
    }
  },
})

export function useSignerState(): SignerState {
  return useSyncExternalStore((cb) => signerManager.subscribe(cb), () => signerManager.getState())
}

/** The connected account: SS58 (signing) and the H160 the contract sees as msg.sender. */
export function useAccount(): { ss58: string; h160: `0x${string}` } | null {
  const s = useSignerState()
  const a = s.selectedAccount
  if (!a) return null
  return { ss58: a.address, h160: ss58ToH160(a.address).toLowerCase() as `0x${string}` }
}

export function currentAccount() {
  const a = signerManager.getState().selectedAccount
  if (!a) throw new Error('Sign in first.')
  return a
}

const TIMEOUT = 30_000
function withTimeout<T>(p: Promise<T>, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Polkadot host did not ${what} within ${TIMEOUT / 1000}s`)), TIMEOUT)
    p.then((v) => { clearTimeout(t); resolve(v) }, (e) => { clearTimeout(t); reject(e) })
  })
}

async function connectHost() {
  const r = await withTimeout(signerManager.connect('host'), `return the ${PRODUCT_ID} account`)
  if (!r.ok) { signerManager.disconnect(); throw r.error }
  return r
}

/** Silent reconnect at page load (inside a host only). */
export async function autoConnect() {
  if (!insideHost) return
  try { await connectHost() } catch { /* not signed in yet: the Sign in button handles it */ }
}

/** Explicit "Sign in" click. */
export async function signIn() {
  if (!insideHost) return signerManager.connect('dev')
  const accounts = await withTimeout(getAccountsProvider(), 'load the accounts API')
  if (!accounts) throw new Error('Polkadot host accounts API is unavailable')
  const outcome = await withTimeout(
    accounts.requestLogin(`Sign in to ${APP_NAME}`).match((r) => r, (e) => { throw new Error(`Host login failed: ${JSON.stringify(e)}`) }),
    'answer the login request',
  )
  if (outcome === 'Rejected') return
  return connectHost()
}

export function signOut() {
  signerManager.disconnect()
}
