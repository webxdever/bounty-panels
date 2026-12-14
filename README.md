# Bounty Panels (`cvisionfund02.dot`)

A dashboard for treasury bounties on Kusama and Polkadot. Each bounty's curators get a **panel**: they review
applications, vote privately, track milestones and link every payout to the bounty's on-chain payments. The public can
follow all of it, without seeing applicant identities or how anyone voted.

The first panel is for the **Cypherpunk Vision Fund** (Kusama multi-asset bounty #3).

- **Open it:** `cvisionfund02.dot` in the Polkadot App, or https://cvisionfund02.dev-dot.li
- **Network:** the Polkadot product devnet (Paseo Asset Hub, pallet-revive). Test tokens only; data may be reset.
- **How to use it** (applicants, curators, observers, multisig signers, the public):
  **[docs/USER_GUIDE.md](docs/USER_GUIDE.md)**

## In one minute

| Who | Does what |
|---|---|
| Public | Sees every bounty, every application and its stage, milestones, vote outcomes and their reasons, and the bounty's funds. |
| Applicant | Applies (public proposal, milestones and payout address; name, contact and country encrypted to the panel), messages the panel, answers questions, withdraws, reports milestones as done. |
| Curator | Named in the bounty's roster. Reads everything private, drafts questions, opens votes (with a reason) and polls, votes, posts notices, prepares and records payouts. |
| Observer | Reads everything curators read; can't vote. Added by panel vote. |
| Curator multisig | Behind the bounty's curator on Kusama/Polkadot. Publishes the **roster** (official panel + curators' app accounts) in the bounty directory on that chain. |
| Controller / relay | On the devnet. The **controller** is the curators' multisig (same signers, so the same account as on Kusama): it copies the roster onto the panel and can override observers and voting rules. The **relay** is an account set at deploy (the deployer on the demo), standing in for the bridge: it can also copy the roster, at any time, and hand its role on or drop it. It's meant for when the multisig changed and the old one can't sign. |

**All curator control goes through bounty governance.** The curator multisig calls `BountyDirectory.setPanel` on the
bounty's own chain. Every app reads, with plain state reads there, the bounty's current curator, its current proxies
(Any / NonTransfer / Governance) and their directory entries; the newest wins (`src/lib/endorse.ts`). A new roster
changes the curators or moves the panel, `clear` withdraws, and a roster stops counting by itself once governance
changes the curator or removes the proxy that wrote it. Only that panel is listed on the dashboard.

**The devnet copy workaround.** The panel on the devnet can't read Kusama, so it keeps a copy of the roster
(`BountyPanel.setPanel`, by the controller or the relay). Every app compares the copy with the roster and flags
differences. Once panels can live on Polkadot Hub, the curators' Kusama transaction can reach the panel over XCM and
the copy step goes away ([user guide 7.2](docs/USER_GUIDE.md#72-the-devnet-copy-workaround)).

**The application process:**
Applied → Under review ⇄ Questions sent to applicant → Curators voting → Accepted → milestones (submit → vote → paid) →
Completed, or Rejected / Withdrawn. Every move the panel makes is a private commit–reveal vote. Panel and rule changes
need a written reason. Votes end early once everyone has acted, so the windows are generous (7 days to vote, 3 to open).
Applicants can message the panel at any stage. The full process is in the [user guide, section 3](docs/USER_GUIDE.md#3-the-application-process).

## How it's built

- **Contracts** (Solidity, compiled to PolkaVM with resolc, on pallet-revive):
  - `BountyPanel.sol`: one per bounty. It holds:
    - **Applications:** stages and milestones, the encrypted private parts, and the Q&A pointers.
    - **Ballots:** commit–reveal–attest, with reasons; panel-only polls with up to 10 options.
    - **Panel:** the copy of the roster (`setPanel`, by the controller or the relay), observers, seat requests, notices, and history grants for newcomers.
  - `BountyDirectory.sol`: on the bounty's chain; the curator multisig's roster for each bounty.
  - `BountyRegistry.sol`: the list of panels the home page shows.
- **App** (React + Vite + `@parity/product-sdk`):
  - **Accounts:** host login, signing, and encryption-key derivation in the Polkadot App.
  - **Chain reads:** devnet reads over eth-rpc.
  - **Bounty data:** read live from Kusama and Polkadot Asset Hub with polkadot-api, plus Subsquare (titles, payment history) and CoinGecko (prices).
  - **Encrypted documents:** stored on Bulletin.
- **Voting** follows CoReVo:
  1. A per-ballot secret is sealed to each panel member's X25519 key.
  2. Votes are committed as hashes, and only one-time salts are revealed.
  3. Each member's app tallies privately, and the contract enacts the outcome once a majority of curators confirm it.

  Outsiders only ever see the outcome. Details are in the [user guide, section 10](docs/USER_GUIDE.md#10-how-voting-works).
- **Payout assistant:** it builds the Kusama/Polkadot `fund_child_bounty` and `award_bounty` calls (wrapped for the
  curator's proxy and dry-run on chain) for the multisig to sign in Multix. A tag in the child-bounty title links the
  payment back to its milestone. The app never holds or moves funds.

## Layout

```
contracts/src/BountyPanel.sol      per-bounty panel          contracts/test/   forge tests
contracts/src/BountyDirectory.sol  rosters, on the bounty's chain
contracts/src/BountyRegistry.sol   list of panels            (CvfBounty.sol: the first single-bounty version, kept for reference)
src/pages/        Home, Dashboard, ApplicationPage, Apply, Mine, Funds, Curator, CuratorApp, Governance
src/components/   VotePanel, ballotText (plain-language ballots), ProposeButton, PayoutAssistant, HistoryShare, KeySetup, …
src/lib/          chain + signer (devnet), crypto, panel (sealing, Bulletin), kusama + allBounties (bounty chains),
                  payout (child-bounty calls), devnet (multisig call prep), multisig (account derivation), panels (registry)
scripts/deploy.ts         deploy the registry / directory / a panel, read views
scripts/deployed.json     registry, directory and panel addresses (the app reads this at build time)
scripts/demo/seed.ts      demo data: demo curators, multisigs, rosters, applications, votes, polls, Q&A, rotations
scripts/history/          earlier deployments
docs/USER_GUIDE.md        how to use the app, per role
```

## Develop

```bash
npm install
npm run dev                 # http://localhost:5173. Signing outside the Polkadot App needs a dev account (see below)
npm test                    # app unit tests
npm run test:endorse        # roster standing tests
npm run test:contracts      # forge tests
```

In a normal browser, `npm run dev` can sign as a local dev account: put a devnet mnemonic in `localStorage['cvf:dev-seed']`.
That path is excluded from production builds.

## Deploy (devnet)

```bash
npm run build:contracts && node scripts/gen-abi.mjs
bun scripts/deploy.ts registry --submit
bun scripts/deploy.ts directory --submit      # devnet copy, for demo bounties
bun scripts/deploy.ts panel --network kusama --pallet multiAssetBounties --id 3 \
  --name "Cypherpunk Vision Fund" --controller <curator multisig SS58> --relay <account|deployer> --submit
npm run build
pad "$PWD/dist" cvisionfund02.dot --env devnet --js-merkle     # the domain owner approves on their phone
```

The deployer key is `$DEPLOY_MNEMONIC`, or else the cdm devnet account in `~/.cdm/accounts.json`. Without `--submit`, the
script only dry-runs. After deploying a panel, its curators request seats in the app; the curator multisig publishes the
roster on the bounty's chain and copies it onto the panel (both prepared on the Governance page).

For real Kusama/Polkadot bounties, deploy `BountyDirectory` once on that Asset Hub (same artifact; costs a fee and a
refundable storage deposit in KSM/DOT) and set `NETWORKS.<network>.directory` in `src/config.ts`.

### Demo data

```bash
bun scripts/demo/seed.ts
```

The seed script:
- creates throwaway demo accounts (`scripts/demo/accounts.json`, gitignored), three demo multisigs and a stand-in
  curator (a pure proxy on the devnet, with the curators' multisig as its Governance proxy)
- publishes the first roster and copies it, then fills the panel with applications at every stage, votes with
  reasons, Q&A and an applicant message on Bulletin, notices, a poll, and paid and overdue milestones
- rotates the signers: the new multisig publishes the roster and the old one copies it with control handed over
- has governance replace the curators: the old proxy is removed, a third multisig publishes the roster, and the relay copies it
- waits for your seat request, then adds you to the roster and opens votes for you

It resumes from `scripts/demo/state-<panel>.json` if interrupted. The Q&A step needs Bulletin authorization for the
demo uploader account it prints.

## Known limits

- Devnet only. Until panels can live on Polkadot Hub and take calls from Kusama over the bridge, the roster is copied
  onto the panel in a second signature round (or by the relay). In the demo the bounty's curator is a stand-in pure
  proxy and the directory runs on the devnet (`demoAuthority`, `directory` in `scripts/deployed.json`), so publishing,
  rotating and governance replacing the curators can all be shown with demo signers.
- No `BountyDirectory` on Kusama or Polkadot Asset Hub yet, so real bounties show no official panel.
- Bulletin keeps documents about two weeks unless renewed, and renewal isn't built yet.
- Classic (non-multi-asset) bounties are read-only; the payout assistant needs multi-asset bounties.
- KYC and screening are out of scope for now.
