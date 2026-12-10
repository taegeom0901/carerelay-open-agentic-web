// CareRelay's catalog: the four relay stages, the documents a claim needs, the patient
// scenarios a visitor can run, and the claim policy the insurer peer publishes.
//
// This module is pure data and pure functions. No DOM, no network, no clock: the page, the
// action module, the tests and the insurer peer's bridge all import it, and they must all
// see the same numbers. `peer/insurer.network.json` publishes the same policy in
// `metadata.claim_policy`, so an insurer agent on any origin can read the rules it is
// judged by from that network's own definition (tests/carerelay.test.mjs asserts the two
// never drift).

/**
 * The four stages every relay runs, in order. Each stage belongs to the party that answers
 * it, which is the point of the site: four systems, one relay.
 */
export const STAGES = [
  {id: "intake", label: "Intake", actor: "portal", party: "Patient portal", verb: "logged the visit"},
  {id: "documents", label: "Documents", actor: "hospital", party: "Hospital desk", verb: "assembled the document set"},
  {id: "pharmacy", label: "Pharmacy", actor: "pharmacy", party: "Pharmacy", verb: "filled the prescription"},
  {id: "claim", label: "Claim", actor: "insurer", party: "Insurer review", verb: "adjudicated the claim"},
];

/**
 * The stage ids, in order.
 */
export const STAGE_IDS = STAGES.map((stage) => stage.id);

/**
 * The documents a claim can ask for. `paymentStatement` is not an input: it is what the
 * insurer issues after a payout is reduced, so the patient can see why the gap exists.
 */
export const DOCUMENT_SPECS = [
  {id: "receipt", label: "Payment receipt", korean: "진료비 영수증", issuedBy: "hospital"},
  {id: "itemized", label: "Itemized statement", korean: "진료비 세부내역서", issuedBy: "hospital"},
  {id: "referral", label: "Referral letter", korean: "진료의뢰서", issuedBy: "hospital"},
  {id: "prescription", label: "Prescription", korean: "처방전", issuedBy: "hospital"},
  {id: "paymentStatement", label: "Insurer payment statement", korean: "보험금 지급내역서", issuedBy: "insurer"},
];

/**
 * The document ids a visitor can attach in the form. The payment statement is issued, never
 * attached.
 */
export const ATTACHABLE_DOCUMENTS = ["receipt", "itemized", "referral", "prescription"];

/**
 * Find a document spec.
 * @param id A document id.
 * @return {object|null}
 */
export function findDocument(id) {
  return DOCUMENT_SPECS.find((spec) => spec.id === id) || null;
}

/**
 * Read a document spec's label.
 * @param id A document id.
 * @return {string}
 */
export function documentLabel(id) {
  const spec = findDocument(id);
  return spec ? spec.label : String(id);
}

/**
 * The claim policy this bundle carries, byte-for-byte the one the insurer peer publishes in
 * `peer/insurer.network.json`. It is a simplified fourth-generation Korean indemnity health
 * policy (실손의료보험), written so every number on the page can be checked by hand.
 */
export const CLAIM_POLICY = {
  id: "silson-4th-gen-2026",
  insurer: "Hanul General Insurance",
  product: "Fourth-generation indemnity health cover (실손의료보험)",
  currency: "KRW",
  coinsurance: {covered: 0.2, nonCovered: 0.3},
  visitDeductible: {outpatient: 10000, inpatient: 0},
  visitCap: {outpatient: 200000, inpatient: 500000},
  annualCap: 5000000,
  alreadyPaidThisYear: 380000,
  documentsByClaimType: {
    visit: ["receipt", "itemized"],
    prescription: ["receipt", "itemized", "prescription"],
    imaging: ["receipt", "itemized", "referral"],
  },
  paymentStatement: "The insurer issues a payment statement (보험금 지급내역서) whenever the payout is reduced by a cap or an excluded line, so the patient can see what was not covered and why.",
};

/**
 * The visit types the policy prices.
 */
export const VISIT_TYPES = [
  {id: "outpatient", label: "Outpatient (통원)"},
  {id: "inpatient", label: "Inpatient (입원)"},
];

/**
 * The four scenarios the page opens with. Each carries the visit, the billed lines, the
 * documents the hospital already returned, and the claim type the insurer's document rule
 * keys off. A fifth entry, `custom`, is the form's own slot and carries no bill.
 */
export const SCENARIOS = [
  {
    id: "mri-outpatient",
    category: "Imaging · outpatient",
    title: "Brain MRI · ₩850,000 billed",
    subtitle: "Neurology outpatient visit, contrast MRI, three documents on file",
    story: "A ₩850,000 MRI against a ₩200,000 per-visit cap: the relay shows what the cap costs, and why the insurer's payment statement is the document to ask for next.",
    hospital: {name: "Dongin Hospital", department: "Neurology", city: "Gangneung"},
    patient: "Patient K · age 68",
    visitDate: "2026-12-04",
    visitType: "outpatient",
    claimType: "imaging",
    bill: {
      total: 850000,
      covered: 250000,
      nonCovered: 600000,
      lines: [
        {id: "consult", label: "Consultation, neurology", amount: 22000, coverage: "covered"},
        {id: "labs", label: "Blood panel", amount: 48000, coverage: "covered"},
        {id: "block", label: "Nerve block procedure", amount: 180000, coverage: "covered"},
        {id: "mri", label: "Brain MRI with contrast", amount: 600000, coverage: "nonCovered"},
      ],
    },
    prescription: null,
    documents: {receipt: true, itemized: true, referral: true},
    buyerNote: "No prescription on this visit, so the pharmacy stage has nothing to fill.",
  },
  {
    id: "asthma-pharmacy",
    category: "Asthma · prescription",
    title: "Asthma follow-up · ₩68,000 billed",
    subtitle: "Clinic visit, spirometry, inhaler and montelukast from the pharmacy",
    story: "The prescription, the pharmacy's counseling and the drug cost ride the same claim: the relay carries the visit through to a payout that fits under the cap.",
    hospital: {name: "Dongin Hospital", department: "Respiratory medicine", city: "Gangneung"},
    patient: "Patient K · age 68",
    visitDate: "2026-12-08",
    visitType: "outpatient",
    claimType: "prescription",
    bill: {
      total: 68000,
      covered: 52000,
      nonCovered: 16000,
      lines: [
        {id: "consult", label: "Consultation, respiratory", amount: 18000, coverage: "covered"},
        {id: "spiro", label: "Spirometry", amount: 14000, coverage: "covered"},
        {id: "neb", label: "Nebulizer treatment", amount: 10000, coverage: "nonCovered"},
        {id: "inhaler", label: "Budesonide/formoterol inhaler", amount: 20000, coverage: "covered", source: "pharmacy"},
        {id: "montelukast", label: "Montelukast 10 mg, 30 days", amount: 6000, coverage: "nonCovered", source: "pharmacy"},
      ],
    },
    prescription: {
      items: [
        {name: "Budesonide/formoterol inhaler", dose: "2 puffs twice daily"},
        {name: "Montelukast 10 mg", dose: "1 tablet at night"},
      ],
      counseling: [
        "Rinse the mouth after each inhaled dose: this is the thrush check an asthma patient is asked about.",
        "The reliever inhaler is the one to carry; the controller is the one taken every day, even on a good day.",
        "Cold air and exercise trigger this patient's attacks, so warm the air on the way in.",
        "Come back if the reliever is needed more than twice a week: that is the point the controller changes.",
      ],
    },
    documents: {receipt: true, itemized: true, referral: false, prescription: true},
    buyerNote: "Pharmacy cost is billed on the same receipt and is claimable as 약제비.",
  },
  {
    id: "lost-referral",
    category: "Missing document · imaging",
    title: "Knee CT · ₩260,000 billed, referral lost",
    subtitle: "The clinic visit happened; the referral letter did not survive the move",
    story: "The insurer will not pay an imaging claim without the referral letter. The relay stops at the document stage, names the one paper to reissue, and shows what is waiting behind it.",
    hospital: {name: "Dongin Hospital", department: "Orthopedics", city: "Gangneung"},
    patient: "Patient K · age 68",
    visitDate: "2026-12-06",
    visitType: "outpatient",
    claimType: "imaging",
    bill: {
      total: 260000,
      covered: 130000,
      nonCovered: 130000,
      lines: [
        {id: "consult", label: "Consultation, orthopedics", amount: 20000, coverage: "covered"},
        {id: "ct", label: "Knee CT, non-covered", amount: 130000, coverage: "nonCovered"},
        {id: "brace", label: "Knee brace fitting", amount: 110000, coverage: "covered"},
      ],
    },
    prescription: {
      items: [{name: "Aceclofenac 100 mg", dose: "1 tablet twice daily after meals, 5 days"}],
      counseling: [
        "Take it after food; this patient's stomach history is the reason the pharmacy says so.",
        "Stop and call the clinic if the knee swells more than it did before the scan.",
      ],
    },
    documents: {receipt: true, itemized: true, referral: false, prescription: true},
    buyerNote: "The referral letter is the only paper missing: the hospital's records office reissues it the same day.",
  },
  {
    id: "custom",
    category: "Your own visit",
    title: "Your visit",
    subtitle: "Enter the bill, the split and the documents you have",
    story: "Put in a real bill: total, covered and non-covered, the visit type, and which documents are on file. The same relay runs on your numbers.",
    hospital: {name: "Your hospital", department: "Any department", city: ""},
    patient: "You",
    visitDate: "",
    visitType: "outpatient",
    claimType: "visit",
    bill: {
      total: 300000,
      covered: 180000,
      nonCovered: 120000,
      lines: [
        {id: "consult", label: "Consultation", amount: 30000, coverage: "covered"},
        {id: "scan", label: "Ultrasound", amount: 150000, coverage: "covered"},
        {id: "injection", label: "Injection, non-covered", amount: 120000, coverage: "nonCovered"},
      ],
    },
    prescription: null,
    documents: {receipt: true, itemized: true},
    buyerNote: "A custom bill keeps the split you type; the lines above are only the starting form.",
    isCustom: true,
  },
];

/**
 * Find a scenario.
 * @param id A scenario id.
 * @return {object|null}
 */
export function findScenario(id) {
  return SCENARIOS.find((scenario) => scenario.id === id) || null;
}

/**
 * The document ids a claim type requires, from a policy.
 * @param policy A claim policy.
 * @param claimType "visit", "prescription" or "imaging".
 * @return {string[]}
 */
export function requiredDocuments(policy, claimType) {
  const rules = (policy && policy.documentsByClaimType) || CLAIM_POLICY.documentsByClaimType;
  return [...(rules[claimType] || rules.visit || [])];
}

/**
 * The policy an insurer publishes, as this bundle carries it. A deep copy, so a caller
 * cannot change the catalog through a result.
 * @return {object}
 */
export function publishedClaimPolicy() {
  return JSON.parse(JSON.stringify(CLAIM_POLICY));
}

/**
 * The relay protocol this site publishes: what a claim passes through, how the payout is
 * worked out, which documents each claim type needs, and where the insurer's policy lives.
 * It is public, identical for every visitor, and shared with other sites through the
 * action bridge.
 *
 * @return {object}
 */
export function relayProtocol() {
  return {
    service: "CareRelay",
    version: "carerelay-relay/v1",
    stages: STAGES.map((stage) => ({...stage})),
    documents: DOCUMENT_SPECS.map((spec) => ({...spec})),
    adjudication: "The patient pays coinsurance on both halves of the bill (20% of covered, 30% of non-covered), then a fixed per-visit deductible; the insurer pays the rest, bounded by a per-visit cap and by what is left of the annual cap.",
    caps: "Outpatient ₩200,000 per visit, inpatient ₩500,000 per visit, ₩5,000,000 a year with the year's earlier payouts subtracted. A cap is a cap: nothing above it is paid on that claim.",
    documents: "Each claim type has its document set (visit, prescription, imaging). A claim missing a required document is held, not refused: the payout is computed and waits for the paper.",
    paymentStatement: "Whenever a cap or an excluded line reduces the payout, the insurer issues a payment statement (보험금 지급내역서) so the patient can see why the gap exists.",
    claim: "The relay prepares the claim and shows the payout. Filing it is a separate, irreversible action the visitor confirms on the page; this page transmits nothing.",
    insurerPeer: {
      network: "insurer",
      folder: "peer/",
      publishedPolicy: "metadata.claim_policy in the insurer network definition",
      note: "The caps, coinsurance rates and document rules are published there, not embedded in this page. Any origin may read that file.",
    },
    cannot: "File a claim with a real insurer, move money, issue a payment statement, verify a patient's identity, or decide coverage for a real policy. Every number here comes from the published demo policy.",
  };
}

/**
 * A deep copy of plain JSON data.
 * @param value Any JSON value.
 * @return {any}
 */
export function copy(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}
