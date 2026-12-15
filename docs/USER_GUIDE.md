# Bounty Panels: user guide

Bounty Panels is a dashboard for treasury bounties on Kusama and Polkadot. Each bounty can have a **panel**: the
bounty's curators use it to review applications, vote privately, track milestones and link every payout to the
bounty's on-chain payments. Everyone else can follow along in public.

The first panel is for the **Cypherpunk Vision Fund** (Kusama multi-asset bounty #3).

- App: open **`cvisionfund02.dot`** in the Polkadot App, or **https://cvisionfund02.dev-dot.li** in a browser.
- Network: the Polkadot product devnet. Tokens there have no value, and the devnet can be reset.

Contents

1. [Who is who](#1-who-is-who)
2. [Getting started (everyone)](#2-getting-started-everyone)
3. [The application process](#3-the-application-process)
4. [Guide for applicants](#4-guide-for-applicants)
5. [Guide for curators](#5-guide-for-curators)
6. [Guide for observers](#6-guide-for-observers)
7. [Guide for the curator multisig signers](#7-guide-for-the-curator-multisig-signers)
8. [Guide for the public and the community](#8-guide-for-the-public-and-the-community)
9. [Starting a panel for another bounty](#9-starting-a-panel-for-another-bounty)
10. [How voting works](#10-how-voting-works)
11. [What is public and what is private](#11-what-is-public-and-what-is-private)
12. [Known limits](#12-known-limits)
13. [Glossary](#13-glossary)

---

## 1. Who is who

| Role | Who they are | What they can do in the app |
|---|---|---|
| **Public** | Anyone | See every bounty, every application (without applicant names, unless the applicant shared them), its stage and milestones, vote outcomes, the reason given for each vote, and the bounty's funds and payments. |
| **Applicant** | Someone asking the bounty for funding | Apply, message the panel at any time, answer the panel's questions, choose to make their name, country or team public, withdraw, and report milestones as done. |
| **Curator** | A person named in the bounty's roster (usually a signer of the curator multisig) | Read everything private, draft questions, open votes and polls, vote, post notices, record payouts, prepare payout transactions. |
| **Observer** | A community member with read access, added by a panel vote | Read everything curators read, including vote tallies. They can't open votes or vote. |
| **Curator multisig** | The multisig behind the bounty's curator on Kusama or Polkadot (its proxy) | Publishes the bounty's **roster** on the bounty's chain: which panel is official and who its curators are. |
| **Controller** | The same multisig, on the devnet | Copies the roster onto the panel, and can override observers and voting rules. |
| **Relay** | An account set when the panel is deployed (the deployer on the demo), standing in for the bridge | Copies the roster onto the panel, at any time; meant for when the old multisig can't sign. It can also hand its role on or drop it, and nothing else. |

**All curator control goes through bounty governance.** The bounty's curator multisig names the panel and the
curators' app accounts in the **bounty directory**, a small contract on the bounty's own chain
([section 7](#7-guide-for-the-curator-multisig-signers)). Kusama or Polkadot governance controls who that multisig is,
so it controls the curators too. The panel itself can't add or remove curators; it votes on observers, its voting
rules, polls and applications.

**Official panels.** Anyone can deploy a panel for a bounty (today with a deploy script; a **Create a panel** button
in the app is planned, see [section 9](#9-starting-a-panel-for-another-bounty)), but the dashboard lists only the one
the bounty's curators name in the directory. Every other panel is reachable only by direct link, with a banner saying
it isn't the bounty's official panel.
A bounty has at most one official panel at a time; naming a new one replaces the old.

---

## 2. Getting started (everyone)

1. Open `cvisionfund02.dot` in the **Polkadot App**. In an ordinary browser you can read everything, but you can't sign.
2. Tap **Sign in** (top right). The app gets its own account for you, called your **app account**. It differs from your main Polkadot address.
3. To see your app account, tap the address button at the top right. The `0x…` **Address** is what you give others,
   for example when asking for a seat on a panel. **Copy** puts it on your clipboard.
4. The home page opens on **Official panels**: bounties whose curators named a panel here. Tap one to open it.
   **All bounties**, **Kusama** and **Polkadot** list the other approved bounties too. Bounties only proposed to
   governance so far aren't listed.

Inside a panel the top bar has: **Dashboard** (all applications), **Funds** (the bounty's money), **Apply**,
**My applications** (when you have some), **Governance** and, for panel members, **Curator workspace**.

**Your encryption key.** Private material (applicant details, questions, answers, vote tallies) is encrypted. When you
first apply, request a seat, or join a panel, the app gets an encryption key for you from your wallet and asks
you to publish its public half on chain. That's one signature. If your wallet can't provide a key (for example in a
browser at dev-dot.li), the app creates one and stores it only where you opened the app: the Polkadot App on that
phone, or that browser. Then use **Show key backup** and save the backup. To use the panel somewhere else, open it
there and paste the backup under **Use your encryption key here**.

---

## 3. The application process

```
            ┌──────────── curators vote ────────────┐
 Applied ──► Under review ──► Questions sent ──► (applicant answers) ──► Under review
    │            │                                                          │
    │            └────────────► Curators voting (final) ◄───────────────────┘
    │                               │            │
    │                            Accepted     Rejected
    │                               │
    │                      milestones: submit ► vote ► paid
    │                               │
    │                           Completed
    └─ the applicant can withdraw at any point before the final decision ─► Withdrawn
```

### The stages

| Stage | What it means | What happens next |
|---|---|---|
| **Applied** | The application is in. Nobody has picked it up yet. | A curator proposes a **start review** vote, or goes straight to the final vote. |
| **Under review** | The panel is looking at it closely. | Curators can send questions or open the final vote. |
| **Questions sent to applicant** | The panel sent questions to the applicant. | The applicant answers in the app, and it goes back to *Under review*. |
| **Curators voting** | The final accept or reject vote is open. | Accepted or Rejected. |
| **Accepted** | Funded. Its milestones are now tracked. | The applicant reports each milestone, and the panel approves and pays it. |
| **Completed** | Every milestone has been paid. | Nothing; the work is done. |
| **Rejected** | The final vote said no. | Nothing. Applicants can apply again with a new application. |
| **Withdrawn** | The applicant pulled it. | Nothing. |

### Every step the panel takes is a vote

The panel never moves an application by one person's decision. Each move is a vote (a *ballot* in the app) that curators decide
privately (see [section 10](#10-how-voting-works)):

| Vote | Opened when | If it passes | If it fails |
|---|---|---|---|
| Start review | Applied | Under review | Stays Applied |
| Send questions | Applied or Under review | Questions sent; the applicant sees the questions | Nothing is sent |
| Final decision | Applied or Under review | Accepted | Rejected |
| Approve milestone | A milestone was submitted | Milestone approved, ready to be paid | Changes requested from the applicant |

Only one vote can be open on an application at a time. If the applicant withdraws, or the panel's membership
changes, open votes are cancelled.

**Messages.** At any stage the applicant can **message the panel**: a question, an update, a correction. It's
encrypted to the panel, doesn't change the stage, and shows in the curators' inbox. The panel answers by sending
questions (a vote), so every message to the applicant speaks for the whole panel.

**Cancelled votes:**
- **What stays:** everything decided before stays in place. Accepted or rejected applications, approved or paid
  milestones, questions already sent and observers already added are not touched.
- **What a cancelled vote leaves behind:**
  - A cancelled **final decision** puts the application back in *Under review*.
  - A cancelled **start review** leaves it *Applied*.
  - A cancelled **milestone review** leaves the milestone *Submitted*.
- **Reopening:** after a panel change, each cancelled vote that still makes sense (polls included) appears in the curators' inbox and in
  **Votes cancelled by a panel change**, with **Reopen this vote**. That keeps the question and reason, and the current
  panel votes on it.
- **Questions bundles** aren't reopened this way, because the bundle was sealed to the old panel. Send them again from
  the application.

### Milestones and payouts

Each application has 1 to 12 milestones, each with a title, deliverable, due date and an amount in USD.

1. When a milestone is done, the applicant **submits** it: a public note and links, plus optional private evidence for
   the panel ([4.6](#46-reporting-a-milestone-as-done)).
2. A curator opens an **approve milestone** vote.
3. If it passes, the milestone is **approved, awaiting payout**. The curator multisig pays it from the bounty on
   Kusama or Polkadot as a **child bounty**. The app helps prepare that transaction (see [5.6](#56-paying-a-milestone)).
4. A curator **records the payout** by linking the child bounty. The milestone shows as **Paid**, with a live link to the
   payment on chain.
5. If the vote fails, the applicant sees **Changes requested** and can submit again.

When every milestone is paid, the application becomes **Completed**.

The app never holds or moves money. It records decisions and links them to the bounty's own payments.

---

## 4. Guide for applicants

### 4.1 Before you apply

- Read the bounty's scope on its Subsquare page (linked from **Funds**).
- Have a **payout address** on the bounty's network, a Kusama address for the Cypherpunk Vision Fund. Milestone payments go
  there, and the address is shown publicly with your application.

### 4.2 Applying

Open the panel and tap **Apply**. The form has two parts.

**Public proposal.** Anyone can read this part. Don't put personal details here.

| Field | Notes |
|---|---|
| Title | Up to 120 characters. |
| Category | e.g. Research, Infrastructure, Education. |
| Summary | One paragraph, up to 600 characters. Shown on cards and lists. |
| Problem, Approach | What you're solving and how. The proposal text is at most 8,000 characters in total. |
| Team | A public description. No names are needed. |
| Links | Repos, prior work, docs (space separated). |
| Payout address | Where milestone payments go, on the bounty's network. It's public so anyone can check that payments reach the right place. |
| Milestones | 1 to 12. Each has a title, a deliverable (what the panel can check), a due date and an amount in USD. |

**Private to the curators.** This part is encrypted so that only the panel can read it.

| Field | Notes |
|---|---|
| Your name, Contact | How the panel can reach you (email, Matrix, Signal…). |
| Country of residence | Required. |
| Team members | Names and roles. |
| Anything else | Notes for the panel only. |

**Sharing details publicly (optional).** Under your name, country and team members there's a **Show … publicly**
switch. Everything is private by default. A detail you share appears on the public dashboard ("by …") and on your
application page under **Shared publicly by the applicant**. It is **public forever**: it's stored openly on chain,
and it can't be made private again. Think twice about your country: it can put you at risk under some governments or
sanctions rules. Contact can't be shared; use the public **Links** field instead. Curators see everything either way,
so sharing doesn't change how your application is reviewed.

Tap **Submit**. The Polkadot App asks you to sign, and the first time also to publish your encryption key.
Your application then appears on the public dashboard as **Applied**, without your name unless you shared it.

### 4.3 Following your application

**My applications** lists everything you submitted. Each application page shows its stage, its history ("Curators voted
to start review", …) and its milestones.

### 4.4 Answering questions and messaging the panel

Your application page has **Messages with the panel**. Questions there come from "the curator panel", not from a
named person.

1. When the panel sends questions, tap **Answer the questions**, write an answer under each one, and tap **Send answers**.
   Your answers are encrypted to you and the panel only, and the application returns to *Under review*.
2. To ask the panel something yourself, at any stage, tap **Message the panel**, write it and send it. It's encrypted
   to you and the panel, and it doesn't change your application's stage.

### 4.4a Sharing a detail after submitting

On your application page, tap **Make a detail public…**, pick your name, country or team members (only ones you haven't
shared yet), check the text, tick **I understand this is public forever**, and tap **Make it public**. It's posted as a
short public note on your application (about 80 characters at most) and shows in the proposal right away. A later
note for the same detail replaces the earlier one on display, but the earlier one stays on chain.

### 4.5 Withdrawing

On your application page, tap **Withdraw application**. You can do this any time before the final decision. Any open
vote on it is cancelled.

### 4.6 Reporting a milestone as done

After acceptance, each milestone has **Submit this milestone**. The form has three parts:

| Field | Who sees it | Notes |
|---|---|---|
| What you delivered | Everyone | What is done, how the panel can check it, and anything left open. |
| Links | Everyone | One per line, each starting with `https://`: release, repository, report, demo. |
| Private evidence for the panel | You and the panel | Optional: access to unreleased code, test credentials, draft audit results. Encrypted and stored on Bulletin. |

The public part (note and links together) is stored openly on chain, at most 600 bytes; the form counts them. Put longer
material in a linked document or in the private evidence. With private evidence, submitting takes two signatures.

The panel votes on it. You'll see **Approved, awaiting payout** and then **Paid**, or **Changes requested** if they want
more. In that case submit again; each round stays on record. Due dates can't be moved yet.

---

## 5. Guide for curators

### 5.1 Joining the panel

Curators are named by the bounty's **curator multisig** in the roster on the bounty's chain. To be added:

1. Sign in, open the panel, and go to **Governance → Seat requests**.
2. Write a short note so the other signers can recognise you, e.g. *"Signatory 5Gx…abc of the curator multisig"*.
3. Tap **Publish key & request a seat** and sign twice: once for your key, once for the request.
4. The multisig adds every pending request to its next **roster** and copies it onto the panel
   ([7.1](#71-publishing-the-roster)). Once you're on the panel, the **Curator workspace** opens for you.

New curators can't read material from before they joined until a member shares it with them
([5.8](#58-sharing-history-with-a-new-curator)).

**Trying the demo.** On the Cypherpunk Vision Fund demo the curator multisig is made of throwaway demo accounts run by
the app's maintainer. To join and try it, request a seat as above and tell the maintainer; they add pending requests to
the roster in one go. Each vote then waits for you too, so a vote only closes early once every curator, you included,
has voted and opened their vote. If you get a "not enough funds" error when signing, ask the maintainer for devnet tokens.

### 5.2 The Curator workspace

- **Needs you:** the inbox, sorted by urgency:
  - votes waiting for your vote, for you to open your vote, or for you to confirm the result, each with a countdown
  - applicants who answered your questions, or sent the panel a message (an applicant making a detail public doesn't
    count as a message; it shows in the application's thread and proposal)
  - milestones submitted for review, due within 7 days, or overdue
  - approved milestones waiting for payout
  - failed or unlinked payments on the bounty's chain
- **Open ballots:** every live vote and poll with its question, the proposer's reason, and the vote buttons.
- **Pipeline:** a board of applications by stage. Drag a card to *Under review* or *Curators voting* to open that vote.
- **Past ballots:** every finished vote (collapsed; tap to expand), filterable by applications or governance.

### 5.3 Opening a vote

From an application (Curator workspace → tap the application → **Next step**) or from Governance, tap **Propose…**. A **Why?** box opens:

- **For panel and rule changes, the reason is required.** For observers, say who the person is and why they should
  read along, e.g. *"Dana, Kusama Fellowship member, community observer"*.
- **For application votes, it's optional,** but a sentence helps the others, e.g. *"Checked the release; benchmarks reproduce."*
- **Everyone can read the reason,** the public included, so keep private details out of it.

### 5.4 Voting

Each ballot card asks a plain question ("Fund application #5 'Anonymous credentials'?") and says what Yes and No do.
**How does this vote work?** on the card explains the four steps:

1. **Voting (sealed):** tap **Yes**, **No** or **Abstain**. Your vote is locked in on chain but unreadable. You can
   change it until voting ends.
2. **Opening votes:** tap **Open my vote to the panel**. Only panel members can count it; outsiders still can't.
3. **Confirming result:** the app counts the votes for you and shows the panel-only tally. Tap **Confirm result**. Once
   more than half of the curators confirm the same result, it takes effect.
4. **Closed:** the decision is public. Who voted how is never public.

Each step ends early once everyone has acted: voting ends when every curator has voted, opening ends when everyone who
voted has opened their vote, and the result takes effect once more than half confirm it. So the windows can be
generous without slowing a quick panel down. With the current rules, voting runs up to **7 days**, opening up to
**3 days**, and confirming up to 3 days more. How long votes actually take is public (Dashboard → *How long the panel
takes*).

### 5.4a Polls

For internal questions that don't change anything on chain, such as *"When should we meet next week?"*, open a
**poll** on the Governance page: a question and 2 to 10 options. Polls are sealed like every vote; the question, the
options and the result are visible to curators and observers only. A poll has no "confirm result" step: it closes
once everyone has voted and opened their vote (or when its windows end), and any curator can tap **Close the poll**.

### 5.5 Questions for the applicant

On an application's page in the Curator workspace, under **Questions for the applicant**:

1. Add **draft questions** at any time. Drafts are encrypted to the panel. The app doesn't show who wrote a draft,
   though the account that posted it is visible to anyone reading the chain directly.
2. When there are enough, pick the drafts to send, add an optional intro, and tap to open a **send questions** vote. The
   app turns them into one question document, encrypted to the panel and the applicant, and stores it on Bulletin.
   This vote has no public reason, since the questions are private.
3. If the vote passes, the application moves to *Questions sent to applicant* and the applicant sees the questions
   from "the curator panel", never from a named curator. If it fails, nothing is sent and the drafts stay, so you can
   edit and bundle them again.
4. The applicant's answers appear under **Messages with the applicant** (with their messages and any private milestone
   evidence), the application returns to *Under review*, and the
   inbox tells you.

Drafts aren't marked as sent yet, so the list keeps every draft; tick only the new ones for the next bundle.

Applicants can also message the panel at any stage (see [4.4](#44-answering-questions-and-messaging-the-panel)). The
panel's only way to reply is the next question bundle, so everything the applicant hears speaks for the whole panel.

**Details the applicant made public.** If an applicant shared their name, country or team, the proposal shows them in
a **Shared publicly by the applicant** box, and the dashboard card shows "by …". You see the full private details
either way.

### 5.6 Paying a milestone

When a milestone vote passes, the milestone shows a **payout assistant**:

1. **Fund the child bounty:** the assistant suggests the amount from the USD figure and today's price, and builds the
   Kusama/Polkadot transaction that creates a child bounty for it. The title carries a tag that links it back to this
   milestone.
2. **Award it:** the assistant builds the transaction that pays the child bounty to the application's payout address.
3. Each step shows the **call data and call hash** and a link to **Multix**. The multisig signers approve it there, as
   they do for any multisig transaction. The app itself never signs on Kusama or Polkadot.
4. When the payment is through, tap **Use child bounty #n as the payout record**, or enter another payment reference.
   The milestone becomes **Paid**.

### 5.7 Governance page

The Governance page shows:
- **the bounty's roster:** whether this is the bounty's official panel, the curators named on the bounty's chain next
  to this panel's copy, and the tools the multisig signers use ([section 7](#7-guide-for-the-curator-multisig-signers))
- who copies the roster here: the controller and the relay
- the current curators and observers
- seat requests
- the voting rules
- forms to propose observer changes or new voting rules, and to start a poll

### 5.7a Notices

Curators post public notices from the **Notices** page: transparency reports, calls for proposals, changes in scope.
Each has a title, a text and an optional attachment (a link, or a Bulletin CID of a report). A notice carries the
curator's account. Its author (or the controller) can retract it; it then stays on record, marked as retracted. The
latest three show on the dashboard.

### 5.8 Sharing history with a new curator

A new member can't read material that was encrypted before they joined. In the **Past records for newcomers** box on the Governance page, any
member can tap **Share N with them** to give newcomers access to past applications, notes, Q&A and tallies.

---

## 6. Guide for observers

Observers are community members the panel trusts to read along, for example to provide oversight or expertise.

1. Give a curator your app account address (top right → **Address**) and a line about who you are.
2. A curator opens an **add observer** vote with that reason. If it passes, you're an observer.
3. Publish your encryption key when the app asks.
4. You then see the **Curator workspace** and everything private: applicant details, questions and answers, draft
   questions, panel-only vote tallies and the full history. All buttons are read-only for you.

Observers are removed the same way, by a **remove observer** vote, or directly by the controller.

---

## 7. Guide for the curator multisig signers

The bounty's curator on Kusama or Polkadot is usually a pure proxy, controlled by the curators' multisig through a
proxy (on bounty #3, a *Governance* proxy). That multisig decides who curates, with one kind of call: it publishes the
bounty's **roster** in the **bounty directory**, a small contract on the bounty's own chain.

### 7.1 Publishing the roster

A roster names the bounty, the official panel and the curators' **app accounts** (the `0x…` addresses each curator
sees at the top right of the app).

1. New curators request a seat in the app ([5.1](#51-joining-the-panel)).
2. Anyone opens **Governance → The bounty's roster → For the bounty's curators**:
   - pick the signing account (the multisig, as the curator's proxy)
   - tick the curators who stay and the seat requests to add
   - tap **Prepare the roster call**. The app dry-runs it on the bounty's chain and shows its **call data** and **call hash**.
3. The signers approve it in **Multix**, as a call *from the multisig itself* (not through the curator proxy).
4. Then copy it onto the panel ([7.2](#72-the-devnet-copy-workaround)).

Every app reads the roster straight from the bounty's chain. It counts only entries from the bounty's **current**
curator or a **current** proxy of it that can act on bounties (Any, NonTransfer or Governance), and the newest one wins:

| What happens | Result |
|---|---|
| The multisig publishes a new roster | New curators in, old ones out (after the copy). |
| It names another panel | That panel becomes the official one; this one drops off the dashboard. |
| It withdraws (**Prepare a withdrawal**) | The bounty has no official panel. |
| Governance changes the curator or removes the multisig's proxy | That roster stops counting by itself: the panel drops off the dashboard on everyone's next check. |

Nothing has to be linked or recorded: the app finds the roster by reading the bounty's curator, its proxies and their
directory entries.

### 7.2 The devnet copy workaround

The panel runs on the Polkadot product devnet and can't read Kusama or Polkadot. So it keeps a **copy** of the
roster: who may vote, and who votes and private documents are encrypted to.

- After the roster changes, the Governance page shows **Copy the roster onto this panel** with the prepared call.
  The signers approve it in their multisig tool on the devnet (Polkadot.js Apps, `multisig.asMulti`). The same
  signatories and threshold give the same multisig account on every chain.
- The copy is checked by every app: if it differs from the roster, the panel shows **Official · copy out of date**,
  with which curators are missing or extra. A wrong copy can't hide.
- When the copy changes, open votes are cancelled (their list of voters is stale) and can be reopened in one click.
  Decisions already made stay in place.
- **When the multisig itself changes** (new signers, or governance appointed new curators), the old multisig no longer
  speaks for the bounty, so the copy also hands control to the new one. If the old multisig cooperates it signs that
  copy; if it can't or won't, the **relay** signs it instead. The contract doesn't limit when the relay may copy, so the
  relay has to be trusted not to misuse it. A wrong copy can't hide, though: every app compares it with the roster
  and shows **Official · copy out of date**. Besides copying, the relay can only hand its role on or drop it.
- **On the demo,** the directory runs on the devnet too, so the signers publish the roster and copy it in a single
  multisig approval (both calls in one batch).

**Later:** once panels can live on Polkadot Hub, the curators' single Kusama transaction can reach the panel over
the bridge (XCM) and the contract checks it itself. Then the copy step and the relay go away.

### 7.3 Other things the controller can do directly

- Add or remove observers.
- Change the voting rules.

The panel changes observers and rules by vote too; the controller's direct action is an override.

### 7.4 Edge cases

| Situation | What happens |
|---|---|
| A signer leaves the multisig, a new one joins | New multisig: added as the curator's proxy on the bounty's chain, publishes the new roster; the old multisig copies it with control handed over, then is removed as proxy. |
| Governance replaces the curators | It removes the old multisig's proxy (its roster stops counting at once) and adds the new one, which publishes its roster. The old multisig won't copy it, so the relay does. |
| Governance removes the curator entirely | No roster counts: the bounty has no official panel until a new curator publishes one. |
| A panel majority turns against the curators | It can't change who curates. Only the roster does. |
| Someone deploys a rival panel | It isn't listed unless the curators name it in the roster. |
| The copy is wrong | Every app shows it as out of date, with the differences. |

---

## 8. Guide for the public and the community

Without signing in you can see:

- **Home:** bounties with an official panel first (the default view); **All bounties** adds every other approved
  bounty on Kusama and Polkadot, with its value, status and curator.
- **Dashboard:** every application's title, summary, category, amount, stage and progress, plus a milestone timeline
  showing what's on track, due soon or overdue. Applicant names are shown only if the applicant chose to share them.
- **Notices:** transparency reports and other updates from the curators.
- **How long the panel takes:** medians for starting a review, answering applicants, deciding, reviewing milestones and
  paying them, measured from the on-chain history, and what is waiting on the panel right now and for how long. There
  are no fixed deadlines; the numbers are there so anyone can see whether reviews keep moving.
- **Application pages:** the public proposal, the history of every step, milestones and their payment links.
- **Funds:** the bounty's value, what's paid out, in child bounties and unallocated, in the bounty's asset and USD. It also
  shows the payments table, on-chain activity and the curator's accounts. This page reads live from the bounty's chain.
- **Governance:** the bounty's roster on the bounty's chain and the panel's copy of it, who the curators and observers
  are (as addresses), the voting rules, and every past vote's question, reason and outcome (polls show only that they
  happened).

You can't see private applicant details, questions and answers, or how anyone voted.

---

## 9. Starting a panel for another bounty

A panel is a contract on the devnet for one bounty. A bounty can have several panels in theory, since anyone can deploy
one, but only one is official at a time: the one its curators name in the roster. To start one:

1. The bounty's curators agree on the controller: their multisig account (same signatories and threshold as on Kusama
   or Polkadot).
2. An operator deploys it:
   ```bash
   bun scripts/deploy.ts panel --network kusama --pallet bounties --id <bounty id> \
     --name "<display name>" --controller <multisig SS58> --relay <account> --submit
   ```
   `--pallet` is `bounties` for classic bounties or `multiAssetBounties` for multi-asset ones, and `--network` is
   `kusama` or `polkadot`. `--relay` is optional: the account that may copy the roster (meant for when the multisig changed). Leave it out for no relay.
3. The curators publish the roster naming it ([7.1](#71-publishing-the-roster)) and copy it onto the panel
   ([7.2](#72-the-devnet-copy-workaround)). Only then does it appear on the home page as official.

The bounty directory has to exist on the bounty's chain. On the devnet demo it runs on the devnet; for real Kusama and
Polkadot bounties it is deployed once per chain, from the same contract.

The payout assistant works for multi-asset bounties. Classic bounties are shown read-only.

**Planned: creating a panel in the app.** Once the bounty directory is deployed on Kusama and Polkadot Asset Hub, any
bounty without an official panel gets a **Create a panel** button:
1. a panel factory on the devnet deploys the panel in one transaction and lists it in the registry, still hidden
2. the controller is filled in from the bounty's curator proxies on its chain
3. the new panel's Governance page walks the curators through publishing the roster and copying it
4. only then does it appear on the dashboard

Until then, use the deploy script above.

---

## 10. How voting works

Every vote (a *ballot* in the app: one vote on one decision) runs in three steps, called **commit, reveal and attest**,
after the CoReVo design. The app names them *Voting (sealed)*, *Opening votes* and *Confirming result*.

- **Opening the vote:** the curator who opens it writes the reason. Their app creates a secret for this vote and seals a
  copy to every curator's and observer's key. The sealed copies go on chain; the secret itself is never readable there.
- **Commit (Voting, sealed):** each curator publishes a hash of their vote, a one-time salt and the secret. Nobody can
  read it, not even other curators, and you can change it until voting ends. This stops anyone copying or reacting to
  others' votes.
- **Reveal (Opening votes):** each curator publishes only their one-time salt, never the vote. Panel members, who hold
  the secret, can now work out every vote by checking which answer matches each hash; outsiders still can't.
- **Attest (Confirming result):** each curator's app counts the votes and confirms the outcome. The contract never learns
  the votes, so it can't count; it enacts the outcome once more than half of the curators confirm the same one. After the
  confirm window, the larger side wins; ties and silence fail.
- **Pass rule:** more than 50% Yes of Yes+No (50.01%), with at least 50% of curators having opened their votes. Both
  numbers and both windows can be changed by a **change voting rules** vote (windows from 5 minutes to 30 days).
- **Early ends:** each step ends as soon as everyone has acted, so generous windows (7 days to vote, 3 to open) don't
  slow a quick panel down.

A dishonest majority could misreport a result, but it could just as well vote that way. Any curator can prove a
misreport by revealing the secret.

---

## 11. What is public and what is private

| Information | Who can see it |
|---|---|
| Application title, summary, category, amount, public proposal, milestones | Everyone |
| Payout address | Everyone |
| Applicant name, contact, country of residence, team members, private notes | Panel (curators and observers). Name, country and team members become public, permanently, if the applicant chooses to share them. |
| Draft questions | Panel. The account that posted a draft is visible on chain; the app doesn't show it. |
| Questions sent, answers and the applicant's messages | Panel and that applicant. Which curator wrote a question is never shown to the applicant. |
| Polls: question, options, result | Panel only. That a poll happened is public. |
| The bounty's roster (panel and curators' app accounts) | Everyone (on the bounty's chain) |
| Seat requests and their notes | Everyone |
| Notices | Everyone |
| Who opened a vote | Anyone reading the chain directly. The app doesn't show it to applicants. |
| The reason for a vote | Everyone |
| How each curator voted, and the tally | Panel only. Never public. |
| The outcome of a vote | Everyone |
| Funds and payments | Everyone (read from the bounty's chain) |

Private material is encrypted on your device before it leaves it. Bigger documents (question bundles, answers) are
stored encrypted on Polkadot's Bulletin chain.

---

## 12. Known limits

- **Devnet only.** The panels run on the Polkadot product devnet. Data can be reset, and test tokens have no value.
- **The devnet copy.** The panel can't read the bounty's chain, so the roster is copied onto it in a second signature
  round, and a relay account stands in for the bridge ([7.2](#72-the-devnet-copy-workaround)). Every app compares the
  copy with the roster, but the contract itself only knows the copy.
- **No directory on Kusama or Polkadot yet.** The demo panel reads a stand-in curator and a directory on the devnet.
  Deploying the directory on Kusama Asset Hub costs a little real KSM (a fee and a refundable storage deposit per roster).
- **Bulletin storage expires** after about two weeks unless it's renewed, and renewal isn't built yet. Old question and
  answer documents may become unreadable.
- **Newcomers** need history shared with them ([5.8](#58-sharing-history-with-a-new-curator)) to read material from before they joined.
- **Keys kept in the Polkadot App** (when the wallet can't provide one) live on that phone. Save the backup.
- **Draft questions aren't marked as sent,** so the drafts list keeps growing.
- **No Create a panel button yet:** new panels are deployed with a script ([section 9](#9-starting-a-panel-for-another-bounty)).
- **KYC and screening** are not part of the process yet.

---

## 13. Glossary

| Term | Meaning |
|---|---|
| **Bounty** | A treasury-funded pot on Kusama or Polkadot, managed by curators. |
| **Child bounty** | A payment carved out of a bounty for one piece of work. |
| **Panel** | The curators and observers of one bounty in this app, and the contract that holds its decisions. |
| **Roster** | The bounty's entry in the bounty directory: the official panel and its curators' app accounts. |
| **Bounty directory** | A small contract on the bounty's chain where the curators' multisig publishes the roster. |
| **Controller** | The curators' multisig on the devnet; copies the roster onto the panel. |
| **Relay** | An account standing in for the bridge that may also copy the roster, at any time; meant for when the old multisig can't sign. |
| **Poll** | A panel-only sealed vote with up to 10 options that changes nothing on chain. |
| **Notice** | A public post by a curator on the panel: a report, call for proposals or update. |
| **App account** | Your account inside this app, given by the Polkadot App. It differs from your main address. |
| **Ballot** | One vote on one decision; the app and contract call each vote a ballot. |
| **Commit, reveal, attest** | The three steps of every vote: lock in a sealed vote, open it to the panel, confirm the result. |
| **Seat request** | A request, with a note, from someone who wants to be added to the roster; it also publishes their encryption key. |
| **Shared detail** | A name, country or team the applicant chose to make public. Public forever. |
| **Encryption key** | The key the app uses to keep private material readable only by the intended people. |
| **Bulletin** | Polkadot's storage chain, used for encrypted documents. |
| **Multix** | A multisig tool the curators use to approve transactions together. |
