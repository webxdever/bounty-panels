# Bounty Panels (`cvisionfund02.dot`)

A dashboard for treasury bounties on Kusama and Polkadot. Each bounty's curators get a **panel**: they review
applications, vote privately, track milestones and link every payout to the bounty's on-chain payments. The public can
follow all of it, without seeing how anyone voted or who applied (unless an applicant chooses to share it).

The first panel is for the **Cypherpunk Vision Fund** (Kusama multi-asset bounty #3).

- **Open it:** `cvisionfund02.dot` in the Polkadot App, or https://cvisionfund02.dev-dot.li
- **Network:** the Polkadot product devnet (Paseo Asset Hub, pallet-revive). Test tokens only; data may be reset.
- **Want to test as a curator?** See [Join the demo as a curator tester](#join-the-cypherpunk-vision-fund-demo-as-a-curator-tester).
- **How to use it** (applicants, curators, observers, multisig signers, the public):
  **[docs/USER_GUIDE.md](docs/USER_GUIDE.md)**

## In one minute

| Who | Does what |
|---|---|
| Public | Sees every bounty, every application and its stage (with the applicant's name or country only if they shared it), milestones, vote outcomes and their reasons, and the bounty's funds. |
| Applicant | Applies (public proposal, milestones and payout address; name, contact and country encrypted to the panel, with an opt-in to share name, country or team publicly, permanently), messages the panel, answers questions, withdraws, reports milestones as done. |
| Curator | Named in the bounty's roster (requests a seat in the app; the multisig adds it). Reads everything private, drafts questions, opens votes (with a reason) and polls, votes, posts notices, prepares and records payouts. |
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
Completed, or Rejected / Withdrawn. Every move the panel makes is a private vote (commit, reveal, attest). Panel and rule changes
need a written reason. Votes end early once everyone has acted, so the windows are generous (7 days to vote, 3 to open).
Applicants can message the panel at any stage. The full process is in the [user guide, section 3](docs/USER_GUIDE.md#3-the-application-process).

## Join the Cypherpunk Vision Fund demo as a curator tester

The demo panel's curator multisig is made of throwaway demo accounts, so a maintainer can seat testers on request.

**As a tester:**
1. Install the **Polkadot App** and open `cvisionfund02.dot` in it. An ordinary browser can read but can't sign.
2. Tap **Sign in** (top right). Tap your address button to see your app account (`0x…`); it differs from your main
   Polkadot address.
3. Open **Cypherpunk Vision Fund → Governance → Seat requests**.
4. Write a note so you can be recognised, e.g. *"Dana, curator tester"*. The note is public.
5. Tap **Publish key & request a seat** and sign twice: once to publish your encryption key, once for the request.
   If the app shows **Show key backup**, save that backup: without it you lose access to private material on a new phone.
6. Tell the maintainer you've requested a seat. Once you're added, reload the app: the **Curator workspace** appears.
7. Things to try, all on test tokens:
   - vote on the open ballots in **Needs you** (vote, then open your vote, then confirm the result)
   - draft questions for an applicant and open a **send questions** vote
   - start a **poll** and post a **notice** on the Governance and Notices pages
   - open a milestone's **payout assistant** (it only builds call data; nothing is paid)

   Every vote now waits for you too: it only closes early once every curator has voted and opened their vote.
   Old private records stay unreadable to you until a member taps **Share … with them** under
   **Past records for newcomers** on the Governance page.

The user guide has the details for curators ([section 5](docs/USER_GUIDE.md#5-guide-for-curators)).

**As the maintainer** (needs `scripts/demo/accounts.json` from the original seed run):

```bash
bun scripts/demo/seed.ts --add-testers            # list pending seat requests (dry run)
bun scripts/demo/seed.ts --add-testers --submit   # demo multisig C publishes the roster and copies it onto the panel
```

The command seats every pending request whose encryption key is published (requests without one are listed and
skipped), keeping the current curators. Votes that are open when the roster changes are cancelled and can be reopened
from the curator inbox. Then, as any member, share past records with the newcomers in the app. If a tester's
transactions fail for lack of funds, send them devnet PAS.

## How it's built

- **Contracts** (Solidity, compiled to PolkaVM with resolc, on pallet-revive):
  - `BountyPanel.sol`: one contract per panel. Anyone can deploy a panel for a bounty, so a bounty can have several in
    theory, but only one is **official** at a time: the one its curators name in the directory. The dashboard lists
    only that one. Each panel holds:
    - **Applications:** stages and milestones, the encrypted private parts, and the Q&A pointers.
    - **Votes** (called *ballots* in the contract and the app: one ballot = one vote on one decision): private
      three-step voting (commit, reveal, attest, explained below), each with a reason; panel-only polls with up to 10
      options.
    - **Panel:** the copy of the roster (`setPanel`, by the controller or the relay), observers, seat requests, notices, and history grants for newcomers.
  - `BountyDirectory.sol`: on the bounty's chain; the curator multisig's roster for each bounty, which names its one
    official panel.
  - `BountyRegistry.sol`: the list of panels the home page shows.
- **App** (React + Vite + `@parity/product-sdk`):
  - **Accounts:** host login, signing, and encryption-key derivation in the Polkadot App.
  - **Chain reads:** devnet reads over eth-rpc.
  - **Bounty data:** read live from Kusama and Polkadot Asset Hub with polkadot-api, plus Subsquare (titles, payment history) and CoinGecko (prices).
  - **Encrypted documents:** stored on Bulletin.
- **Voting** is private commit–reveal–attest, after CoReVo. When a curator opens a vote, their app creates a secret for
  it and seals a copy to each panel member's X25519 key; only panel members can unseal it. Then:
  1. **Commit** (app: *Voting, sealed*): each curator publishes a hash of their vote, a one-time salt and the secret.
     Nobody can read it yet, and they can change it until voting ends.
  2. **Reveal** (*Opening votes*): each curator publishes their one-time salt, not their vote. Panel members, who hold
     the secret, can now work out every vote; outsiders still can't.
  3. **Attest** (*Confirming result*): each member's app counts the votes and submits the outcome. The contract can't
     count, because it never learns the votes; it enacts the outcome once more than half of the curators confirm the same one.

  Each step closes early once everyone has acted (windows: 7 days, 3 and 3 at most). Outsiders, applicants included,
  only ever see the outcome and the opener's reason, never who voted how. A misreported result can be exposed by any
  curator publishing the vote's secret. Details are in the [user guide, section 10](docs/USER_GUIDE.md#10-how-voting-works).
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
                  payout (child-bounty calls), devnet (multisig call prep), multisig (account derivation), panels (registry),
                  endorse (roster standing), disclose (details applicants make public)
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
npm test                    # app unit tests (incl. public-sharing rules)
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
- has two applicants share details publicly (a team name on one application; a handle and country on another)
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
- No **Create a panel** button yet: panels are deployed with `scripts/deploy.ts`. The planned flow (a devnet panel
  factory, a button on each bounty card, guided roster setup) needs the directory on Kusama/Polkadot Asset Hub first.
- Draft questions aren't marked as sent once bundled.
- KYC and screening are out of scope for now.
