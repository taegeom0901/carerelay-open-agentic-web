// Registers CareRelay's own operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module"; only the names in
// "actions.agentTools" become model tools, called website_<name>.
//
// Every action wraps a method on App.page, the page object app.js exports, so the assistant
// and the page's own buttons share one set of rules: the caps are the insurer's published
// caps, a held claim cannot be filed, and only the page decides when the relay takes another
// stage.

import {App} from "./app.js";
import {DOCUMENT_SPECS, SCENARIOS, STAGES, VISIT_TYPES, relayProtocol} from "./scenarios.js";

/**
 * CareRelay's eight operations: four reads, two writes, and the two irreversible ones that
 * close a relay.
 */
class SiteActions {
  /**
   * Register every action with the runtime.
   * @param actions The registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(SiteActions.relayStateAction());
    actions.register(SiteActions.listScenariosAction());
    actions.register(SiteActions.protocolAction());
    actions.register(SiteActions.estimateAction());
    actions.register(SiteActions.startRelayAction());
    actions.register(SiteActions.attachAction());
    actions.register(SiteActions.submitClaimAction());
    actions.register(SiteActions.revokeAction());
  }

  /**
   * @return The read that returns the relay's state.
   */
  static relayStateAction() {
    return {
      name: "get_relay_state",
      description: "Read the relay on the page: its status, every stage so far with the numbers that party returned, the bill line by line, the document set, the settlement (coinsurance, deductible, insurer share, caps, payout, gap and whether the insurer's payment statement is needed), what the insurer peer last published when its files were read, and the claim book in this browser. Call it before answering any question about the bill or the payout, and again in each turn that needs it: the visitor can press the page's buttons too.",
      effect: "read",
      inputSchema: {type: "object", properties: {}, additionalProperties: false},
      execute: SiteActions.readState,
    };
  }

  /**
   * @return A fresh copy of the page's state.
   */
  static readState() {
    return App.page.getState();
  }

  /**
   * @return The read that lists the bills a visitor can run.
   */
  static listScenariosAction() {
    return {
      name: "list_scenarios",
      description: "List the four bills this page publishes — an outpatient MRI, an asthma visit with a pharmacy stop, an imaging claim with a lost referral letter and the visitor's own bill — each with its total, covered and non-covered split, its claim type and the documents it starts with. Read it before naming a bill's amount, and before starting a relay whose numbers the visitor has not given. Changes nothing.",
      effect: "read",
      inputSchema: {type: "object", properties: {}, additionalProperties: false},
      execute: SiteActions.listScenarios,
    };
  }

  /**
   * @return The scenarios, with their splits and document sets.
   */
  static listScenarios() {
    return {
      scenarios: SCENARIOS.map((scenario) => ({
        id: scenario.id,
        category: scenario.category,
        title: scenario.title,
        subtitle: scenario.subtitle,
        visitType: scenario.visitType,
        claimType: scenario.claimType,
        total: scenario.bill.total,
        covered: scenario.bill.covered,
        nonCovered: scenario.bill.nonCovered,
        documents: Object.keys(scenario.documents || {}).filter((id) => scenario.documents[id]),
        isCustom: Boolean(scenario.isCustom),
      })),
      stages: STAGES.map((stage) => ({id: stage.id, label: stage.label, party: stage.party})),
      documents: DOCUMENT_SPECS.map((spec) => ({id: spec.id, label: spec.label, korean: spec.korean, issuedBy: spec.issuedBy})),
      visitTypes: VISIT_TYPES.map((type) => ({...type})),
      note: "A scenario's total is what the hospital billed, never what the insurer pays: the payout comes out of the published policy.",
    };
  }

  /**
   * @return The read that publishes the relay rules.
   */
  static protocolAction() {
    return {
      name: "get_relay_protocol",
      description: "Read CareRelay's relay protocol: the four stages and the party that answers each, the document set every claim type needs, how the payout is worked out (coinsurance, deductible, per-visit and annual caps), when the insurer issues a payment statement, and the URL of the insurer peer whose published policy the page prices claims with. This is public data, identical for every visitor: nothing here belongs to one patient. Read it before explaining the rules, or before telling another site what this page does.",
      effect: "read",
      inputSchema: {type: "object", properties: {}, additionalProperties: false},
      execute: SiteActions.protocol,
    };
  }

  /**
   * @return The protocol, as published.
   */
  static protocol() {
    return relayProtocol();
  }

  /**
   * @return The read that prices a bill without changing anything.
   */
  static estimateAction() {
    return {
      name: "estimate_claim",
      description: "Price a bill against the policy in force without changing the relay: pass the total, the covered (급여) and non-covered (비급여) amounts and the visit type, and get back the coinsurance, the deductible, the insurer's share, the caps that bind, the payout, the gap the patient carries, and whether a payment statement is needed. Any amount left out is taken from the bill on the page. Read it before telling the visitor what a bill would pay, and before starting a relay on their numbers.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          total: {type: "number", minimum: 1, description: "The bill total in won. Leave it out to use the bill on the page."},
          covered: {type: "number", minimum: 0, description: "The covered (급여) part in won."},
          nonCovered: {type: "number", minimum: 0, description: "The non-covered (비급여) part in won."},
          visitType: {type: "string", enum: ["outpatient", "inpatient"], description: "Outpatient or inpatient; it selects the deductible and the per-visit cap."},
          claimType: {type: "string", enum: ["visit", "prescription", "imaging"], description: "The claim type whose document rule applies. Leave it out to use the relay's own."},
        },
      },
      execute: SiteActions.estimate,
    };
  }

  /**
   * @param args A partial bill.
   * @return The settlement, or the site's refusal.
   */
  static estimate(args) {
    return App.page.evaluate(args || {});
  }

  /**
   * @return The write that opens a relay.
   */
  static startRelayAction() {
    return {
      name: "start_care_relay",
      description: "Call it only when the visitor asks to run, start or replay a relay, or to price their own bill through it. Opens one of the published scenarios, or the custom scenario with the visitor's own bill, runs its four stages, and returns the relay with the settlement, the document set and any hold. Read the scenarios first for the ids, and read the relay state first for the version. A custom bill needs the total, the covered and the non-covered amounts together; they must add up, or the site refuses with the reason. Any amount left out is taken from the scenario's own bill. Replaces the relay on the page.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          scenarioId: {type: "string", description: "A scenario id from website_list_scenarios: mri-outpatient, asthma-pharmacy, lost-referral or custom."},
          total: {type: "number", minimum: 1, description: "The bill total in won, for a custom bill."},
          covered: {type: "number", minimum: 0, description: "The covered (급여) part in won."},
          nonCovered: {type: "number", minimum: 0, description: "The non-covered (비급여) part in won."},
          visitType: {type: "string", enum: ["outpatient", "inpatient"], description: "Outpatient or inpatient."},
          documents: {
            type: "object",
            additionalProperties: false,
            description: "Which documents are on file. Any document left out is treated as missing.",
            properties: {
              receipt: {type: "boolean"},
              itemized: {type: "boolean"},
              referral: {type: "boolean"},
              prescription: {type: "boolean"},
            },
          },
          claimType: {type: "string", enum: ["visit", "prescription", "imaging"], description: "The claim type. Leave it out and it follows from the scenario, or from the documents for a custom bill."},
          note: {type: "string", description: "One line about this visit, shown in the intake entry."},
        },
      },
      execute: SiteActions.startRelay,
    };
  }

  /**
   * @param args {scenarioId, total, covered, nonCovered, visitType, documents, claimType, note}
   * @return The opened relay, or the site's refusal.
   */
  static startRelay(args) {
    const options = {scenarioId: args.scenarioId};
    const amounts = [args.total, args.covered, args.nonCovered];
    const given = amounts.filter((value) => value !== undefined).length;
    if (given > 0 && given < 3) {
      return {
        ok: false,
        reason: "A bill needs its total, its covered part and its non-covered part together: they have to add up, and two of the three cannot be checked. Give all three, or none to use the scenario's own bill.",
      };
    }
    if (given === 3) {
      options.bill = {total: args.total, covered: args.covered, nonCovered: args.nonCovered};
    }
    if (args.visitType !== undefined) {
      options.visitType = args.visitType;
    }
    if (args.documents !== undefined) {
      options.documents = args.documents;
    }
    if (args.claimType !== undefined) {
      options.claimType = args.claimType;
    }
    if (args.note !== undefined) {
      options.note = args.note;
    }
    const opened = App.page.openRelay(options);
    if (!opened.ok) {
      return opened;
    }
    return App.page.finishRelay();
  }

  /**
   * @return The write that attaches a missing document.
   */
  static attachAction() {
    return {
      name: "attach_document",
      description: "Call it only when the visitor asks to attach a document, or tells you one has arrived. Puts a missing document on file for the open relay; when nothing else is missing, the held claim resumes and finishes at the payout that was already computed. It refuses a document the claim type does not ask for, one already on file, and a relay that is filed or revoked, with the reason. A document is a record in this browser: nothing is uploaded anywhere.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["documentId"],
        properties: {
          documentId: {type: "string", enum: ["receipt", "itemized", "referral", "prescription"], description: "The document to put on file."},
        },
      },
      execute: SiteActions.attach,
    };
  }

  /**
   * @param args {documentId}
   * @return The relay after the attach.
   */
  static attach(args) {
    return App.page.attach({documentId: args.documentId});
  }

  /**
   * @return The irreversible action that files the claim.
   */
  static submitClaimAction() {
    return {
      name: "submit_insurance_claim",
      description: "File the claim the relay prepared. This cannot be undone: a filed claim cannot be reopened, edited or revoked, and the filing is recorded in this browser only — nothing is transmitted to an insurer. Only call it when the visitor asks in so many words to file, submit or send the claim, and only after calling website_get_relay_state in the same turn: this needs the current expectedVersion, and an earlier turn's version is refused. The page runs checkSubmitClaim() first, shows the visitor the hospital, the patient and the payout before anything is recorded, and asks them; a held relay, a stale expectedVersion and a relay that has not reached the claim stage are refused. Returns the claim id and the payout.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["expectedVersion"],
        properties: {
          expectedVersion: {
            type: "integer",
            minimum: 0,
            description: "The page version from website_get_relay_state in this same turn.",
          },
        },
      },
      execute: SiteActions.submitClaim,
    };
  }

  /**
   * @param args {expectedVersion}
   * @return The filed claim, or the site's refusal.
   */
  static submitClaim(args) {
    return App.page.submitClaim({expectedVersion: args.expectedVersion});
  }

  /**
   * @return The irreversible action that revokes the relay.
   */
  static revokeAction() {
    return {
      name: "revoke_care_relay",
      description: "Close the relay without filing: the patient withdraws it. This cannot be undone, and the stages stay on the timeline as a record. Only call it when the visitor asks to revoke, cancel, stop or withdraw the relay, and only after calling website_get_relay_state in the same turn: this needs the current expectedVersion. The page runs checkRevokeRelay() first, names the relay and its state, and asks the visitor; a stale expectedVersion is refused and nothing is closed. A filed claim cannot be revoked this way.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["expectedVersion"],
        properties: {
          expectedVersion: {
            type: "integer",
            minimum: 0,
            description: "The page version from website_get_relay_state in this same turn.",
          },
        },
      },
      execute: SiteActions.revoke,
    };
  }

  /**
   * @param args {expectedVersion}
   * @return The revoked relay, or the site's refusal.
   */
  static revoke(args) {
    return App.page.revokeRelay({expectedVersion: args.expectedVersion});
  }
}

export const registerActions = SiteActions.registerActions;
