// Registers the insurer desk's own operations with the agent runtime.
// peer/agent-manifest.json loads this module through "actions.module"; only the names in
// "actions.agentTools" become model tools, called website_<name>.
//
// Both actions are reads: this desk publishes its policy and answers a claim. Nothing on
// the insurer's side can be changed from here, by this site or by a caller.

import {InsurerDesk} from "./insurer-desk.js";

/**
 * The insurer desk's two reads.
 */
class PeerActions {
  /**
   * Register every action with the runtime.
   * @param actions The registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(PeerActions.policyAction());
    actions.register(PeerActions.quoteAction());
  }

  /**
   * @return The read that publishes the policy.
   */
  static policyAction() {
    return {
      name: "get_claim_policy",
      description: "Read the policy this desk publishes: the coinsurance rates, the per-visit deductible, the outpatient and inpatient caps, what is left of the annual cap, which documents each claim type needs, and when a payment statement is issued. Changes nothing and belongs to no patient. Call it before telling a caller what this insurer will accept or pay.",
      effect: "read",
      inputSchema: {type: "object", properties: {}, additionalProperties: false},
      execute: PeerActions.policy,
    };
  }

  /**
   * @return The published policy.
   */
  static policy() {
    return InsurerDesk.policy();
  }

  /**
   * @return The read that answers a claim.
   */
  static quoteAction() {
    return {
      name: "get_claim_quote",
      description: "Answer a claim with this insurer's own rules, without changing anything: pass a scenario id or a bill (total, covered, non-covered), the visit type and which documents are on file, and get back the coinsurance, the deductible, the insurer's share, the cap that binds, the payout, the gap, and whether the claim is held for a missing document. Call it before telling a caller what this insurer would do with a claim.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          scenarioId: {type: "string", description: "A CareRelay scenario id: mri-outpatient, asthma-pharmacy, lost-referral or custom."},
          bill: {
            type: "object",
            additionalProperties: false,
            description: "The claim's bill, if it is not one of the published scenarios.",
            properties: {
              total: {type: "number", minimum: 1},
              covered: {type: "number", minimum: 0},
              nonCovered: {type: "number", minimum: 0},
            },
          },
          visitType: {type: "string", enum: ["outpatient", "inpatient"]},
          claimType: {type: "string", enum: ["visit", "prescription", "imaging"]},
          documents: {
            type: "object",
            additionalProperties: false,
            description: "Which required documents are on file.",
            properties: {
              receipt: {type: "boolean"},
              itemized: {type: "boolean"},
              referral: {type: "boolean"},
              prescription: {type: "boolean"},
            },
          },
        },
      },
      execute: PeerActions.quote,
    };
  }

  /**
   * @param args The claim.
   * @return The insurer's answer.
   */
  static quote(args) {
    return InsurerDesk.quote(args || {});
  }
}

export const registerActions = PeerActions.registerActions;
