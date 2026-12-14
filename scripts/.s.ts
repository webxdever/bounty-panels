import { createPublicClient, http } from 'viem'
import { panelAbi as abi } from '../src/lib/abi'
const c = createPublicClient({ transport: http('https://eth-rpc-testnet.polkadot.io') })
const A = '0x13fa554050b6bdca23787ccac2b3d23d79bce9e1' as const
const st = JSON.parse(await Bun.file('scripts/demo/state-0x13fa5540.json').text())
for (const [k, id] of Object.entries<number>(st.apps)) { const a: any = await c.readContract({ address: A, abi, functionName: 'getApplication', args: [id] } as any); console.log(k, id, a.stage) }
console.log('open', await c.readContract({ address: A, abi, functionName: 'openBallots' } as any), 'count', await c.readContract({ address: A, abi, functionName: 'ballotCount' } as any))
