// Bulletin storage (pattern from contribnet-w3s/src/lib/storage.ts).
// Upload: the host's preimage submit, paid from the account's BulletinAllowance (asked at sign-in),
// returns the blake2b-256 hash, which becomes a raw CIDv1. Read: the host's preimage lookup; outside
// a host the public devnet Bulletin gateway, so `npm run dev` can still render content.
// Bulletin keeps data ~2 weeks unless renewed. Everything we store there is encrypted (see crypto.ts).
import { hashToCid, queryBytes } from '@parity/product-sdk-cloud-storage'
import { getPreimageManager } from '@parity/product-sdk-host'
import { insideHost } from './signer'

const GATEWAY = 'https://devnet-ipfs.api.polkadotcommunity.foundation/ipfs/'

export async function uploadBytes(data: Uint8Array): Promise<string> {
  if (!insideHost) throw new Error('Uploading to Bulletin needs the Polkadot app: open this page inside the host.')
  const preimages = await getPreimageManager()
  if (!preimages) throw new Error('The Polkadot host did not provide its storage API.')
  return hashToCid(await preimages.submit(data))
}

export async function fetchBytes(cid: string): Promise<Uint8Array> {
  if (insideHost) {
    const r = await queryBytes(cid)
    if (r.ok) return r.value
    throw new Error(`Could not load ${cid} from Bulletin (it may have expired)`)
  }
  const res = await fetch(GATEWAY + cid)
  if (!res.ok) throw new Error(`Could not load ${cid} from Bulletin (HTTP ${res.status})`)
  return new Uint8Array(await res.arrayBuffer())
}

export const gatewayUrl = (cid: string) => GATEWAY + cid
