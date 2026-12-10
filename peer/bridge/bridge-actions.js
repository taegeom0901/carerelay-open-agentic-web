// The reads the insurer desk shares with other agent sites through its action bridge.
//
// bridge/agent-manifest.json loads this module in the bridge frame, on the insurer's own
// origin, with no page. A caller's visitor gets these two reads and nothing else: both are
// public — the policy is already in the network definition, and a quote is a pure function
// of that policy and the claim the caller passed in.
//
// It shares no write: nothing on the insurer side can be changed by another site's agent.

import {InsurerDesk} from "../insurer-desk.js";

/**
 * Shares the insurer's policy and its quote with any agent site that calls this network.
 */
class BridgeActions {
  /**
   * The sites allowed to call this read, as exact origins: this site's own published origin,
   * where the insurer peer lives too, and the two loopback origins the local check uses. No
   * wildcard: a read shared through the bridge names the sites it expects to be called from.
   * The same rules are public in the network definition, which any origin may read directly.
   */
  static CALLERS = ["https://taegeom0901.github.io", "http://localhost:8099", "http://127.0.0.1:8099"];

  /**
   * @param actions The registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(BridgeActions.policyAction());
    actions.register(BridgeActions.quoteAction());
  }

  /**
   * @return The shared read of the insurer's policy.
   */
  static policyAction() {
    return {
      name: "get_claim_policy",
      description: "Read the policy this insurer desk publishes: coinsurance, the per-visit deductible, the outpatient and inpatient caps, what is left of the annual cap, and which documents each claim type needs. Changes nothing and belongs to no patient. Call it before telling a caller what this insurer will pay.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: {type: "object", properties: {}, additionalProperties: false},
      execute: BridgeActions.policy,
    };
  }

  /**
   * @return The published policy.
   */
  static policy() {
    return InsurerDesk.policy();
  }

  /**
   * @return The shared read that answers a claim.
   */
  static quoteAction() {
    return {
      name: "get_claim_quote",
      description: "Answer a claim with this insurer's own rules, without changing anything: pass a scenario id or a bill, the visit type and the documents on file, and get back the coinsurance, the deductible, the cap that binds, the payout, the gap and whether the claim is held for a document. Call it before telling a caller what this insurer would do with a claim.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          scenarioId: {type: "string", description: "A CareRelay scenario id: mri-outpatient, asthma-pharmacy, lost-referral or custom."},
          bill: {
            type: "object",
            additionalProperties: false,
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
            properties: {
              receipt: {type: "boolean"},
              itemized: {type: "boolean"},
              referral: {type: "boolean"},
              prescription: {type: "boolean"},
            },
          },
        },
      },
      execute: BridgeActions.quote,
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

export const registerActions = BridgeActions.registerActions;
