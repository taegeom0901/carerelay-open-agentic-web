// CareRelay's relay engine, on its own: the bill, the money, the stages.
//
// Run: node --test "tests/*.test.mjs"   (Node 22 does not accept a bare folder.)
// Pure functions only: no DOM, no network, no clock.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {
  CLAIM_POLICY,
  SCENARIOS,
  STAGES,
  findScenario,
  publishedClaimPolicy,
  requiredDocuments,
} from "../scenarios.js";
import {
  adjudicate,
  advanceStage,
  attachDocument,
  buildDocuments,
  buildRelay,
  claimTypeFor,
  missingDocuments,
  pharmacyCost,
  runRelay,
  settlementBar,
  summarize,
  validateBill,
  won,
} from "../relay.js";

/** @param id A scenario id. @return {object} A relay for it, run to the end. */
function run(id) {
  const relay = buildRelay(findScenario(id), {}, CLAIM_POLICY);
  runRelay(relay);
  return relay;
}

// ------------------------------------------------------------------ the bill

test("a bill that adds up is accepted, with the amounts it names", () => {
  assert.deepEqual(validateBill({total: 850000, covered: 250000, nonCovered: 600000}), {ok: true});
  assert.deepEqual(validateBill({total: 1000, covered: 1000, nonCovered: 0}), {ok: true});
});

test("a split that does not add up is refused, and the reason shows both figures", () => {
  const refused = validateBill({total: 850000, covered: 250000, nonCovered: 500000});
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /₩750,000/);
  assert.match(refused.reason, /₩850,000/);
  assert.match(refused.reason, /does not add up/);
});

test("a zero, negative or absurd bill is refused", () => {
  assert.match(validateBill({total: 0, covered: 0, nonCovered: 0}).reason, /above zero/);
  assert.match(validateBill({total: -100, covered: 0, nonCovered: 0}).reason, /cannot be negative/);
  assert.match(validateBill({total: 200000000, covered: 200000000, nonCovered: 0}).reason, /demo/);
  assert.match(validateBill(null).reason, /A bill is needed/);
});

// ----------------------------------------------------------------- the money

test("the ₩850,000 MRI pays ₩200,000: coinsurance, deductible, then the per-visit cap", () => {
  const settlement = adjudicate(findScenario("mri-outpatient").bill, {visitType: "outpatient"});
  assert.equal(settlement.coinsurance.coveredShare, 50000);
  assert.equal(settlement.coinsurance.nonCoveredShare, 180000);
  assert.equal(settlement.coinsurance.patientShare, 230000);
  assert.equal(settlement.deductible, 10000);
  assert.equal(settlement.gross, 610000);
  assert.equal(settlement.perVisit.cap, 200000);
  assert.equal(settlement.perVisit.gap, 410000);
  assert.equal(settlement.payable, 200000);
  assert.equal(settlement.gap, 650000);
  assert.equal(settlement.binding, "per-visit");
  assert.equal(settlement.paymentStatement.needed, true);
  assert.match(settlement.paymentStatement.reason, /outpatient cap of ₩200,000/);
  assert.match(settlement.paymentStatement.reason, /지급내역서/);
  assert.equal(settlement.notes.length, 5);
});

test("the ₩68,000 asthma visit pays ₩42,800 and needs no payment statement", () => {
  const settlement = adjudicate(findScenario("asthma-pharmacy").bill, {visitType: "outpatient"});
  assert.equal(settlement.coinsurance.patientShare, 15200);
  assert.equal(settlement.gross, 42800);
  assert.equal(settlement.payable, 42800);
  assert.equal(settlement.gap, 25200);
  assert.equal(settlement.binding, "none");
  assert.equal(settlement.paymentStatement.needed, false);
  assert.match(settlement.paymentStatement.reason, /Not needed/);
});

test("an inpatient claim has no per-visit deductible and a ₩500,000 cap", () => {
  const settlement = adjudicate(findScenario("mri-outpatient").bill, {visitType: "inpatient"});
  assert.equal(settlement.deductible, 0);
  assert.equal(settlement.perVisit.cap, 500000);
  assert.equal(settlement.gross, 620000);
  assert.equal(settlement.payable, 500000);
  assert.equal(settlement.gap, 350000);
});

test("when little is left of the annual cap, that cap is what binds", () => {
  const tight = {...publishedClaimPolicy(), alreadyPaidThisYear: 4980000};
  const settlement = adjudicate(findScenario("asthma-pharmacy").bill, {policy: tight, visitType: "outpatient"});
  assert.equal(settlement.annual.remaining, 20000);
  assert.equal(settlement.perVisit.gap, 0);
  assert.equal(settlement.annual.gap, 22800);
  assert.equal(settlement.payable, 20000);
  assert.equal(settlement.gap, 48000);
  assert.equal(settlement.binding, "annual");
  assert.match(settlement.paymentStatement.reason, /annual cap/);
});

test("an excluded line is never paid, and says so", () => {
  const bill = {
    total: 400000,
    covered: 200000,
    nonCovered: 100000,
    excluded: 100000,
    lines: [
      {id: "a", label: "Covered care", amount: 200000, coverage: "covered"},
      {id: "b", label: "Non-covered care", amount: 100000, coverage: "nonCovered"},
      {id: "c", label: "Cosmetic line", amount: 100000, coverage: "excluded"},
    ],
  };
  assert.equal(validateBill(bill).ok, true);
  const settlement = adjudicate(bill, {visitType: "outpatient"});
  assert.equal(settlement.excluded, 100000);
  assert.equal(settlement.eligible, 300000);
  assert.equal(settlement.payable, 200000);
  assert.equal(settlement.gap, 200000);
  assert.equal(settlement.paymentStatement.needed, true);
  assert.match(settlement.paymentStatement.reason, /excluded item/);
  assert.ok(settlement.notes.some((note) => note.includes("Excluded items")));
});

test("the same bill always produces the same settlement", () => {
  const bill = findScenario("asthma-pharmacy").bill;
  assert.deepEqual(adjudicate(bill, {visitType: "outpatient"}), adjudicate(bill, {visitType: "outpatient"}));
});

test("the bar puts the bill, the cap and the payout on one scale", () => {
  const bar = settlementBar(adjudicate(findScenario("mri-outpatient").bill, {visitType: "outpatient"}));
  assert.equal(bar.total, 850000);
  assert.equal(bar.cap, 200000);
  assert.equal(bar.payable, 200000);
  assert.equal(bar.totalPercent, 100);
  assert.equal(bar.capPercent, 23.5);
  assert.equal(bar.payablePercent, 23.5);
  assert.deepEqual(settlementBar(null), {total: 0, cap: 0, payable: 0, scale: 1, totalPercent: 0, capPercent: 0, payablePercent: 0});
});

test("won reads as the page shows it", () => {
  assert.equal(won(850000), "₩850,000");
  assert.equal(won(0), "₩0");
  assert.equal(won(42800.4), "₩42,800");
  assert.equal(won(undefined), "—");
});

// ------------------------------------------------------------- the documents

test("each claim type asks for its own documents, and a missing one is named", () => {
  assert.deepEqual(requiredDocuments(CLAIM_POLICY, "visit"), ["receipt", "itemized"]);
  assert.deepEqual(requiredDocuments(CLAIM_POLICY, "prescription"), ["receipt", "itemized", "prescription"]);
  assert.deepEqual(requiredDocuments(CLAIM_POLICY, "imaging"), ["receipt", "itemized", "referral"]);
  const documents = buildDocuments("imaging", {receipt: true, itemized: true, referral: false}, CLAIM_POLICY);
  assert.equal(documents.length, 3);
  assert.deepEqual(missingDocuments(documents).map((document) => document.id), ["referral"]);
  assert.equal(documents[2].korean, "진료의뢰서");
});

test("a claim type follows the documents when nobody names one", () => {
  assert.equal(claimTypeFor({receipt: true, itemized: true}), "visit");
  assert.equal(claimTypeFor({receipt: true, prescription: true}), "prescription");
  assert.equal(claimTypeFor({receipt: true, referral: true, prescription: true}), "imaging");
});

// ---------------------------------------------------------------- the stages

test("every scenario's lines add up to its own total and split", () => {
  for (const scenario of SCENARIOS) {
    const bill = scenario.bill;
    const covered = bill.lines.filter((line) => line.coverage === "covered").reduce((sum, line) => sum + line.amount, 0);
    const nonCovered = bill.lines.filter((line) => line.coverage === "nonCovered").reduce((sum, line) => sum + line.amount, 0);
    assert.equal(covered, bill.covered, `${scenario.id}: covered lines are ${covered}, the bill says ${bill.covered}`);
    assert.equal(nonCovered, bill.nonCovered, `${scenario.id}: non-covered lines are ${nonCovered}, the bill says ${bill.nonCovered}`);
    assert.equal(bill.total, covered + nonCovered, `${scenario.id}: total is not the sum of its lines`);
    assert.equal(validateBill(bill).ok, true, `${scenario.id} is not a valid bill`);
  }
});

test("a relay runs four stages, one per party, and ends ready to file", () => {
  const relay = run("mri-outpatient");
  assert.equal(relay.status, "ready");
  assert.equal(relay.stageIndex, STAGES.length);
  assert.deepEqual(relay.timeline.map((entry) => entry.stage), ["intake", "documents", "pharmacy", "claim"]);
  assert.deepEqual(relay.timeline.map((entry) => entry.actor), ["portal", "hospital", "pharmacy", "insurer"]);
  assert.deepEqual(relay.stages.map((stage) => stage.status), ["done", "done", "skipped", "done"]);
  assert.equal(relay.settlement.payable, 200000);
  assert.equal(relay.claimId, "");
});

test("the asthma relay carries the prescription and the counseling", () => {
  const relay = run("asthma-pharmacy");
  const pharmacy = relay.timeline.find((entry) => entry.stage === "pharmacy");
  assert.equal(pharmacy.kind, "counsel");
  assert.match(pharmacy.headline, /2 items/);
  assert.ok(pharmacy.numbers.some((number) => number.label === "Drug cost" && number.value === "₩26,000"));
  assert.equal(pharmacy.notes.length, 4);
  assert.equal(pharmacyCost(relay.bill), 26000);
  const claim = relay.timeline.find((entry) => entry.stage === "claim");
  assert.equal(claim.numbers.find((number) => number.label === "Payable").value, "₩42,800");
  assert.equal(claim.status, "ok", "An uncapped payout is not a warning.");
});

test("the MRI's pharmacy stage is shown as skipped, not hidden", () => {
  const relay = run("mri-outpatient");
  const pharmacy = relay.timeline.find((entry) => entry.stage === "pharmacy");
  assert.equal(pharmacy.kind, "skip");
  assert.equal(pharmacy.status, "skipped");
  assert.match(pharmacy.headline, /No prescription/);
});

test("the lost referral holds the relay at the document stage with the payout waiting", () => {
  const relay = run("lost-referral");
  assert.equal(relay.status, "held");
  assert.deepEqual(relay.timeline.map((entry) => entry.kind), ["record", "hold"]);
  assert.equal(relay.stages[1].status, "hold");
  assert.equal(relay.stages[2].status, "pending");
  assert.equal(relay.settlement.payable, 185000, "The payout is computed even while the claim is held.");
  assert.deepEqual(missingDocuments(relay.documents).map((document) => document.id), ["referral"]);
  assert.match(relay.holdReason, /진료의뢰서/);
  const hold = relay.timeline[1];
  assert.equal(hold.numbers.find((number) => number.label === "Waiting").value, "₩185,000");
  assert.ok(hold.notes.some((note) => note.includes("records office")));
});

test("attaching the referral resumes the held relay and pays the same ₩185,000", () => {
  const relay = run("lost-referral");
  const attached = attachDocument(relay, "referral");
  assert.equal(attached.ok, true);
  assert.equal(attached.resumed, true);
  assert.equal(attached.payout, 185000);
  assert.equal(relay.status, "ready");
  assert.deepEqual(relay.timeline.map((entry) => entry.kind), ["record", "hold", "resume", "check", "counsel", "adjudicate"]);
  assert.equal(relay.settlement.payable, 185000);
  assert.equal(relay.settlement.paymentStatement.needed, false);
});

test("attaching refuses a document the claim does not ask for, or one already on file", () => {
  const relay = run("lost-referral");
  const unknown = attachDocument(relay, "prescription");
  assert.equal(unknown.ok, false);
  assert.match(unknown.reason, /not one of them/);
  assert.equal(relay.status, "held", "A refused attach changes nothing.");
  attachDocument(relay, "referral");
  const again = attachDocument(relay, "referral");
  assert.equal(again.ok, false);
  assert.match(again.reason, /already on file/);
  assert.equal(attachDocument(null, "referral").ok, false);
});

test("a sustained run cannot go past the last stage", () => {
  const relay = run("asthma-pharmacy");
  assert.equal(advanceStage(relay), null);
  assert.equal(runRelay(relay).stageIndex, STAGES.length);
  assert.equal(relay.timeline.length, 4);
});

test("the summarize read carries the stages, the documents, the settlement and the bar", () => {
  const summary = summarize(run("asthma-pharmacy"));
  assert.equal(summary.status, "ready");
  assert.equal(summary.claimType, "prescription");
  assert.equal(summary.documents.length, 3);
  assert.deepEqual(summary.missingDocuments, []);
  assert.equal(summary.bill.total, 68000);
  assert.equal(summary.bill.lines.length, 5);
  assert.equal(summary.settlement.payable, 42800);
  assert.equal(summary.bar.payable, 42800);
  assert.equal(summary.timeline.length, 4);
  assert.equal(summary.maxStages, 4);
  assert.ok(summary.timeline[3].numbers.some((number) => number.label === "Gap" && number.value === "₩25,200"));
});

// --------------------------------------------------------- the published policy

test("the insurer's published policy is the one this bundle carries", async () => {
  const network = JSON.parse(await readFile(new URL("../peer/insurer.network.json", import.meta.url), "utf8"));
  assert.equal(network.metadata.claim_protocol, "carerelay-insurer-policy/v1");
  assert.deepEqual(network.metadata.claim_policy, CLAIM_POLICY, "peer/insurer.network.json and scenarios.js have drifted.");
  assert.deepEqual(publishedClaimPolicy(), CLAIM_POLICY);
  const copy = publishedClaimPolicy();
  copy.visitCap.outpatient = 1;
  assert.equal(CLAIM_POLICY.visitCap.outpatient, 200000, "publishedClaimPolicy() must be a copy.");
});

test("the relay uses the policy it is handed, not the bundled one", () => {
  const generous = {...publishedClaimPolicy(), visitCap: {outpatient: 900000, inpatient: 900000}};
  const relay = buildRelay(findScenario("mri-outpatient"), {}, generous);
  runRelay(relay);
  assert.equal(relay.settlement.payable, 610000, "A bigger cap pays the insurer's whole share.");
  assert.equal(relay.settlement.binding, "none");
  assert.equal(relay.policy.visitCap.outpatient, 900000);
});
