// Prints every published scenario's relay, stage by stage, with the money at the end.
//
//   node tools/sim.mjs
//
import {CLAIM_POLICY, SCENARIOS} from "../scenarios.js";
import {buildRelay, missingDocuments, runRelay, summarize, won} from "../relay.js";

for (const scenario of SCENARIOS) {
  const relay = buildRelay(scenario, {}, CLAIM_POLICY);
  runRelay(relay);
  const summary = summarize(relay);
  console.log("=== " + scenario.id + " → " + relay.status + " · billed " + won(relay.bill.total));
  for (const entry of summary.timeline) {
    console.log("  " + entry.stage.padEnd(9) + " " + entry.actor.padEnd(9) + " " + entry.kind.padEnd(10) + " " + entry.headline);
  }
  const settlement = summary.settlement;
  console.log(
    "  money: coinsurance " + won(settlement.coinsurance.patientShare)
    + " · deductible " + won(settlement.deductible)
    + " · gross " + won(settlement.gross)
    + " · cap " + won(settlement.perVisit.cap)
    + " · pay " + won(settlement.payable)
    + " · gap " + won(settlement.gap)
    + " · binding " + settlement.binding,
  );
  if (missingDocuments(relay.documents).length) {
    console.log("  held for: " + missingDocuments(relay.documents).map((document) => document.id).join(", "));
  }
  if (settlement.paymentStatement.needed) {
    console.log("  payment statement: " + settlement.paymentStatement.reason);
  }
}
