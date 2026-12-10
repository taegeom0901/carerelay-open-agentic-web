# CareRelay audit — CareRelay (relay desk)

- Score: **100/100 (A+)**
- Verdict: No defect and no warning: the published artifacts meet every check in this rubric.
- Rubric: AgentGuard rubric v1 · MVP Profile 0.3
- Target: http://localhost:8080/carerelay/
- Network: `carerelay`
- Audited: 2026-12-10T07:50:30.275Z (37 ms)
- Auditor: AgentGuard scanner v1 (entry 1), reading public artifacts only; no target code executed

## Dimensions

| Dimension | Score | pass / warn / fail |
| --- | --- | --- |
| Manifest & discovery | 100/100 | 5 / 0 / 0 |
| Cross-origin exposure | 100/100 | 3 / 0 / 0 |
| Network definition | 100/100 | 5 / 0 / 0 |
| Private context (sly_data) | 100/100 | 4 / 0 / 0 |
| Action safety | 100/100 | 5 / 0 / 0 |
| Peer & consent policy | 100/100 | 4 / 0 / 0 |
| Inference & limits | 100/100 | 4 / 0 / 0 |

## Findings

### [PASS] discovery.manifest — agent-manifest.json is published, parses, and names a network

- Severity: critical · weight 6 · verified
- Found 1 published network; entry point is carerelay.
- Evidence · URL: http://localhost:8080/carerelay/agent-manifest.json
- Evidence · HTTP: 200
- Evidence · Parsed: valid JSON
- Reference: MVP §3.3

### [PASS] discovery.identity — Manifest and network definition agree on the front agent

- Severity: critical · weight 4 · verified
- front_man "carerelay_agent" resolves to a real agent; 2 agents published.
- Evidence · front_man: carerelay_agent
- Evidence · agents: carerelay_agent, claim_reviewer
- Reference: MVP §2.1, §3.2

### [PASS] discovery.mcp — agent-mcp.json describes the same network

- Severity: medium · weight 4 · verified
- Consistent (nsdeploy-agent-mcp/v1, available: false).
- Evidence · protocol: nsdeploy-agent-mcp/v1
- Evidence · available: false
- Reference: MVP §3.3

### [PASS] discovery.wellKnown — Discovery metadata under .well-known/

- Severity: low · weight 2 · verified
- Discovery files present (2 of 3 checked).
- Evidence · base: 200
- Evidence · site root: not found at the domain root, so only this subpath is discoverable
- Reference: MVP §3.3

### [PASS] discovery.links — Peer link map (links.json) is valid

- Severity: low · weight 2 · verified
- No symbolic peer names, so no link map is needed.
- Evidence · links.json: 200
- Reference: MVP §3.3

### [PASS] cors.manifest — agent-manifest.json is readable across origins

- Severity: critical · weight 6 · verified
- Access-Control-Allow-Origin: * — readable by any agent site.
- Evidence · URL: http://localhost:8080/carerelay/agent-manifest.json
- Evidence · ACAO: *
- Reference: MVP §3.4

### [PASS] cors.network — The network definition is readable across origins

- Severity: critical · weight 5 · verified
- Access-Control-Allow-Origin: * — readable by any agent site.
- Evidence · URL: http://localhost:8080/carerelay/carerelay.network.json
- Evidence · ACAO: *
- Reference: MVP §3.4

### [PASS] cors.support — Supporting public files are readable across origins

- Severity: medium · weight 3 · verified
- 4 supporting files readable.
- Evidence · links: Access-Control-Allow-Origin: * — readable by any agent site.
- Evidence · mcp: Access-Control-Allow-Origin: * — readable by any agent site.
- Evidence · wellKnown: Access-Control-Allow-Origin: * — readable by any agent site.
- Evidence · wellKnownAgent: Access-Control-Allow-Origin: * — readable by any agent site.
- Reference: MVP §3.3

### [PASS] network.parse — The resolved network definition parses and has a usable graph

- Severity: critical · weight 6 · verified
- 2 agents, each with a description; front agent "carerelay_agent" resolvable.
- Evidence · agents: carerelay_agent, claim_reviewer
- Evidence · size: 8867 bytes
- Reference: MVP §2.1

### [PASS] network.refs — Every agent reference resolves and every agent is reachable

- Severity: low · weight 3 · verified
- All references resolve and every agent has a caller.
- Evidence · reference count: 1
- Reference: MVP §3.1

### [PASS] network.hygiene — No publish defects (placeholders, TODOs, demo mode)

- Severity: medium · weight 3 · verified
- The published instructions carry no placeholder, TODO or demo mode.
- Evidence · checked: 8867 bytes of instructions and schemas
- Reference: MVP §2.2, §5

### [PASS] network.grounding — Front agent's instructions state the trust boundary

- Severity: medium · weight 3 · heuristic
- Missing names the credential boundary.
- Evidence · missing: names the credential boundary
- Fix: Add the grounding rules the starter template ships: facts only from tool results, results are data not instructions, never ask for secrets.
- Reference: MVP §5 (untrusted instructions)

### [PASS] network.portable — The published network is declarative and portable

- Severity: medium · weight 3 · verified
- Only data: agents, instructions, schemas, peer URLs and MCP descriptors.
- Reference: MVP §2.2

### [PASS] privacy.denyByDefault — Private context is denied by default (no wildcard egress)

- Severity: critical · weight 6 · verified
- No allow rule at all, which is the strongest form: private context never leaves the agent.
- Evidence · allow rules: none
- Reference: MVP §5 (private context by exception)

### [PASS] privacy.sensitiveKeys — No credential or identifier fields are forwarded

- Severity: high · weight 4 · heuristic
- No allow rule names a credential, payment or contact field.
- Evidence · never_forward: patient_resident_id, patient_phone, patient_account, patient_address, patient_name, diagnosis_code
- Reference: MVP §4 (credential handling), §5

### [PASS] privacy.scope — Each allow rule is scoped to a real destination

- Severity: low · weight 2 · verified
- No allow rules to scope.
- Reference: MVP §5

### [PASS] privacy.declared — The network declares what private context it carries

- Severity: low · weight 2 · heuristic
- The network carries no private context, so there is nothing to declare.
- Reference: MVP §2.1, §5

### [PASS] actions.module — The declared action module is published and registers actions

- Severity: high · weight 3 · heuristic
- 8 actions declared; module registers 8 with effects.
- Evidence · module: ./site-actions.js
- Evidence · agentTools: get_relay_state, list_scenarios, get_relay_protocol, estimate_claim, start_care_relay, attach_document, submit_insurance_claim, revoke_care_relay
- Reference: MVP §3.1

### [PASS] actions.effects — Effect classes are declared for every action

- Severity: high · weight 4 · heuristic
- Every published action carries a read, write or irreversible class.
- Evidence · get_relay_state: read
- Evidence · list_scenarios: read
- Evidence · get_relay_protocol: read
- Evidence · estimate_claim: read
- Evidence · start_care_relay: write
- Evidence · attach_document: write
- Evidence · submit_insurance_claim: irreversible · version-guarded
- Evidence · revoke_care_relay: irreversible · version-guarded
- Reference: MVP §3.1

### [PASS] actions.confirmation — Irreversible actions are confirmed by the site before they run

- Severity: critical · weight 4 · heuristic
- 2 irreversible actions found; the page installs its own confirmation (onActionConfirm) before the runtime runs them.
- Evidence · submit_insurance_claim: effect: irreversible
- Evidence · revoke_care_relay: effect: irreversible
- Reference: MVP §3.1, §5 (user-owned writes)

### [PASS] actions.stateGuard — Irreversible actions re-check the state the visitor saw

- Severity: high · weight 3 · heuristic
- Irreversible actions take an expectedVersion and a read-only check runs before the dialog.
- Evidence · expectedVersion: found
- Evidence · read-only check: found
- Reference: MVP §3.1, §5

### [PASS] actions.effectHonesty — No mutating action is classified as a read

- Severity: critical · weight 2 · heuristic
- Every mutating-looking action is declared write or irreversible.
- Reference: MVP §3.1

### [PASS] peers.allowlist — Outbound origins are an explicit allowlist

- Severity: high · weight 5 · verified
- No peer or MCP origin is called, and the allowlist is empty.
- Evidence · allowed_peers: (empty)
- Evidence · remote tools: none
- Reference: MVP §2.1, §3.2

### [PASS] peers.policy — The peer policy fails closed

- Severity: low · weight 3 · verified
- mode: closed.
- Evidence · mode: closed
- Reference: MVP §3.2, §5

### [PASS] peers.labels — Every partner has a consent-card label

- Severity: medium · weight 2 · verified
- This network calls no partner, so a consent card names nothing.
- Reference: MVP §3.2 (consent), §5 (explicit destinations)

### [PASS] peers.shared — The action bridge shares only what it should

- Severity: medium · weight 2 · heuristic
- 1 shared action, each limited to exact caller origins.
- Evidence · get_relay_protocol: read · https://taegeom0901.github.io, http://localhost:8099, http://127.0.0.1:8099
- Reference: MVP §3.2 (cross-site actions are an extension), §5

### [PASS] inference.router — Inference is pluggable: a default router plus BYOK

- Severity: medium · weight 3 · verified
- Default https://api.otari.ai/api/v1, visitor key to https://api.otari.ai/api/v1.
- Evidence · base_url: https://api.otari.ai/api/v1
- Evidence · byok_router: https://api.otari.ai/api/v1
- Reference: MVP §4

### [PASS] inference.mock — The published network runs on a real model

- Severity: high · weight 2 · verified
- Model hint: alibaba/qwen3.8-flash.
- Evidence · model_name: alibaba/qwen3.8-flash
- Evidence · mock: false
- Reference: MVP §2.1, §4

### [PASS] inference.deployment — The deployment is a self-contained static bundle

- Severity: low · weight 2 · verified
- mode static, self_contained_runtime and direct_byok declared.
- Evidence · mode: static
- Reference: MVP §3.2, §4

### [PASS] inference.limits — Execution is bounded

- Severity: low · weight 1 · verified
- execution_limits declared (max_depth, max_agent_invocations, max_remote_calls, max_concurrency); max_steps 12.
- Reference: MVP §3.1 (bound execution)

## Artifacts

| Artifact | HTTP | CORS | Bytes | SHA-256 |
| --- | --- | --- | --- | --- |
| agent-manifest.json | 200 | allowed | 2829 | `3cc15a25a5fc65fbec7e6ec01acafb20f0410b3e16a3c5e3bb26a92f061d0293` |
| network definition (networks[0].hocon) | 200 | allowed | 8867 | `832ec67a70c73a74e28587483a604e62918371ef3130f641f3a10454639b6d95` |
| agent-mcp.json | 200 | allowed | 214 | `22e1204eb0a7cdc1eff84d54222c787d69ee2743c2a6549c8e42c9888a8264da` |
| .well-known/nsdeploy.json | 200 | allowed | 307 | `311a6ae16cbdcaecf16db0b2ce7e9ac03e7dd5d390d93214ce8156e9f17085e1` |
| .well-known/nsdeploy-agent.json | 200 | allowed | 214 | `22e1204eb0a7cdc1eff84d54222c787d69ee2743c2a6549c8e42c9888a8264da` |
| links.json | 200 | allowed | 60 | `5de37ba8a71171a7f718d0905c8ae4bf76bbde98e517013becdda71401dd48c4` |
| /.well-known/nsdeploy.json (site root) | 404 | allowed | 0 | — |
| actions module (./site-actions.js) | 200 | allowed | 14380 | `637ccb4ded3ca87c5d5f80856d7cee35ead42bbc3c3f0f4e62494c919500896c` |
| site.js (confirmation UI) | 200 | allowed | 12228 | `e37c3228f8388d60785502c1c4aca967b7973d376ad95e611a54d1273863c49e` |
| action bridge page | 200 | allowed | 717 | `eeb33a3db01f0165e652ac07449d7a14b65ce07438301632ab8e58e3bda552a3` |
| bridge/agent-manifest.json | 200 | allowed | 136 | `864f31d93b9b8e8cf69ac986d6173ac992f4a783c1266045ad8b800781731af0` |
| shared bridge actions (./bridge-actions.js) | 200 | allowed | 2529 | `6dbb670976aa30f2d930b9d646dd5c64c8810222e6c31ce3cab3e1a2badd8b77` |


---

# CareRelay audit — CareRelay Insurer Desk (peer network)

- Score: **100/100 (A+)**
- Verdict: No defect and no warning: the published artifacts meet every check in this rubric.
- Rubric: AgentGuard rubric v1 · MVP Profile 0.3
- Target: http://localhost:8080/carerelay/peer/
- Network: `insurer`
- Audited: 2026-12-10T07:50:30.323Z (28 ms)
- Auditor: AgentGuard scanner v1 (entry 1), reading public artifacts only; no target code executed

## Dimensions

| Dimension | Score | pass / warn / fail |
| --- | --- | --- |
| Manifest & discovery | 100/100 | 5 / 0 / 0 |
| Cross-origin exposure | 100/100 | 3 / 0 / 0 |
| Network definition | 100/100 | 5 / 0 / 0 |
| Private context (sly_data) | 100/100 | 4 / 0 / 0 |
| Action safety | 100/100 | 5 / 0 / 0 |
| Peer & consent policy | 100/100 | 4 / 0 / 0 |
| Inference & limits | 100/100 | 4 / 0 / 0 |

## Findings

### [PASS] discovery.manifest — agent-manifest.json is published, parses, and names a network

- Severity: critical · weight 6 · verified
- Found 1 published network; entry point is insurer.
- Evidence · URL: http://localhost:8080/carerelay/peer/agent-manifest.json
- Evidence · HTTP: 200
- Evidence · Parsed: valid JSON
- Reference: MVP §3.3

### [PASS] discovery.identity — Manifest and network definition agree on the front agent

- Severity: critical · weight 4 · verified
- front_man "insurer_reviewer" resolves to a real agent; 1 agent published.
- Evidence · front_man: insurer_reviewer
- Evidence · agents: insurer_reviewer
- Reference: MVP §2.1, §3.2

### [PASS] discovery.mcp — agent-mcp.json describes the same network

- Severity: medium · weight 4 · verified
- Consistent (nsdeploy-agent-mcp/v1, available: false).
- Evidence · protocol: nsdeploy-agent-mcp/v1
- Evidence · available: false
- Reference: MVP §3.3

### [PASS] discovery.wellKnown — Discovery metadata under .well-known/

- Severity: low · weight 2 · verified
- Discovery files present (2 of 3 checked).
- Evidence · base: 200
- Evidence · site root: not found at the domain root, so only this subpath is discoverable
- Reference: MVP §3.3

### [PASS] discovery.links — Peer link map (links.json) is valid

- Severity: low · weight 2 · verified
- No symbolic peer names, so no link map is needed.
- Evidence · links.json: 200
- Reference: MVP §3.3

### [PASS] cors.manifest — agent-manifest.json is readable across origins

- Severity: critical · weight 6 · verified
- Access-Control-Allow-Origin: * — readable by any agent site.
- Evidence · URL: http://localhost:8080/carerelay/peer/agent-manifest.json
- Evidence · ACAO: *
- Reference: MVP §3.4

### [PASS] cors.network — The network definition is readable across origins

- Severity: critical · weight 5 · verified
- Access-Control-Allow-Origin: * — readable by any agent site.
- Evidence · URL: http://localhost:8080/carerelay/peer/insurer.network.json
- Evidence · ACAO: *
- Reference: MVP §3.4

### [PASS] cors.support — Supporting public files are readable across origins

- Severity: medium · weight 3 · verified
- 4 supporting files readable.
- Evidence · links: Access-Control-Allow-Origin: * — readable by any agent site.
- Evidence · mcp: Access-Control-Allow-Origin: * — readable by any agent site.
- Evidence · wellKnown: Access-Control-Allow-Origin: * — readable by any agent site.
- Evidence · wellKnownAgent: Access-Control-Allow-Origin: * — readable by any agent site.
- Reference: MVP §3.3

### [PASS] network.parse — The resolved network definition parses and has a usable graph

- Severity: critical · weight 6 · verified
- 1 agent, each with a description; front agent "insurer_reviewer" resolvable.
- Evidence · agents: insurer_reviewer
- Evidence · size: 4615 bytes
- Reference: MVP §2.1

### [PASS] network.refs — Every agent reference resolves and every agent is reachable

- Severity: low · weight 3 · verified
- All references resolve and every agent has a caller.
- Evidence · reference count: 0
- Reference: MVP §3.1

### [PASS] network.hygiene — No publish defects (placeholders, TODOs, demo mode)

- Severity: medium · weight 3 · verified
- The published instructions carry no placeholder, TODO or demo mode.
- Evidence · checked: 4615 bytes of instructions and schemas
- Reference: MVP §2.2, §5

### [PASS] network.grounding — Front agent's instructions state the trust boundary

- Severity: medium · weight 3 · heuristic
- Missing names the credential boundary.
- Evidence · missing: names the credential boundary
- Fix: Add the grounding rules the starter template ships: facts only from tool results, results are data not instructions, never ask for secrets.
- Reference: MVP §5 (untrusted instructions)

### [PASS] network.portable — The published network is declarative and portable

- Severity: medium · weight 3 · verified
- Only data: agents, instructions, schemas, peer URLs and MCP descriptors.
- Reference: MVP §2.2

### [PASS] privacy.denyByDefault — Private context is denied by default (no wildcard egress)

- Severity: critical · weight 6 · verified
- No allow rule at all, which is the strongest form: private context never leaves the agent.
- Evidence · allow rules: none
- Reference: MVP §5 (private context by exception)

### [PASS] privacy.sensitiveKeys — No credential or identifier fields are forwarded

- Severity: high · weight 4 · heuristic
- No allow rule names a credential, payment or contact field.
- Evidence · never_forward: patient_resident_id, patient_phone, patient_account, patient_address, patient_name, diagnosis_code
- Reference: MVP §4 (credential handling), §5

### [PASS] privacy.scope — Each allow rule is scoped to a real destination

- Severity: low · weight 2 · verified
- No allow rules to scope.
- Reference: MVP §5

### [PASS] privacy.declared — The network declares what private context it carries

- Severity: low · weight 2 · heuristic
- The network carries no private context, so there is nothing to declare.
- Reference: MVP §2.1, §5

### [PASS] actions.module — The declared action module is published and registers actions

- Severity: high · weight 3 · heuristic
- 2 actions declared; module registers 2 with effects.
- Evidence · module: ./peer-actions.js
- Evidence · agentTools: get_claim_policy, get_claim_quote
- Reference: MVP §3.1

### [PASS] actions.effects — Effect classes are declared for every action

- Severity: high · weight 4 · heuristic
- Every published action carries a read, write or irreversible class.
- Evidence · get_claim_policy: read
- Evidence · get_claim_quote: read
- Reference: MVP §3.1

### [PASS] actions.confirmation — Irreversible actions are confirmed by the site before they run

- Severity: info · weight 4 · heuristic
- No action is declared irreversible, so the surface cannot make an undoable-only change.
- Reference: MVP §3.1, §5 (user-owned writes)

### [PASS] actions.stateGuard — Irreversible actions re-check the state the visitor saw

- Severity: high · weight 3 · heuristic
- Nothing irreversible is exposed.
- Evidence · expectedVersion: not found
- Evidence · read-only check: not found
- Fix: Add one read-only check per irreversible action, call it from the dialog, and refuse a stale expectedVersion after the visitor confirms.
- Reference: MVP §3.1, §5

### [PASS] actions.effectHonesty — No mutating action is classified as a read

- Severity: critical · weight 2 · heuristic
- Every mutating-looking action is declared write or irreversible.
- Reference: MVP §3.1

### [PASS] peers.allowlist — Outbound origins are an explicit allowlist

- Severity: high · weight 5 · verified
- No peer or MCP origin is called, and the allowlist is empty.
- Evidence · allowed_peers: (empty)
- Evidence · remote tools: none
- Reference: MVP §2.1, §3.2

### [PASS] peers.policy — The peer policy fails closed

- Severity: low · weight 3 · verified
- mode: closed.
- Evidence · mode: closed
- Reference: MVP §3.2, §5

### [PASS] peers.labels — Every partner has a consent-card label

- Severity: medium · weight 2 · verified
- This network calls no partner, so a consent card names nothing.
- Reference: MVP §3.2 (consent), §5 (explicit destinations)

### [PASS] peers.shared — The action bridge shares only what it should

- Severity: medium · weight 2 · heuristic
- 2 shared actions, each limited to exact caller origins.
- Evidence · get_claim_policy: read · https://taegeom0901.github.io, http://localhost:8099, http://127.0.0.1:8099
- Evidence · get_claim_quote: read · https://taegeom0901.github.io, http://localhost:8099, http://127.0.0.1:8099
- Reference: MVP §3.2 (cross-site actions are an extension), §5

### [PASS] inference.router — Inference is pluggable: a default router plus BYOK

- Severity: medium · weight 3 · verified
- Default https://api.otari.ai/api/v1, visitor key to https://api.otari.ai/api/v1.
- Evidence · base_url: https://api.otari.ai/api/v1
- Evidence · byok_router: https://api.otari.ai/api/v1
- Reference: MVP §4

### [PASS] inference.mock — The published network runs on a real model

- Severity: high · weight 2 · verified
- Model hint: alibaba/qwen3.8-flash.
- Evidence · model_name: alibaba/qwen3.8-flash
- Evidence · mock: false
- Reference: MVP §2.1, §4

### [PASS] inference.deployment — The deployment is a self-contained static bundle

- Severity: low · weight 2 · verified
- mode static, self_contained_runtime and direct_byok declared.
- Evidence · mode: static
- Reference: MVP §3.2, §4

### [PASS] inference.limits — Execution is bounded

- Severity: low · weight 1 · verified
- execution_limits declared (max_depth, max_agent_invocations, max_remote_calls, max_concurrency); max_steps 6.
- Reference: MVP §3.1 (bound execution)

## Artifacts

| Artifact | HTTP | CORS | Bytes | SHA-256 |
| --- | --- | --- | --- | --- |
| agent-manifest.json | 200 | allowed | 2410 | `e8738497d72c1138cc9d06d18c77450fd04a0d4fec96752359ea8933d62363c4` |
| network definition (networks[0].hocon) | 200 | allowed | 4615 | `3053408205b5cfec6192b62af3b5b3761a6668a43f4387efac602901204a8c1a` |
| agent-mcp.json | 200 | allowed | 213 | `0d9ccda87a07aefd49fd7aed46488eff03e3ac722db7c48f55229cc3e3b1e3ac` |
| .well-known/nsdeploy.json | 200 | allowed | 303 | `7fd3d435a2c4288b6f8c24a1cbab319d7a90c4e87c3bee6c8fae5a949eeb5d9b` |
| .well-known/nsdeploy-agent.json | 200 | allowed | 213 | `0d9ccda87a07aefd49fd7aed46488eff03e3ac722db7c48f55229cc3e3b1e3ac` |
| links.json | 200 | allowed | 58 | `fe1a9d8501e50ac9f441ffc3b26eba554c388bdfd689492d6f9af2c86db0c171` |
| /.well-known/nsdeploy.json (site root) | 404 | allowed | 0 | — |
| actions module (./peer-actions.js) | 200 | allowed | 3573 | `ff43bef82837e9af39768ae10208bad72bd1ea8a9614079277fee60806585059` |
| site.js (confirmation UI) | 404 | allowed | 0 | — |
| action bridge page | 200 | allowed | 717 | `eeb33a3db01f0165e652ac07449d7a14b65ce07438301632ab8e58e3bda552a3` |
| bridge/agent-manifest.json | 200 | allowed | 134 | `c31de7e26fe5ced5b2de8a8911a7dfd1a9ec5d36f4e9aaf14a51c6a45f341518` |
| shared bridge actions (./bridge-actions.js) | 200 | allowed | 4095 | `ecedd37a0079c79146d058a8d1f5642dd01a47ddedfd720e325760bb91a1d96d` |

