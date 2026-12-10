// The insurer desk, on its own: the policy it publishes, the answer it gives, and the reads
// its bridge shares with other origins.
//
// These tests import the peer's own modules directly, so the desk is checked as a published
// site with its own manifest, network and bridge — not only through the page that reads it.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {AgentNetwork, validateNetwork} from "../runtime/kernel.js";
import {CLAIM_POLICY} from "../scenarios.js";
import {InsurerDesk} from "../peer/insurer-desk.js";
import {registerActions as registerPeerActions} from "../peer/peer-actions.js";
import {registerActions as registerPeerBridge} from "../peer/bridge/bridge-actions.js";

const PEER = "http://localhost:8080/carerelay/peer/";

/** @return {Promise<object>} The peer's network and manifest, as published. */
async function loadPeer() {
  const config = JSON.parse(await readFile(new URL("../peer/insurer.network.json", import.meta.url), "utf8"));
  const manifest = JSON.parse(await readFile(new URL("../peer/agent-manifest.json", import.meta.url), "utf8"));
  return {config: config, manifest: manifest, network: new AgentNetwork(config, "insurer")};
}

test("the insurer network is valid and publishes the policy this bundle carries", async () => {
  const loaded = await loadPeer();
  assert.deepEqual(validateNetwork(loaded.network).errors, []);
  assert.equal(loaded.network.findFrontMan(), "insurer_reviewer");
  assert.deepEqual(loaded.config.metadata.claim_policy, CLAIM_POLICY);
  assert.deepEqual(loaded.manifest.allowed_peers, []);
  assert.equal(loaded.manifest.peer_policy.mode, "closed");
  assert.deepEqual(loaded.manifest.actions.agentTools, ["get_claim_policy", "get_claim_quote"]);
  const instructions = loaded.network.getAgentSpec("insurer_reviewer").instructions;
  assert.ok(instructions.includes("Never ask for a resident registration number"));
  assert.ok(instructions.includes("files nothing"));
});

test("the desk's quote pays the MRI at the cap and holds a lost referral", () => {
  const mri = InsurerDesk.quote({scenarioId: "mri-outpatient"});
  assert.equal(mri.ok, true);
  assert.equal(mri.held, false);
  assert.equal(mri.settlement.payable, 200000);
  assert.equal(mri.settlement.binding, "per-visit");
  assert.match(mri.answer, /Payable: ₩200,000/);
  const held = InsurerDesk.quote({scenarioId: "lost-referral"});
  assert.equal(held.held, true);
  assert.deepEqual(held.documents.missing, ["referral"]);
  assert.equal(held.settlement.payable, 185000, "A held claim still has its payout computed.");
  assert.match(held.answer, /^Held: referral missing/);
  const custom = InsurerDesk.quote({bill: {total: 100000, covered: 100000, nonCovered: 0}, documents: {receipt: true, itemized: true}});
  assert.equal(custom.ok, true);
  assert.equal(custom.settlement.payable, 70000);
});

test("the desk refuses a claim it cannot check, and answers the same claim the same way", () => {
  const mismatch = InsurerDesk.quote({bill: {total: 300000, covered: 100000, nonCovered: 100000}});
  assert.equal(mismatch.ok, false);
  assert.match(mismatch.reason, /does not add up/);
  const nothing = InsurerDesk.quote({});
  assert.equal(nothing.ok, false);
  assert.match(nothing.reason, /A claim is needed/);
  assert.deepEqual(InsurerDesk.quote({scenarioId: "asthma-pharmacy"}), InsurerDesk.quote({scenarioId: "asthma-pharmacy"}));
  const policy = InsurerDesk.policy();
  assert.equal(policy.policy.id, CLAIM_POLICY.id);
  assert.equal(policy.caps.remaining, 4620000);
  assert.deepEqual(policy.documents.imaging, ["receipt", "itemized", "referral"]);
});

test("the peer's own actions and bridge share reads only, with exact origins", async () => {
  const own = [];
  await registerPeerActions({register: (definition) => own.push(definition)});
  assert.deepEqual(own.map((definition) => definition.name), ["get_claim_policy", "get_claim_quote"]);
  for (const definition of own) {
    assert.equal(definition.effect, "read");
    assert.equal(definition.availability, undefined, "The desk's own tools are local-only, not bridged.");
  }
  const shared = [];
  await registerPeerBridge({register: (definition) => shared.push(definition)});
  assert.deepEqual(shared.map((definition) => definition.name), ["get_claim_policy", "get_claim_quote"]);
  for (const definition of shared) {
    assert.equal(definition.effect, "read");
    assert.equal(definition.availability, "bridge");
    assert.ok(definition.callerOrigins.length > 0);
    assert.ok(!definition.callerOrigins.includes("*"));
    assert.ok(definition.callerOrigins.includes("https://taegeom0901.github.io"));
  }
  const quoted = await shared[1].execute({scenarioId: "mri-outpatient"}, null);
  assert.equal(quoted.settlement.payable, 200000);
});
