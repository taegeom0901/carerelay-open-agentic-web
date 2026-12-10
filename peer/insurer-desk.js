// The insurer desk: the policy an insurer publishes, and its answer to a claim.
//
// The policy is the same object CareRelay's page carries, and it is published in
// `peer/insurer.network.json` under metadata.claim_policy, so a caller on any origin can
// read the rules it is judged by from this network's own definition.
//
// `quote()` is what this desk's bridge shares with the origins it lists: a pure function of
// the published policy and the claim the caller passes in. It writes nothing.

import {CLAIM_POLICY, SCENARIOS, copy, findScenario, requiredDocuments} from "../scenarios.js";
import {adjudicate, missingDocuments, validateBill, won} from "../relay.js";

/** The insurer's side of CareRelay. */
export class InsurerDesk {
  /**
   * @return {object} The published policy, with the document rule and the caps spelled out.
   */
  static policy() {
    const policy = copy(CLAIM_POLICY);
    return {
      protocol: "carerelay-insurer-policy/v1",
      insurer: policy.insurer,
      product: policy.product,
      policy: policy,
      caps: {
        outpatient: policy.visitCap.outpatient,
        inpatient: policy.visitCap.inpatient,
        annual: policy.annualCap,
        alreadyPaidThisYear: policy.alreadyPaidThisYear,
        remaining: Math.max(0, policy.annualCap - policy.alreadyPaidThisYear),
      },
      documents: copy(policy.documentsByClaimType),
      note: "Published so a patient agent on any origin can price a claim without asking this insurer's assistant. Nothing here is a coverage decision for a real policy.",
    };
  }

  /**
   * @param args {scenarioId, bill, visitType, claimType, documents}
   * @return {object} The insurer's answer to the claim, or a refusal.
   */
  static quote(args = {}) {
    const scenario = args.scenarioId ? findScenario(args.scenarioId) : null;
    const bill = args.bill && args.bill.total !== undefined ? args.bill : (scenario ? scenario.bill : null);
    if (!bill) {
      return {
        ok: false,
        reason: "A claim is needed: pass a scenarioId (" + SCENARIOS.map((item) => item.id).join(", ") + "), or a bill with a total, a covered part and a non-covered part.",
      };
    }
    const check = validateBill(bill);
    if (!check.ok) {
      return {ok: false, reason: check.reason};
    }
    const visitType = args.visitType === "inpatient" ? "inpatient" : (args.visitType === "outpatient" ? "outpatient" : (scenario ? scenario.visitType : "outpatient"));
    const claimType = args.claimType || (scenario ? scenario.claimType : "visit");
    const present = args.documents && typeof args.documents === "object" ? args.documents : (scenario ? scenario.documents : {receipt: true, itemized: true});
    const settlement = adjudicate(bill, {policy: CLAIM_POLICY, visitType: visitType});
    const required = requiredDocuments(CLAIM_POLICY, claimType);
    const documents = required.map((id) => ({id: id, present: Boolean(present[id]), required: true}));
    const missing = missingDocuments(documents);
    return {
      ok: true,
      policyId: CLAIM_POLICY.id,
      insurer: CLAIM_POLICY.insurer,
      claimType: claimType,
      visitType: visitType,
      settlement: settlement,
      documents: {required: required, onFile: documents.filter((document) => document.present).map((document) => document.id), missing: missing.map((document) => document.id)},
      held: missing.length > 0,
      answer: missing.length
        ? "Held: " + missing.map((document) => document.id).join(", ") + " missing. " + won(settlement.payable) + " is payable once the set is complete."
        : "Payable: " + won(settlement.payable) + " on " + won(settlement.total) + ".",
      note: "Computed from the published demo policy. This desk files nothing and pays nothing.",
    };
  }
}
