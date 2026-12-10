// CareRelay's relay engine. Pure: no DOM, no network, no clock, no randomness.
//
// A bill moves through four stages — intake, documents, pharmacy, claim — and each stage is
// answered by a different party: the patient portal, the hospital desk, the pharmacy and the
// insurer's review agent. The engine decides what each stage finds, what the insurer pays,
// and where the relay stops.
//
// The money is the whole point, so it is one pure function of the bill and the published
// policy: `adjudicate()`. It applies coinsurance to both halves of a Korean bill (급여 and
// 비급여 are paid at different rates), then the per-visit deductible, then the per-visit cap
// and what is left of the annual cap. A missing document does not change the arithmetic: it
// holds the claim, and the same payout waits behind the paper.
//
// Everything here is a pure function of the relay, so the same bill always produces the same
// payout, and a test can assert the exact won.

import {
  CLAIM_POLICY,
  DOCUMENT_SPECS,
  STAGES,
  documentLabel,
  findDocument,
  findScenario,
  requiredDocuments,
} from "./scenarios.js";

/** Won in the interface: whole units, grouped, with the currency sign. */
export function won(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return "—";
  }
  return "₩" + Math.round(number).toLocaleString("en-US");
}

/**
 * Keep a number inside a range.
 * @param value The number.
 * @param low The lower bound.
 * @param high The upper bound.
 * @return {number}
 */
export function clamp(value, low, high) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return low;
  }
  return Math.min(high, Math.max(low, number));
}

/**
 * A percentage of an amount, in whole won.
 * @param amount The amount.
 * @param rate The rate, 0 to 1.
 * @return {number}
 */
export function share(amount, rate) {
  return Math.round(Number(amount) * Number(rate));
}

/**
 * Check that a bill adds up before anything is computed from it. A bill that does not add up
 * is the most common reason a real claim is rejected, so the site refuses it here rather than
 * producing a confident wrong number.
 *
 * @param bill {total, covered, nonCovered, excluded?}
 * @return {{ok: boolean, reason?: string}}
 */
export function validateBill(bill) {
  if (!bill || typeof bill !== "object") {
    return {ok: false, reason: "A bill is needed: the total, the covered part and the non-covered part."};
  }
  const total = Number(bill.total);
  const covered = Number(bill.covered);
  const nonCovered = Number(bill.nonCovered);
  const excluded = bill.excluded === undefined ? 0 : Number(bill.excluded);
  for (const [label, value] of [["total", total], ["covered", covered], ["non-covered", nonCovered], ["excluded", excluded]]) {
    if (!Number.isFinite(value)) {
      return {ok: false, reason: "The " + label + " amount must be a number of won."};
    }
    if (value < 0) {
      return {ok: false, reason: "The " + label + " amount cannot be negative."};
    }
  }
  if (total <= 0) {
    return {ok: false, reason: "The bill total must be above zero."};
  }
  if (total > 100000000) {
    return {ok: false, reason: "This page is a demo: a bill above ₩100,000,000 is refused rather than computed."};
  }
  const sum = covered + nonCovered + excluded;
  if (Math.abs(sum - total) > 1) {
    return {
      ok: false,
      reason: "The split does not add up: covered " + won(covered) + " + non-covered " + won(nonCovered)
        + (excluded ? " + excluded " + won(excluded) : "") + " = " + won(sum) + ", but the total is " + won(total) + ".",
    };
  }
  return {ok: true};
}

/**
 * Work out what an insurer pays on a bill, from the policy it publishes.
 *
 * The order is the one a Korean indemnity claim follows: coinsurance on each half, then the
 * fixed per-visit deductible, then the per-visit cap, then what remains of the annual cap.
 * Nothing here depends on the documents: a held claim pays the same number once the paper
 * arrives, which is why the page can show it before it is paid.
 *
 * @param bill {total, covered, nonCovered, excluded?, lines?}
 * @param options {policy, visitType}
 * @return {object} The settlement.
 */
export function adjudicate(bill, options = {}) {
  const policy = options.policy || CLAIM_POLICY;
  const visitType = options.visitType === "inpatient" ? "inpatient" : "outpatient";
  const total = Math.round(Number(bill.total) || 0);
  const covered = Math.round(Number(bill.covered) || 0);
  const nonCovered = Math.round(Number(bill.nonCovered) || 0);
  const lines = Array.isArray(bill.lines) ? bill.lines : [];
  const excludedLines = lines.filter((line) => line && line.coverage === "excluded");
  const excluded = excludedLines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0);
  const rates = policy.coinsurance || CLAIM_POLICY.coinsurance;
  const coveredShare = share(covered, rates.covered);
  const nonCoveredShare = share(nonCovered, rates.nonCovered);
  const patientShare = coveredShare + nonCoveredShare;
  const deductible = Math.round(Number((policy.visitDeductible || {})[visitType]) || 0);
  const eligible = covered + nonCovered;
  const gross = Math.max(0, eligible - patientShare - deductible);
  const visitCap = Math.round(Number((policy.visitCap || {})[visitType]) || 0);
  const visitPayable = Math.min(gross, visitCap);
  const perVisitGap = gross - visitPayable;
  const annualCap = Math.round(Number(policy.annualCap) || 0);
  const alreadyPaid = Math.round(Number(policy.alreadyPaidThisYear) || 0);
  const annualRemaining = Math.max(0, annualCap - alreadyPaid);
  const payable = Math.max(0, Math.min(visitPayable, annualRemaining));
  const annualGap = visitPayable - payable;
  const reduction = gross - payable;
  const binding = perVisitGap > 0 ? "per-visit" : annualGap > 0 ? "annual" : "none";
  const gap = total - payable;
  const notes = [];
  notes.push(
    "Coinsurance: " + Math.round(rates.covered * 100) + "% of covered " + won(covered) + " (" + won(coveredShare) + ") + "
    + Math.round(rates.nonCovered * 100) + "% of non-covered " + won(nonCovered) + " (" + won(nonCoveredShare) + ") = "
    + won(patientShare) + " paid by the patient.",
  );
  notes.push("Fixed " + visitType + " deductible " + won(deductible) + " applied once, after coinsurance.");
  notes.push("The insurer's share before caps is " + won(gross) + ".");
  if (perVisitGap > 0) {
    notes.push("The " + visitType + " cap of " + won(visitCap) + " binds: " + won(perVisitGap) + " sits above it and is not paid on this claim.");
  }
  notes.push(
    "Annual cap " + won(annualCap) + " with " + won(alreadyPaid) + " already paid this year leaves " + won(annualRemaining)
    + (annualGap > 0 ? "; " + won(annualGap) + " of this claim is held back by it." : "; it does not bind here."),
  );
  if (excluded > 0) {
    notes.push("Excluded items: " + won(excluded) + " of this bill is excluded and no indemnity policy pays it.");
  }
  const reasons = [];
  if (excluded > 0) {
    reasons.push(won(excluded) + " of the bill is an excluded item, which this policy never pays.");
  }
  if (perVisitGap > 0) {
    reasons.push("The " + visitType + " cap of " + won(visitCap) + " binds, so " + won(perVisitGap) + " of the insurer's share is above it.");
  }
  if (annualGap > 0) {
    reasons.push("Only " + won(annualRemaining) + " is left of the annual cap, so " + won(annualGap) + " is held back.");
  }
  const paymentStatement = {
    needed: reasons.length > 0,
    reason: reasons.length
      ? reasons.join(" ") + " The insurer's payment statement (보험금 지급내역서) puts that on paper for a secondary policy or a tax record; the relay asks for it."
      : "Not needed: the payout is the full insurer share, and the receipt already shows the patient's coinsurance.",
  };
  return {
    policyId: policy.id || CLAIM_POLICY.id,
    insurer: policy.insurer || CLAIM_POLICY.insurer,
    currency: policy.currency || "KRW",
    visitType: visitType,
    total: total,
    covered: covered,
    nonCovered: nonCovered,
    excluded: excluded,
    eligible: eligible,
    coinsurance: {
      coveredRate: rates.covered,
      nonCoveredRate: rates.nonCovered,
      coveredShare: coveredShare,
      nonCoveredShare: nonCoveredShare,
      patientShare: patientShare,
    },
    deductible: deductible,
    gross: gross,
    perVisit: {cap: visitCap, payable: visitPayable, capped: perVisitGap > 0, gap: perVisitGap},
    annual: {cap: annualCap, alreadyPaid: alreadyPaid, remaining: annualRemaining, clamped: annualGap > 0, gap: annualGap},
    payable: payable,
    gap: gap,
    reduction: reduction,
    binding: binding,
    paymentStatement: paymentStatement,
    notes: notes,
  };
}

/**
 * The bar the page draws under the settlement: the bill, the cap and what the insurer pays,
 * on one scale. Figures only; the page decides how to draw it.
 *
 * @param settlement A settlement from adjudicate().
 * @return {object} {total, cap, payable, scale, totalPercent, capPercent, payablePercent}
 */
export function settlementBar(settlement) {
  if (!settlement) {
    return {total: 0, cap: 0, payable: 0, scale: 1, totalPercent: 0, capPercent: 0, payablePercent: 0};
  }
  const cap = settlement.perVisit.cap;
  const scale = Math.max(1, settlement.total, cap, settlement.payable);
  const percent = (value) => Math.round((Math.max(0, value) / scale) * 1000) / 10;
  return {
    total: settlement.total,
    cap: cap,
    payable: settlement.payable,
    scale: scale,
    totalPercent: percent(settlement.total),
    capPercent: percent(cap),
    payablePercent: percent(settlement.payable),
  };
}

/**
 * The documents a claim starts with: the ones its claim type requires, each marked present or
 * missing, with what the hospital or the insurer issues it.
 *
 * @param claimType "visit", "prescription" or "imaging".
 * @param present A map of document id to whether it is on file.
 * @param policy The claim policy whose document rule applies.
 * @return {Array} [{id, label, korean, required, present, issuedBy}]
 */
export function buildDocuments(claimType, present, policy) {
  const required = requiredDocuments(policy || CLAIM_POLICY, claimType);
  return required.map((id) => {
    const spec = findDocument(id) || {id: id, label: String(id), korean: "", issuedBy: "hospital"};
    return {
      id: id,
      label: spec.label,
      korean: spec.korean,
      required: true,
      present: Boolean(present && present[id]),
      issuedBy: spec.issuedBy,
    };
  });
}

/**
 * @param documents A document list.
 * @return {Array} The required documents that are not on file.
 */
export function missingDocuments(documents) {
  return (documents || []).filter((document) => document.required && !document.present);
}

/**
 * Decide a claim's claim type from what the visitor has. A referral makes it an imaging
 * claim, a prescription a pharmacy claim, and anything else a plain visit.
 *
 * @param documents A map of document id to whether it is on file.
 * @return {string}
 */
export function claimTypeFor(documents) {
  if (documents && documents.referral) {
    return "imaging";
  }
  if (documents && documents.prescription) {
    return "prescription";
  }
  return "visit";
}

/**
 * Copy a bill and keep only what the engine reads.
 * @param bill A bill.
 * @return {object} {total, covered, nonCovered, excluded, lines}
 */
export function normalizeBill(bill) {
  const lines = Array.isArray(bill && bill.lines)
    ? bill.lines.map((line) => ({
        id: String(line.id || ""),
        label: String(line.label || ""),
        amount: Math.round(Number(line.amount) || 0),
        coverage: line.coverage === "nonCovered" || line.coverage === "excluded" ? line.coverage : "covered",
        source: line.source === "pharmacy" ? "pharmacy" : "clinic",
      }))
    : [];
  return {
    total: Math.round(Number(bill && bill.total) || 0),
    covered: Math.round(Number(bill && bill.covered) || 0),
    nonCovered: Math.round(Number(bill && bill.nonCovered) || 0),
    excluded: Math.round(Number(bill && bill.excluded) || 0),
    lines: lines,
  };
}

/**
 * Open a relay: one scenario, one bill, one document set, every stage waiting.
 *
 * @param scenario A scenario from scenarios.js, or an object shaped like one.
 * @param overrides {bill, documents, visitType, claimType, note}
 * @param policy The claim policy in force.
 * @return {object} The relay.
 */
export function buildRelay(scenario, overrides = {}, policy = CLAIM_POLICY) {
  const bill = normalizeBill(overrides.bill || scenario.bill);
  const visitType = overrides.visitType === "inpatient" ? "inpatient" : (scenario.visitType === "inpatient" ? "inpatient" : "outpatient");
  const present = overrides.documents || scenario.documents || {};
  const claimType = overrides.claimType || scenario.claimType || claimTypeFor(present);
  const documents = buildDocuments(claimType, present, policy);
  return {
    id: "",
    scenarioId: scenario.id,
    title: scenario.title,
    subtitle: scenario.subtitle,
    story: scenario.story,
    category: scenario.category,
    hospital: {...scenario.hospital},
    patient: scenario.patient,
    visitDate: scenario.visitDate,
    visitType: visitType,
    claimType: claimType,
    currency: "KRW",
    policyId: policy.id,
    policy: JSON.parse(JSON.stringify(policy)),
    bill: bill,
    prescription: scenario.prescription ? JSON.parse(JSON.stringify(scenario.prescription)) : null,
    documents: documents,
    stageIndex: 0,
    stages: STAGES.map((stage) => ({id: stage.id, label: stage.label, party: stage.party, status: "pending", at: ""})),
    timeline: [],
    settlement: null,
    status: "relaying",
    holdReason: "",
    claimId: "",
    closedAt: "",
    note: overrides.note || "",
    maxStages: STAGES.length,
  };
}

/**
 * @param relay A relay.
 * @return {Array} The documents on file, in claim order.
 */
export function presentDocuments(relay) {
  return (relay.documents || []).filter((document) => document.present);
}

/**
 * The drug cost on the bill: the lines the pharmacy billed.
 * @param bill A normalized bill.
 * @return {number}
 */
export function pharmacyCost(bill) {
  return (bill.lines || [])
    .filter((line) => line.source === "pharmacy")
    .reduce((sum, line) => sum + line.amount, 0);
}

/**
 * Take one stage of the relay. Mutates the relay and returns the timeline entry it added, or
 * null when the relay is not in a state to advance.
 *
 * @param relay A relay from buildRelay().
 * @return {object|null} The new timeline entry.
 */
export function advanceStage(relay) {
  if (!relay || relay.status !== "relaying" || relay.stageIndex >= STAGES.length) {
    return null;
  }
  const stage = STAGES[relay.stageIndex];
  const slot = relay.stages.find((item) => item.id === stage.id);
  const entry = {seq: relay.timeline.length + 1, stage: stage.id, actor: stage.actor, kind: "record", status: "ok", headline: "", numbers: [], notes: []};
  if (stage.id === "intake") {
    entry.headline = relay.hospital.name + " logged " + (relay.visitType === "inpatient" ? "an inpatient" : "an outpatient") + " visit of " + won(relay.bill.total) + ".";
    entry.numbers = [
      {label: "Billed", value: won(relay.bill.total)},
      {label: "Visit", value: (relay.visitDate || "undated") + " · " + relay.visitType},
      {label: "Lines", value: String(relay.bill.lines.length)},
    ];
    entry.notes = [
      "Covered (급여) " + won(relay.bill.covered) + " and non-covered (비급여) " + won(relay.bill.nonCovered)
      + (relay.bill.excluded ? " and excluded " + won(relay.bill.excluded) : "") + ".",
      "The portal opens the relay with the insurer's document rule for a " + relay.claimType + " claim, not with a guess.",
    ];
    if (relay.note) {
      entry.notes.push(relay.note);
    }
  } else if (stage.id === "documents") {
    relay.settlement = adjudicate(relay.bill, {policy: relay.policy, visitType: relay.visitType});
    const missing = missingDocuments(relay.documents);
    const onFile = presentDocuments(relay).length;
    if (missing.length) {
      const names = missing.map((document) => document.label + " (" + document.korean + ")").join(", ");
      entry.kind = "hold";
      entry.status = "hold";
      entry.headline = "Held at the document stage: " + names + " missing.";
      entry.numbers = [
        {label: "Required", value: String(relay.documents.length)},
        {label: "On file", value: String(onFile)},
        {label: "Missing", value: String(missing.length)},
        {label: "Waiting", value: won(relay.settlement.payable)},
      ];
      entry.notes = [
        "The insurer's published rule for a " + relay.claimType + " claim asks for " + relay.documents.map((document) => document.id).join(", ") + ".",
        missing.some((document) => document.id === "referral")
          ? "The hospital's records office reissues a referral letter the same day (의무기록 사본 발급). Ask for it there, then attach it here."
          : "Get the missing paper from whoever issued it, then attach it here and the relay resumes.",
        won(relay.settlement.payable) + " is what the insurer pays once the paper is on file; it is computed, not promised.",
      ];
      relay.stages[relay.stageIndex].status = "hold";
      relay.holdReason = "Missing " + names + ": the insurer holds the claim until it is attached.";
      relay.status = "held";
      relay.timeline.push(entry);
      return entry;
    }
    entry.kind = "check";
    entry.headline = "Document set complete: " + onFile + " of " + relay.documents.length + " on file.";
    entry.numbers = relay.documents.map((document) => ({label: document.label, value: document.present ? "on file" : "missing"}));
    entry.notes = [
      "A " + relay.claimType + " claim needs " + relay.documents.map((document) => document.label).join(", ") + ".",
      "Nothing was uploaded anywhere: the document set lives in this browser.",
    ];
  } else if (stage.id === "pharmacy") {
    const items = relay.prescription && Array.isArray(relay.prescription.items) ? relay.prescription.items : [];
    if (!items.length) {
      entry.kind = "skip";
      entry.status = "skipped";
      entry.headline = "No prescription on this visit, so the pharmacy stage has nothing to fill.";
      entry.notes = ["The claim carries the clinic bill alone. This stage is shown rather than hidden, because an empty stage is information too."];
      relay.stages[relay.stageIndex].status = "skipped";
      relay.timeline.push(entry);
      relay.stageIndex += 1;
      return entry;
    }
    const cost = pharmacyCost(relay.bill);
    entry.kind = "counsel";
    entry.headline = "Prescription filled: " + items.length + (items.length === 1 ? " item" : " items") + (cost ? ", " + won(cost) + " of drug cost" : "") + ".";
    entry.numbers = items.map((item) => ({label: item.name, value: item.dose}));
    if (cost) {
      entry.numbers.push({label: "Drug cost", value: won(cost)});
    }
    entry.notes = [...(relay.prescription.counseling || [])];
  } else if (stage.id === "claim") {
    const settlement = relay.settlement || adjudicate(relay.bill, {policy: relay.policy, visitType: relay.visitType});
    relay.settlement = settlement;
    const capped = settlement.reduction > 0;
    entry.kind = "adjudicate";
    entry.status = capped ? "warn" : "ok";
    entry.headline = "Insurer review applied " + settlement.policyId + ": " + won(settlement.payable) + " payable on " + won(settlement.total) + ".";
    entry.numbers = [
      {label: "Eligible", value: won(settlement.eligible)},
      {label: "Coinsurance", value: won(settlement.coinsurance.patientShare)},
      {label: "Deductible", value: won(settlement.deductible)},
      {label: "Per-visit cap", value: won(settlement.perVisit.cap)},
      {label: "Payable", value: won(settlement.payable)},
      {label: "Gap", value: won(settlement.gap)},
    ];
    entry.notes = [...settlement.notes];
    if (settlement.paymentStatement.needed) {
      entry.notes.push("Payment statement: " + settlement.paymentStatement.reason);
    }
    relay.status = "ready";
  }
  relay.stages[relay.stageIndex].status = "done";
  relay.timeline.push(entry);
  relay.stageIndex += 1;
  return entry;
}

/**
 * Run the relay forward, one stage at a time, until it is complete or held.
 *
 * @param relay A relay.
 * @param options {stages} How many stages to take at most; all of them by default.
 * @return {object} The relay.
 */
export function runRelay(relay, options = {}) {
  const limit = options.stages === undefined ? STAGES.length : Math.max(0, Math.round(options.stages));
  for (let taken = 0; taken < limit; taken += 1) {
    if (!advanceStage(relay)) {
      break;
    }
  }
  return relay;
}

/**
 * Attach a missing document and, when nothing else is missing, put the relay back on its way.
 * The claim was held with its payout already computed, so the same number comes back.
 *
 * @param relay A relay.
 * @param documentId A document id.
 * @return {object} {ok, reason?, relay, resumed, payout}
 */
export function attachDocument(relay, documentId) {
  if (!relay) {
    return {ok: false, reason: "No relay is open, so there is no document set to attach to."};
  }
  if (relay.status === "filed" || relay.status === "revoked") {
    return {ok: false, reason: "This relay is " + relay.status + "; its document set is closed."};
  }
  const document = (relay.documents || []).find((item) => item.id === documentId);
  if (!document) {
    return {
      ok: false,
      reason: "A " + relay.claimType + " claim here asks for " + relay.documents.map((item) => item.id).join(", ")
        + "; \"" + String(documentId) + "\" is not one of them.",
    };
  }
  if (document.present) {
    return {ok: false, reason: document.label + " is already on file."};
  }
  document.present = true;
  const missing = missingDocuments(relay.documents);
  let resumed = false;
  if (relay.status === "held" && missing.length === 0) {
    const heldStage = relay.stages.find((stage) => stage.id === "documents");
    if (heldStage) {
      heldStage.status = "done";
    }
    relay.timeline.push({
      seq: relay.timeline.length + 1,
      stage: "documents",
      actor: "portal",
      kind: "resume",
      status: "ok",
      headline: document.label + " attached; the document set is complete and the relay resumes.",
      numbers: [{label: "On file", value: String(presentDocuments(relay).length) + " of " + String(relay.documents.length)}],
      notes: ["The payout that was waiting is unchanged: " + won(relay.settlement ? relay.settlement.payable : 0) + "."],
    });
    relay.status = "relaying";
    relay.holdReason = "";
    runRelay(relay);
    resumed = true;
  }
  return {ok: true, relay: relay, resumed: resumed, payout: relay.settlement ? relay.settlement.payable : 0};
}

/**
 * The relay as plain JSON for the page's read action and the timeline.
 *
 * @param relay A relay.
 * @return {object}
 */
export function summarize(relay) {
  if (!relay) {
    return null;
  }
  const missing = missingDocuments(relay.documents);
  return {
    id: relay.id,
    scenarioId: relay.scenarioId,
    title: relay.title,
    subtitle: relay.subtitle,
    category: relay.category,
    hospital: relay.hospital,
    patient: relay.patient,
    visitDate: relay.visitDate,
    visitType: relay.visitType,
    claimType: relay.claimType,
    status: relay.status,
    holdReason: relay.holdReason,
    claimId: relay.claimId,
    closedAt: relay.closedAt,
    policyId: relay.policyId,
    stageIndex: relay.stageIndex,
    maxStages: relay.maxStages,
    stages: relay.stages.map((stage) => ({...stage})),
    documents: relay.documents.map((document) => ({...document})),
    missingDocuments: missing.map((document) => document.id),
    bill: {
      total: relay.bill.total,
      covered: relay.bill.covered,
      nonCovered: relay.bill.nonCovered,
      excluded: relay.bill.excluded,
      lines: relay.bill.lines.map((line) => ({...line})),
    },
    settlement: relay.settlement ? JSON.parse(JSON.stringify(relay.settlement)) : null,
    bar: settlementBar(relay.settlement),
    timeline: relay.timeline.map((entry) => ({
      seq: entry.seq,
      stage: entry.stage,
      actor: entry.actor,
      kind: entry.kind,
      status: entry.status,
      headline: entry.headline,
      numbers: entry.numbers.map((number) => ({...number})),
      notes: [...(entry.notes || [])],
    })),
  };
}

/**
 * @param id A scenario id.
 * @return {object} What the relay would do with it, for the listing read.
 */
export function scenarioSummary(id) {
  const scenario = findScenario(id);
  if (!scenario) {
    return null;
  }
  return {
    id: scenario.id,
    category: scenario.category,
    title: scenario.title,
    subtitle: scenario.subtitle,
    hospital: scenario.hospital,
    visitType: scenario.visitType,
    claimType: scenario.claimType,
    bill: {
      total: scenario.bill.total,
      covered: scenario.bill.covered,
      nonCovered: scenario.bill.nonCovered,
    },
    documents: Object.keys(scenario.documents || {}).filter((key) => scenario.documents[key]),
    isCustom: Boolean(scenario.isCustom),
  };
}

/**
 * @param id A document id.
 * @return {string} The document's label, or the id itself.
 */
export function labelOf(id) {
  const spec = DOCUMENT_SPECS.find((document) => document.id === id);
  return spec ? documentLabel(id) : String(id);
}
