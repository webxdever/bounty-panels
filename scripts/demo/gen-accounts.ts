// One-off: create throwaway demo accounts (testnet only) in scripts/demo/accounts.json (gitignored).
// Each account is a fresh mnemonic derived at //local, exactly what the app's dev sign-in (DevProvider) uses,
// so `localStorage['cvf:dev-seed'] = mnemonic` signs in as that account during `npm run dev`.
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { seedToAccount } from '@parity/product-sdk-keys'
import { generateMnemonic } from '@polkadot-labs/hdkd-helpers'
import { randomBytes } from 'node:crypto'

const OUT = join(import.meta.dir, 'accounts.json')
if (existsSync(OUT)) { console.log('accounts.json exists; not overwriting'); process.exit(0) }
const ROLES = [
  ['ada', 'curator'], ['ben', 'curator'], ['cleo', 'curator'], ['dee', 'candidate'], ['obi', 'observer'],
  ['app1', 'applicant'], ['app2', 'applicant'], ['app3', 'applicant'], ['app4', 'applicant'], ['app5', 'applicant'],
  ['app6', 'applicant'], ['app7', 'applicant'], ['app8', 'applicant'], ['storage', 'bulletin uploader'],
] as const
const out: Record<string, any> = {}
for (const [name, role] of ROLES) {
  const mnemonic = generateMnemonic(128)
  const a = seedToAccount(mnemonic, '//local')
  out[name] = { role, mnemonic, ss58: a.ss58Address, h160: a.h160Address.toLowerCase(), encSeed: '0x' + randomBytes(32).toString('hex') }
}
writeFileSync(OUT, JSON.stringify(out, null, 2))
for (const [k, v] of Object.entries(out)) console.log(k.padEnd(8), v.role.padEnd(18), v.ss58, v.h160)
