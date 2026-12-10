🎥 Demo video: https://youtu.be/k5HW6Qjx7-g
🏆 Devpost: https://devpost.com/software/carerelay-four-agents-one-hospital-bill

# 🏥 CareRelay

**One hospital bill, four agents, one relay.** A patient portal, a hospital desk, a pharmacy
and an insurer's review agent each take a stage of a Korean medical bill, on the open
protocol, and the page shows what the policy pays — coinsurance on both halves of the bill, the
fixed deductible, the per-visit cap — before anyone files a claim.

The page opens with a relay already finished: a **₩850,000** brain MRI, a **₩200,000**
per-visit cap, and **₩200,000** paid. Press **▶ Run the relay** to watch the four stages
again, pick another bill, or type your own.

Built to the [Worldwide Agentic Web MVP Profile 0.3](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md)
for the Open Agentic Web Challenge. Entry 3 of 3: entry 1 is
[AgentGuard](https://github.com/taegeom0901/agentguard-open-agentic-web), whose scanner is the
rubric this site is audited with, and entry 2 is
[DealRoom](https://github.com/taegeom0901/dealroom-open-agentic-web).

Live: **https://taegeom0901.github.io/carerelay-open-agentic-web/**

---

## Why this exists

Korea's indemnity health cover (실손의료보험) pays a share of a bill, not the bill. Between
the hospital's receipt and the insurer's payout sit four systems that do not talk to each
other: the clinic's records office, the pharmacy, the insurer's review, and the patient, who
carries the paper between them. The money is lost in the seams — a referral letter that was
never reissued, a non-covered MRI paid at 30% instead of 20%, a ₩850,000 claim that meets a
₩200,000 cap and leaves the patient to work out why.

CareRelay makes that relay explicit. Every stage is answered by the party that owns it, each
one publishes what it decided and why, and the arithmetic is a pure function you can check by
hand. The insurer is not a mock inside the page: its policy is published in its own network
definition next door, and the page prices the claim with those numbers.

## What you see on the page

| Panel | What it shows |
| --- | --- |
| Stage strip | The four stages — intake, documents, pharmacy, claim — each marked done, held, skipped or pending, and which party answered it. |
| Bill, line by line | Every billed line with its class (급여 / 비급여), its amount and whether the clinic or the pharmacy billed it. |
| What the policy pays | Total, split, patient coinsurance, deductible, insurer share before caps, payout and the gap, plus a bar that puts the bill, the cap and the payout on one scale. |
| The relay, stage by stage | Each party's entry: what it found, the figures it returned, and a *why* with the arithmetic. |
| Document set | The documents the claim type needs, which are on file and which are missing, with an **Attach** button on anything missing. |
| Outcome | The payout, the policy id and the two final moves: **File the claim** and **Revoke the relay**, both confirmed and version-checked. |
| Insurer handshake | Which insurer policy is in force, read from the peer network's published files, with a SHA-256 of the definition and the read time. |
| Claim book | Filed claims and revoked relays, kept in this browser. |

## The four bills, with real numbers

These are the numbers the page produces; nothing is scripted.

| Bill | Billed | Coinsurance (20% 급여 / 30% 비급여) | Deductible | Insurer share | Cap that binds | Pays | Patient carries |
| --- | ---: | ---: | ---: | ---: | --- | ---: | ---: |
| Brain MRI, outpatient | ₩850,000 | ₩230,000 | ₩10,000 | ₩610,000 | ₩200,000 per visit | **₩200,000** | ₩650,000 |
| Asthma follow-up + pharmacy | ₩68,000 | ₩15,200 | ₩10,000 | ₩42,800 | none | **₩42,800** | ₩25,200 |
| Knee CT, referral lost | ₩260,000 | ₩65,000 | ₩10,000 | ₩185,000 | none — held for the paper | **₩0 now, ₩185,000 on attach** | ₩260,000 until then |
| Your own bill (form default) | ₩300,000 | ₩72,000 | ₩10,000 | ₩218,000 | ₩200,000 per visit | **₩200,000** | ₩100,000 |

The MRI is the case the site is built around: the bill is **4.25×** the per-visit cap, so
₩410,000 of the insurer's share sits above it. That is also why the insurer issues a payment
statement (보험금 지급내역서): the gap has to be on paper for a secondary policy or a tax
record. The page derives that need from the settlement, it is not a sentence pasted into the
HTML.

## How a stage works

1. **Intake** — the patient portal logs the visit and the bill, covered (급여) and non-covered
   (비급여) kept apart, because the policy prices them at different rates. A bill whose parts
   do not add up is refused here, with both figures named: that is the most common reason a real
   claim comes back.
2. **Documents** — the hospital desk assembles the set the insurer's rule asks for that claim
   type: receipt and itemized statement always, a prescription for a pharmacy claim, a referral
   letter for an imaging claim. One missing is a **hold**, not a refusal: the payout is computed
   and waits, so the visitor sees what the paper is worth before chasing it.
3. **Pharmacy** — the prescription is filled, the counseling is recorded, and the drug cost
   stays on the same bill. A visit with no prescription shows the stage as skipped rather than
   hiding it: an empty stage is information too.
4. **Claim** — the insurer's review agent applies the published policy and returns the payout,
   the cap that binds, the gap, and whether a payment statement is needed.

The money is one pure function, `adjudicate()`:

```
patientShare = 20% × covered + 30% × non-covered
gross        = eligible − patientShare − deductible(visit type)
payable      = min(gross, per-visit cap, what is left of the annual cap)
gap          = billed − payable
```

Nothing depends on a document, a clock or a random number, so the same bill always produces the
same payout and a test can assert the exact won.

## Architecture

```text
                     visitor's browser (no server, no key held by us)
 ┌──────────────────────────────────────────────────────────────────────────────┐
 │ index.html · styles.css         the paper-and-teal relay board               │
 │      │                                                                       │
 │      ├── app.js                 page object: relay state, rendering, actions │
 │      │      │                                                                │
 │      │      ├── relay.js        adjudicate · stages · documents · summarize  │
 │      │      ├── scenarios.js    four bills, stage specs, the published policy │
 │      │      └── site-actions.js 8 website_* tools ──► runtime/ (nsDeploy,    │
 │      │                                                BYOK chat, patched)    │
 │      └── site.js                mounts the assistant, owns both confirm dialogs│
 │                                                                              │
 │ agent-manifest.json · carerelay.network.json · links.json · agent-mcp.json    │
 │ .well-known/nsdeploy*.json · bridge/action-bridge.html (other sites call us)  │
 └──────────────────────────────────────────────────────────────────────────────┘
            │ reads before it prices a claim       │ other agent sites call
            ▼                                      ▼
 ┌───────────────────────────────────┐  ┌────────────────────────────────────────┐
 │ peer/  — the insurer's own site   │  │ a caller's visitor: runs our network   │
 │ agent-manifest.json               │  │ in their browser, on their key, with   │
 │ insurer.network.json  (metadata.  │  │ the one read our bridge shares         │
 │   claim_policy: the rules)        │  └────────────────────────────────────────┘
 │ bridge/bridge-actions.js          │
 │   get_claim_policy · get_claim_quote                                          │
 └───────────────────────────────────┘
```

The insurer's rules are **not** in this page. At boot the page reads the peer's
`agent-manifest.json`, then the network definition it names, and takes `metadata.claim_policy`
from it. The chip says whether the published policy or this bundle's copy is in force, so a
failed read is never passed off as a live one.

## The published surface

| File | What it is |
| --- | --- |
| `agent-manifest.json` | Network `carerelay`, front agent `carerelay_agent`, section 3.3 discovery fields |
| `carerelay.network.json` | The two agents and their instructions, built from `carerelay.hocon` |
| `links.json` · `agent-mcp.json` · `.well-known/nsdeploy*.json` | Discovery, with no peer binding (this network calls no partner) |
| `bridge/action-bridge.html` · `bridge/bridge-actions.js` | The action bridge another agent site loads; it shares one read, `get_relay_protocol` |
| `peer/agent-manifest.json` · `peer/insurer.network.json` | The insurer's own agentic site, network `insurer`, with `metadata.claim_policy` |
| `peer/bridge/bridge-actions.js` | The insurer's two shared reads: `get_claim_policy`, `get_claim_quote` |

Network URLs:

- relay desk — `…/carerelay-open-agentic-web/carerelay`
- insurer peer — `…/carerelay-open-agentic-web/peer/insurer`

## Agent surface

| Action | Effect | What it does |
| --- | --- | --- |
| `get_relay_state` | read | The relay, every stage, the bill, the documents, the settlement and the claim book |
| `list_scenarios` | read | The four bills with their splits, claim types and document sets |
| `get_relay_protocol` | read | The stages, the money rules, the document rules and where the insurer's policy lives |
| `estimate_claim` | read | Prices a bill without touching the relay |
| `start_care_relay` | write | Opens a scenario or the visitor's own bill and runs the stages |
| `attach_document` | write | Puts a missing document on file and resumes a held relay |
| `submit_insurance_claim` | irreversible | Files the claim — site dialog, `expectedVersion`, read-only pre-check |
| `revoke_care_relay` | irreversible | Revokes the relay — site dialog, `expectedVersion`, read-only pre-check |

The two writes change only what the page shows, and the page's own buttons reach the same
methods. The two irreversible actions are offered to a model only when the page can show its
own confirmation dialog, and a chat form that bundles one of them runs nothing.

## The insurer peer

`peer/` is a complete agentic site, not a fixture. It publishes the policy in its network
definition, and its bridge shares two **reads** with the origins it lists — this site's
published origin and the two loopback origins the local check uses. No wildcard.

- `get_claim_policy` — coinsurance, deductible, caps, what is left of the annual cap, the
  document rule per claim type, and when a payment statement is issued;
- `get_claim_quote` — the insurer's answer to a claim, computed by the same engine the page
  runs, so another site's patient agent gets the same numbers this page shows.

It shares no write: nothing on the insurer side can be changed by another site's agent.
Checked with the starter's checker (peer on its own port):

```shell
node agentic-web-starter/skills/agentify-website/scripts/check_partner.mjs \
  http://127.0.0.1:8098/insurer --origin http://127.0.0.1:8099
# Read: /agent-manifest.json (200) · /insurer.network.json (200) · /links.json (200)
#       /bridge/action-bridge.html (200) · /runtime/action-bridge.js (200)
#       /bridge/agent-manifest.json (200) · /bridge/bridge-actions.js (200)
# OK: http://127.0.0.1:8098/insurer can be called from http://127.0.0.1:8099.
```

In production the same check runs against
`…/carerelay-open-agentic-web/peer/insurer` with `--origin https://taegeom0901.github.io`.

To try it as a genuinely separate origin, serve the peer on another port and point the page at
it in the **Peer folder** field (the page, not the model, chooses which origin it reads):

```shell
node agentic-web-starter/skills/agentify-website/scripts/serve_site.mjs carerelay --port 8099
node agentic-web-starter/skills/agentify-website/scripts/serve_site.mjs carerelay/peer --port 8098
# in the page's Peer folder field: http://127.0.0.1:8098/
```

## Security and conformance

The bundle is audited with **AgentGuard** (entry 1) — the same `collect()` + `analyze()` engine
that grades any agentic site, reading these public files and never running them. This is a
**self-audit, not an independent certification**: the auditor and the audited share an author,
so the score shows what the published artifacts satisfy — not a third-party verdict:

| Site | Score | Grade | Checks |
| --- | ---: | --- | --- |
| CareRelay desk | **100/100** | self-audit | 30 pass · 0 warn · 0 fail · 0 skipped |
| CareRelay Insurer Desk (peer) | **100/100** | self-audit | 30 pass · 0 warn · 0 fail · 0 skipped |

| Dimension | Weight | Desk | Peer |
| --- | ---: | ---: | ---: |
| Manifest & discovery | 18 | 100 | 100 |
| Cross-origin exposure | 14 | 100 | 100 |
| Network definition | 18 | 100 | 100 |
| Private context (`sly_data`) | 14 | 100 | 100 |
| Action safety | 16 | 100 | 100 |
| Peer & consent | 12 | 100 | 100 |
| Inference & limits | 8 | 100 | 100 |

The full report, with every finding and the SHA-256 of every artifact, is in
[`audit/carerelay-audit.md`](audit/carerelay-audit.md) and
[`audit/carerelay-audit.json`](audit/carerelay-audit.json).

The design decisions behind the score:

- **Effects are honest.** Four reads, two writes, two irreversible actions; no action that
  mutates is declared a read.
- **Irreversible means irreversible.** Both final moves have a site-owned `<dialog>` in
  `site.js`, a read-only pre-check (`checkSubmitClaim`, `checkRevokeRelay`) that runs before the
  dialog opens, and an `expectedVersion` guard that refuses a stale view after the visitor
  confirms. The page's own buttons ask through the same dialog as the assistant, so a visitor
  and a model are confirmed by the same words.
- **No patient identifier is carried.** The network declares no `sly_data` allow rule at all —
  the strongest form — and writes the boundary down anyway: `never_forward` names the resident
  registration number, the phone number, the bank account, the address, the name and the
  diagnosis code. A claim is priced from the bill, never from who the patient is; the
  instructions tell the model never to ask for any of them.
- **The peer policy is closed.** `allowed_peers` is empty and `peer_policy.mode` is `closed`,
  because this network calls nobody at runtime. Reading the insurer's files is the page's
  decision, so the payout never waits on a second model.
- **The bridges share reads only, with exact origins.** `callerOrigins` names
  `https://taegeom0901.github.io` and the two loopback origins, never `"*"`. No write is shared
  from either side.
- **The insurer publishes its own numbers.** The policy in `metadata.claim_policy` is
  byte-for-byte the object `scenarios.js` carries, and a test fails if the two ever drift.

## Run it locally

Node.js 22 or newer. No build step, no dependencies.

```shell
# from the folder that contains carerelay/
node agentic-web-starter/skills/agentify-website/scripts/serve_site.mjs carerelay --port 8099
# open http://127.0.0.1:8099/
```

The page works without an AI key: the four stages, the settlement, the documents and the claim
all run in the page. Add a key in **⚙ AI model settings** only to talk to the assistant.

### Build and check the networks

```shell
cd carerelay
SKILL=../agentic-web-starter/skills/agentify-website/scripts
node $SKILL/build_network.mjs carerelay.hocon --manifest agent-manifest.json --check
node $SKILL/build_network.mjs peer/insurer.hocon --manifest peer/agent-manifest.json --check
```

The peer's build prints one warning on purpose: it has no `cruse` block, because the insurer
desk has no chat surface of its own — it answers a caller's agent, whose page renders the reply.

### Test

```shell
node --test "tests/*.test.mjs"
```

62 tests, no provider and no network: the real runtime, the real page, the real engine and the
real published files, read from disk.

- `tests/relay.test.mjs` (24) — the bill validation, the settlement arithmetic on all four
  bills, the per-visit and annual caps, an excluded line, the document rule per claim type, the
  stages of every scenario, the hold and the resume, determinism, and that the peer's published
  policy cannot drift from this bundle's copy.
- `tests/carerelay.test.mjs` (30) — the network and its grounding rules; every action name, its
  effect and its manifest entry; the bridge sharing only the protocol read; the boot demo; the
  four bills in the form; the peer handshake and its fallback; the insurer's quote; the read and
  write tools as model tools inside a 20,000-character budget; the held claim that cannot be
  filed; both irreversible actions through the runtime (dialog words, decline, Escape, stale
  version, refused calls opening no dialog, bundled forms, a partner's action getting the
  runtime's dialog); the page's own controls; and the claim book.
- `tests/peer.test.mjs` (4) — the insurer's network, its published policy, its quote (paid, held,
  refused), and that its own tools and its bridge share reads only with exact origins.
- `tests/audit.test.mjs` (4) — AgentGuard's scanner over both sites at 100/100, that the rubric
  still discriminates when the manifest is withheld, and that re-scoring stored artifacts gives
  the same result.

### Re-run the audit

```shell
node tools/audit_carerelay.mjs --write
```

It serves both folders from disk the way a CORS-enabled host would, runs AgentGuard's engine,
prints every non-passing finding, and rewrites `audit/`.

## Limits (read these)

- **Nothing is filed with a real insurer.** CareRelay files nothing, transmits nothing, moves no
  money, issues no payment statement and decides no real coverage. A filed claim is a record in
  this browser, priced by a demo policy. It is a worked example of a relay, not an insurance
  product.
- **The policy is a simplified model.** A real fourth-generation Korean policy has age bands, a
  non-covered special clause, annual visit limits and insurer-specific rules. The published
  policy here keeps the shape — two coinsurance rates, a fixed deductible, a per-visit cap, an
  annual cap, a document rule — and states every number so the arithmetic can be checked.
- **The numbers are not a quote.** Two insurers, or two years, produce different payouts on the
  same receipt. The value of the page is that each figure is traceable to the rule that made it.
- **One bill, one visitor per browser.** There is no server, so no two people share a relay, and
  the claim book lives in `localStorage`.
- **No patient identity is collected.** No resident number, phone number, address, insurance
  policy number or card. That is why the site can price a bill without an account — and why it
  could never file a real claim, which needs all of them.
- **The insurer's policy is public by design.** That is what lets a patient agent price a claim
  from any origin. A real insurer that wanted its adjudication private would publish a policy
  service instead — an interesting extension, not something this bundle pretends to do.
- **The assistant needs a key.** The chat runs on the visitor's own provider key (BYOK); the
  relay itself does not.
- **Static hosting only**, with the patched nsDeploy runtime in `runtime/`. The network file,
  instructions included, is public.
- **Not a certification of anything.** The 100/100 is a self-audit: a score of these public
  artifacts at scan time against AgentGuard's published rubric, produced by the same code path
  as any other audit but by the same author. Treat it as a regression check, not a verdict.

## Repository layout

```text
index.html · styles.css           the relay board
app.js                            page object: state, rendering, operations, peer reader
relay.js                          the pure engine: adjudication, stages, documents
scenarios.js                      stage and document specs, four bills, the claim policy
site-actions.js                   the eight website_* tools
site.js                           assistant mount and the two confirmation dialogs
chat-follow.js                    keeps the chat scrolled to the newest message
carerelay.hocon                   source of truth for the network
carerelay.network.json            built, resolved network (do not edit by hand)
agent-manifest.json               public bundle manifest
links.json · agent-mcp.json · .well-known/   discovery files
bridge/                           generated bridge page + the one read it shares
peer/                             the insurer's own agentic site (network `insurer`)
audit/                            AgentGuard reports for both sites
tools/audit_carerelay.mjs         re-runs the audit
tools/check_ids.mjs               every id the scripts ask for exists in index.html
tools/sim.mjs                     prints every bill's relay, stage by stage
tools/browser_check.mjs           runs the page's boot path and auto-start without a browser
tests/                            62 tests: engine, page, actions, dialogs, peer, audit
runtime/ · peer/runtime/          nsDeploy browser runtime (Apache 2.0, unmodified copy)
DEMO_SCRIPT_2MIN.md               the two-minute demo, with a 30-second cut
```

## Hosting

GitHub Pages serves the public artifacts with `Access-Control-Allow-Origin: *` (verified),
which is what makes the peer callable by other agent sites. If you host elsewhere, send that
header for `agent-manifest.json`, `carerelay.network.json`, `links.json`, `agent-mcp.json`, both
`.well-known` files **and the same six under `peer/`**, never send `X-Frame-Options` for
`bridge/` or `peer/bridge/`, and serve each `runtime/sandbox-worker.js` with
`Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'`.
`_headers` holds those rules for Netlify and Cloudflare Pages.

## License

MIT. `runtime/` is a copy of the nsDeploy browser runtime, Apache 2.0; see `runtime/LICENSE.txt`.
