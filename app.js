// CareRelay's page script.
//
// It owns three things:
//   * the page state (the relay on the desk, the stages revealed so far, the claim book in
//     this browser, and what the insurer peer answered when its files were read),
//   * the rendering of that state into the page's elements,
//   * the operations the page's buttons and the assistant both call.
//
// The money and the stages live in relay.js, which is pure. This file only decides when to
// take a step, whether a call is allowed, and what to draw.
//
// Everything renders with createElement and textContent: no HTML strings, so no value from
// a peer's published file can become markup here.

import {
  CLAIM_POLICY,
  SCENARIOS,
  STAGES,
  VISIT_TYPES,
  copy,
  findDocument,
  findScenario,
  relayProtocol,
} from "./scenarios.js";
import {
  advanceStage,
  attachDocument,
  adjudicate,
  buildRelay,
  claimTypeFor,
  missingDocuments,
  presentDocuments,
  settlementBar,
  summarize,
  validateBill,
  won,
} from "./relay.js";

/** The insurer peer's folder inside this bundle. */
export const PEER_FOLDER = "peer/";

/** The insurer peer's network name. */
export const PEER_NETWORK = "insurer";

/** A small store for the claim book. localStorage when the browser offers it. */
class BookStore {
  /**
   * @param storage A Storage-like object, or null to keep the book in memory only.
   */
  constructor(storage) {
    this.storage = storage;
    this.key = "carerelay.book.v1";
  }

  /** @return {Array} The stored rows, newest first. */
  read() {
    if (!this.storage) {
      return [];
    }
    try {
      const raw = this.storage.getItem(this.key);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((row) => row && typeof row.id === "string") : [];
    } catch (error) {
      return [];
    }
  }

  /** @param rows The rows to keep, newest first. */
  write(rows) {
    if (!this.storage) {
      return;
    }
    try {
      this.storage.setItem(this.key, JSON.stringify(rows.slice(0, 20)));
    } catch (error) {
      // A full or blocked store must not break the page.
    }
  }
}

/** The page object. One instance per page, shared by the buttons and the assistant. */
export class App {
  /** The page object the assistant's actions wrap. */
  static page = null;

  /**
   * Build the page object, its store and its DOM hooks.
   * @return {CareRelayPage}
   */
  static boot() {
    if (!App.page) {
      App.page = new CareRelayPage();
      App.page.wire();
      App.page.selectScenario(SCENARIOS[0].id);
      App.page.render();
    }
    return App.page;
  }

  /**
   * Replace the fetcher the peer reader uses. The tests feed files from disk through this;
   * the browser keeps the default fetch.
   * @param fetcher async (url) => {ok, status, text, error}
   */
  static setFetcher(fetcher) {
    CareRelayPage.fetcher = fetcher;
  }

  /**
   * Pin the clock, so a test's timestamps are stable.
   * @param clock A function returning a Date.
   */
  static setClock(clock) {
    CareRelayPage.clock = clock;
  }

  /**
   * Point the page at another base (used by the tests).
   * @param base An absolute URL.
   */
  static setOrigin(base) {
    CareRelayPage.origin = base;
  }
}

/** The page state machine and renderer. */
export class CareRelayPage {
  /** The default fetcher: a plain, credential-free GET. */
  static fetcher = null;

  /** The clock, replaced in tests. */
  static clock = () => new Date();

  /** The page's own base, used to resolve the peer's folder in tests. */
  static origin = null;

  constructor() {
    const storage = typeof localStorage === "undefined" ? null : localStorage;
    this.store = new BookStore(storage);
    this.version = 1;
    this.relay = null;
    this.relayCount = 0;
    this.claimCount = 0;
    this.busy = false;
    this.error = "";
    this.status = "Ready. Press Start the relay, or pick a scenario.";
    this.timer = null;
    this.running = false;
    this.selectedScenario = SCENARIOS[0].id;
    this.peer = {
      status: "idle",
      base: "",
      network: "",
      agent: "",
      hash: "",
      at: "",
      ms: 0,
      error: "",
      policy: null,
    };
    this.book = this.store.read();
    this.claimCount = this.book.filter((row) => row.status === "filed").length;
  }

  // ------------------------------------------------------------------- clock

  /** @return {Date} The current time from the injectable clock. */
  now() {
    const value = CareRelayPage.clock ? CareRelayPage.clock() : new Date();
    return value instanceof Date ? value : new Date(value);
  }

  // ------------------------------------------------------------------ wiring

  /**
   * Connect the page's own controls to the operations. Every control reaches the same
   * method the assistant calls, so a visitor and an agent follow one set of rules.
   */
  wire() {
    const self = this;
    const form = this.el("relay-form");
    if (form) {
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        self.pendingDemo = self.runDemo({actor: "page"});
      });
    }
    const preset = this.el("relay-scenario");
    if (preset) {
      preset.addEventListener("change", function () {
        self.selectScenario(preset.value);
      });
    }
    const run = this.el("demo-run");
    if (run) {
      run.addEventListener("click", function () {
        self.pendingDemo = self.runDemo({actor: "page"});
      });
    }
    const step = this.el("demo-step");
    if (step) {
      step.addEventListener("click", function () {
        self.step();
      });
    }
    const reset = this.el("demo-reset");
    if (reset) {
      reset.addEventListener("click", function () {
        self.reset();
      });
    }
    const claim = this.el("claim-btn");
    if (claim) {
      claim.addEventListener("click", function () {
        self.confirmOnPage("claim");
      });
    }
    const revoke = this.el("revoke-btn");
    if (revoke) {
      revoke.addEventListener("click", function () {
        self.confirmOnPage("revoke");
      });
    }
    const refresh = this.el("peer-refresh");
    if (refresh) {
      refresh.addEventListener("click", function () {
        self.pendingPeer = self.loadPeer();
      });
    }
  }

  /**
   * Ask the visitor before an irreversible change made from the page's own button. The
   * assistant's path is confirmed by site.js instead.
   * @param kind "claim" or "revoke".
   */
  confirmOnPage(kind) {
    if (!this.relay) {
      return;
    }
    const action = kind === "claim" ? "submit_insurance_claim" : "revoke_care_relay";
    const args = {expectedVersion: this.version, actor: "page"};
    const proceed = (confirmed) => {
      if (!confirmed) {
        return;
      }
      if (kind === "claim") {
        this.submitClaim(args);
      } else {
        this.revokeRelay(args);
      }
    };
    // site.js installs askForConsent once the runtime boots, so the page's own buttons and
    // the assistant open the same dialog, with the same read-only check and the same words.
    if (typeof this.askForConsent === "function") {
      this.askForConsent(action, args).then(proceed, (error) => {
        this.refuse(String((error && error.message) || error));
      });
      return;
    }
    const sentence = kind === "claim"
      ? "File this claim? The relay records it as filed in this browser; a filed claim cannot be reopened, and nothing is transmitted to a real insurer."
      : "Revoke this relay? It closes and cannot be reopened.";
    if (typeof window !== "undefined" && typeof window.confirm === "function" && !window.confirm(sentence)) {
      return;
    }
    proceed(true);
  }

  // ------------------------------------------------------------------- state

  /**
   * The page's data as plain JSON, for the assistant's read action.
   * @return {object}
   */
  getState() {
    return {
      now: this.now().toISOString(),
      version: this.version,
      busy: this.busy,
      running: this.running,
      status: this.status,
      error: this.error,
      selectedScenario: this.selectedScenario,
      scenarios: SCENARIOS.map((scenario) => ({
        id: scenario.id,
        category: scenario.category,
        title: scenario.title,
        visitType: scenario.visitType,
        claimType: scenario.claimType,
        total: scenario.bill.total,
        isCustom: Boolean(scenario.isCustom),
      })),
      relay: summarize(this.relay),
      peer: {
        status: this.peer.status,
        base: this.peer.base,
        network: this.peer.network,
        agent: this.peer.agent,
        digest: this.peer.hash ? this.peer.hash.slice(0, 16) : "",
        at: this.peer.at,
        error: this.peer.error,
        policyId: this.peer.policy ? this.peer.policy.id : "",
      },
      book: this.book.map((row) => ({id: row.id, title: row.title, status: row.status, payable: row.payable, at: row.at, claimId: row.claimId})),
      service: this.describeService(),
    };
  }

  /**
   * @return {object} What the relay will and will not do, for the assistant and the footer.
   */
  describeService() {
    return {
      runs: "All four stages run in this page, deterministically, from the claim policy the insurer peer publishes. The same bill always produces the same payout.",
      never: "This page transmits nothing to an insurer, moves no money, issues no payment statement and verifies no identity. A filed claim is a record in this browser only.",
      egress: "Reading the insurer peer contacts that peer's folder. The assistant cannot make this page contact an origin the visitor did not point it at.",
      limits: "A claim missing one of its documents is held, not paid; the payout is bounded by the per-visit and annual caps in the published policy.",
    };
  }

  /** @return {object|null} The current relay, as a copy. */
  getRelay() {
    return this.relay ? JSON.parse(JSON.stringify(this.relay)) : null;
  }

  // --------------------------------------------------------------- the peer

  /**
   * Read the insurer peer's published files: its manifest, then the network definition the
   * manifest names. The claim policy travels in that definition's metadata, so the page
   * adjudicates with the insurer's own published rules.
   *
   * @return {Promise<object>} The peer state.
   */
  async loadPeer() {
    const fetcher = CareRelayPage.fetcher || CareRelayPage.browserFetch;
    const base = this.peerBase();
    if (!/^https?:\/\//i.test(base)) {
      const refused = {status: "bundled", base: base, network: "", agent: "", hash: "", at: this.now().toISOString(), ms: 0, error: "The peer address must be an http(s) URL.", policy: null};
      this.peer = refused;
      this.renderPeer();
      return refused;
    }
    const started = this.now().getTime();
    const peer = {status: "idle", base: base, network: "", agent: "", hash: "", at: "", ms: 0, error: "", policy: null};
    try {
      const manifestEntry = await fetcher(new URL("agent-manifest.json", base).href);
      if (!manifestEntry || !manifestEntry.ok) {
        throw new Error("The insurer's agent-manifest.json could not be read" + (manifestEntry && manifestEntry.status ? " (HTTP " + manifestEntry.status + ")" : "") + ".");
      }
      const manifest = JSON.parse(manifestEntry.text);
      const entry = (manifest.networks || []).find((item) => item && item.name === PEER_NETWORK);
      if (!entry) {
        throw new Error("The insurer's manifest publishes no \"" + PEER_NETWORK + "\" network.");
      }
      if (!entry.front_man) {
        throw new Error("The insurer's network names no front agent.");
      }
      const networkEntry = await fetcher(new URL(entry.hocon, base).href);
      if (!networkEntry || !networkEntry.ok) {
        throw new Error("The insurer's network definition could not be read.");
      }
      const network = JSON.parse(networkEntry.text);
      const policy = network && network.metadata && network.metadata.claim_policy;
      if (!policy || typeof policy !== "object") {
        throw new Error("The insurer's network publishes no claim_policy metadata.");
      }
      peer.status = "linked";
      peer.network = entry.name;
      peer.agent = entry.front_man;
      peer.hash = await CareRelayPage.sha256(networkEntry.text);
      peer.policy = policy;
    } catch (error) {
      peer.status = "bundled";
      peer.error = String((error && error.message) || error);
    }
    peer.ms = this.now().getTime() - started;
    peer.at = this.now().toISOString();
    this.peer = peer;
    this.renderPeer();
    return peer;
  }

  /**
   * @return {string} The insurer peer's folder, absolute where the page knows its own base.
   */
  peerBase() {
    const base = this.pageBase();
    const field = this.el("peer-url");
    const typed = field && typeof field.value === "string" ? field.value.trim() : "";
    try {
      return new URL(typed || PEER_FOLDER, base).href;
    } catch (error) {
      return PEER_FOLDER;
    }
  }

  /**
   * @return {object|null} The policy the peer publishes, or null when it has not been read
   *     (the page then uses its bundled copy).
   */
  peerPolicy() {
    return this.peer && this.peer.policy ? copy(this.peer.policy) : null;
  }

  /** @return {object} The policy in force, published or bundled. */
  activePolicy() {
    return this.peerPolicy() || copy(CLAIM_POLICY);
  }

  // ------------------------------------------------------------- the form

  /**
   * Fill the form with a scenario's numbers and mark it as selected.
   * @param scenarioId A scenario id.
   */
  selectScenario(scenarioId) {
    const scenario = findScenario(scenarioId) || SCENARIOS[0];
    this.selectedScenario = scenario.id;
    const total = this.el("bill-total");
    const covered = this.el("bill-covered");
    const nonCovered = this.el("bill-noncovered");
    if (total) {
      total.value = String(scenario.bill.total);
    }
    if (covered) {
      covered.value = String(scenario.bill.covered);
    }
    if (nonCovered) {
      nonCovered.value = String(scenario.bill.nonCovered);
    }
    const visitType = this.el("visit-type");
    if (visitType) {
      visitType.value = scenario.visitType;
    }
    for (const id of ["receipt", "itemized", "referral", "prescription"]) {
      const box = this.el("doc-" + id);
      if (box) {
        box.checked = Boolean(scenario.documents && scenario.documents[id]);
      }
    }
    const select = this.el("relay-scenario");
    if (select) {
      select.value = scenario.id;
    }
    this.renderScenarios();
  }

  /** @return {object} What the form says the bill is. */
  formBill() {
    const read = (id) => {
      const element = this.el(id);
      const value = element ? Number(element.value) : NaN;
      return Number.isFinite(value) ? value : 0;
    };
    return {total: read("bill-total"), covered: read("bill-covered"), nonCovered: read("bill-noncovered")};
  }

  /** @return {object} Which documents the form says are on file. */
  formDocuments() {
    const documents = {};
    for (const id of ["receipt", "itemized", "referral", "prescription"]) {
      const box = this.el("doc-" + id);
      documents[id] = Boolean(box && box.checked);
    }
    return documents;
  }

  /** @return {string} The visit type the form says. */
  formVisitType() {
    const select = this.el("visit-type");
    return select && select.value === "inpatient" ? "inpatient" : "outpatient";
  }

  // ------------------------------------------------------------ operations

  /**
   * Open a relay and take its first stage.
   *
   * @param options {scenarioId, bill, documents, visitType, claimType, note, actor}
   * @return {object} {ok, reason?, relay?}
   */
  openRelay(options = {}) {
    const scenarioId = options.scenarioId !== undefined ? options.scenarioId : this.selectedScenario;
    const scenario = findScenario(scenarioId);
    if (!scenario) {
      return this.refuse("There is no scenario with the id \"" + String(scenarioId) + "\". Read the scenarios for the ids this page publishes.");
    }
    const custom = Boolean(scenario.isCustom) || options.bill !== undefined;
    let bill;
    let documents;
    let visitType;
    let claimType;
    if (custom) {
      bill = options.bill !== undefined ? options.bill : this.formBill();
      const check = validateBill(bill);
      if (!check.ok) {
        return this.refuse(check.reason);
      }
      documents = options.documents !== undefined ? options.documents : this.formDocuments();
      visitType = options.visitType !== undefined ? options.visitType : this.formVisitType();
      claimType = options.claimType !== undefined ? options.claimType : (scenario.isCustom ? claimTypeFor(documents) : scenario.claimType);
    } else {
      bill = scenario.bill;
      documents = scenario.documents;
      visitType = scenario.visitType;
      claimType = scenario.claimType;
    }
    if (!VISIT_TYPES.some((type) => type.id === visitType)) {
      return this.refuse("The visit type must be outpatient or inpatient.");
    }
    this.clearTimer();
    this.selectedScenario = scenario.id;
    const policy = this.activePolicy();
    const relay = buildRelay(scenario, {bill: bill, documents: documents, visitType: visitType, claimType: claimType, note: options.note}, policy);
    relay.id = "relay-" + (++this.relayCount) + "-" + scenario.id;
    relay.createdAt = this.now().toISOString();
    this.relay = relay;
    this.version += 1;
    this.error = "";
    const formStatus = this.el("relay-status");
    if (formStatus) {
      formStatus.textContent = "";
    }
    this.status = "Opened " + scenario.title + " against the " + (this.peerPolicy() ? "published" : "bundled") + " insurer policy.";
    advanceStage(relay);
    this.version += 1;
    this.status = this.stageLine();
    this.render();
    return {ok: true, relay: this.getRelay()};
  }

  /**
   * Record a refusal from the page's own rules, without changing anything.
   * @param reason The site's reason.
   * @return {object} {ok: false, reason}
   */
  refuse(reason) {
    this.error = reason;
    this.status = reason;
    if (typeof document !== "undefined") {
      const formStatus = this.el("relay-status");
      if (formStatus) {
        formStatus.textContent = reason;
      }
      this.renderStatus(reason, "error");
    }
    return {ok: false, reason: reason};
  }

  /**
   * Take the relay one stage further.
   *
   * @param options {quiet}
   * @return {object} {ok, status, relay?}
   */
  advance(options = {}) {
    const relay = this.relay;
    if (!relay) {
      return {ok: false, reason: "No relay is open. Start one first."};
    }
    if (relay.status !== "relaying") {
      return {ok: false, reason: "The relay is " + relay.status + "; there is no next stage. Start a new relay to run again."};
    }
    advanceStage(relay);
    this.version += 1;
    this.status = this.stageLine();
    if (options.quiet !== true) {
      this.render();
    }
    return {ok: true, status: relay.status, relay: this.getRelay()};
  }

  /** @return {string} A one-line status for the current relay. */
  stageLine() {
    const relay = this.relay;
    if (!relay) {
      return this.status;
    }
    if (relay.status === "held") {
      return "Held: " + (relay.holdReason || "a required document is missing.");
    }
    if (relay.status === "ready") {
      const settlement = relay.settlement;
      return "Relay complete: " + won(settlement ? settlement.payable : 0) + " payable on " + won(relay.bill.total) + ". Filing the claim is the visitor's decision.";
    }
    if (relay.status === "filed") {
      return "Claim " + relay.claimId + " is recorded as filed in this browser.";
    }
    if (relay.status === "revoked") {
      return "The relay on " + relay.title + " is revoked.";
    }
    return "Stage " + Math.min(relay.stageIndex + 1, relay.maxStages) + " of " + relay.maxStages + ": the " + STAGES[relay.stageIndex].party + " is next.";
  }

  /**
   * Reveal one more stage, from the page's Step button.
   * @return {object}
   */
  step() {
    const result = this.advance();
    if (result.ok) {
      this.render();
    } else {
      this.renderStatus(result.reason, "error");
    }
    return result;
  }

  /**
   * Open the chosen scenario (or the form's own bill) and play the whole relay at a human
   * pace. In a browser one stage is revealed every `stageMs`; under Node the whole run
   * happens at once, so a test can assert the outcome.
   *
   * @param options {scenarioId, bill, documents, visitType, claimType, stageMs, note}
   * @return {Promise<object>} The relay when the run ends.
   */
  async runDemo(options = {}) {
    if (this.running) {
      return {ok: false, reason: "A relay is already running."};
    }
    const opened = this.openRelay({
      scenarioId: options.scenarioId,
      bill: options.bill,
      documents: options.documents,
      visitType: options.visitType,
      claimType: options.claimType,
      note: options.note,
    });
    if (!opened.ok) {
      return opened;
    }
    this.running = true;
    const stageMs = options.stageMs === undefined ? 700 : options.stageMs;
    this.render();
    if (typeof window === "undefined" || stageMs <= 0) {
      while (this.relay && this.relay.status === "relaying") {
        this.advance({quiet: true});
      }
      this.running = false;
      this.render();
      return {ok: true, relay: this.getRelay()};
    }
    await new Promise((resolve) => {
      const tick = () => {
        if (!this.relay || this.relay.status !== "relaying") {
          this.clearTimer();
          this.running = false;
          this.render();
          resolve();
          return;
        }
        this.advance({quiet: false});
      };
      this.timer = setInterval(tick, stageMs);
    });
    return {ok: true, relay: this.getRelay()};
  }

  /**
   * Take every remaining stage at once and draw the finished relay. The assistant's start
   * tool uses this so the payout is in the same result as the start.
   *
   * @return {object} The finished relay.
   */
  finishRelay() {
    while (this.relay && this.relay.status === "relaying") {
      this.advance({quiet: true});
    }
    this.render();
    return {ok: true, status: this.relay ? this.relay.status : "none", relay: this.getRelay()};
  }

  /** Stop any running playback. */  clearTimer() {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.running = false;
  }

  /** Close the current relay without recording anything. */
  reset() {
    this.clearTimer();
    this.relay = null;
    this.version += 1;
    this.error = "";
    this.status = "Ready. Press Start the relay, or pick a scenario.";
    this.render();
    return {ok: true};
  }

  /**
   * Work out a payout without changing anything.
   *
   * @param args {total, covered, nonCovered, visitType, claimType}
   * @return {object}
   */
  evaluate(args = {}) {
    const given = ["total", "covered", "nonCovered"].some((key) => args[key] !== undefined);
    const base = this.relay ? this.relay.bill : {total: 0, covered: 0, nonCovered: 0};
    const bill = given
      ? {
          total: args.total !== undefined ? args.total : base.total,
          covered: args.covered !== undefined ? args.covered : base.covered,
          nonCovered: args.nonCovered !== undefined ? args.nonCovered : base.nonCovered,
        }
      : {total: base.total, covered: base.covered, nonCovered: base.nonCovered};
    if (!bill.total) {
      return this.refuse("No bill is open. Give the total, the covered part and the non-covered part, or start a relay first.");
    }
    const check = validateBill(bill);
    if (!check.ok) {
      return this.refuse(check.reason);
    }
    const visitType = args.visitType === "inpatient" ? "inpatient" : (args.visitType === "outpatient" ? "outpatient" : (this.relay ? this.relay.visitType : "outpatient"));
    const policy = this.activePolicy();
    const settlement = adjudicate(bill, {policy: policy, visitType: visitType});
    const claimType = args.claimType || (this.relay ? this.relay.claimType : "visit");
    const required = policy.documentsByClaimType[claimType] || policy.documentsByClaimType.visit;
    return {
      ok: true,
      policyId: policy.id,
      policySource: this.peerPolicy() ? "published by the insurer peer" : "bundled copy of the same policy",
      claimType: claimType,
      requiredDocuments: required,
      settlement: settlement,
      bar: settlementBar(settlement),
      note: "An estimate only: it changes nothing, files nothing and is not a coverage decision.",
    };
  }

  /**
   * Attach a missing document. When the set becomes complete the held relay resumes.
   *
   * @param args {documentId}
   * @return {object}
   */
  attach(args = {}) {
    const result = attachDocument(this.relay, args.documentId);
    if (!result.ok) {
      return this.refuse(result.reason);
    }
    this.version += 1;
    this.error = "";
    this.status = result.resumed
      ? "Document attached; the relay resumed and finished at " + won(result.payout) + " payable."
      : "Document attached: " + String(args.documentId) + ".";
    this.render();
    return {ok: true, resumed: result.resumed, payout: result.payout, relay: this.getRelay()};
  }

  /**
   * The read-only part of filing a claim. Changes nothing.
   *
   * @param args {expectedVersion}
   * @return {object}
   */
  checkSubmitClaim(args = {}) {
    const relay = this.relay;
    if (!relay) {
      return {ok: false, reason: "No relay is open, so there is no claim to file."};
    }
    if (relay.status === "filed") {
      return {ok: false, reason: "This relay is already filed as claim " + relay.claimId + "."};
    }
    if (relay.status === "revoked") {
      return {ok: false, reason: "This relay is revoked; start a new relay to file a claim."};
    }
    if (relay.status === "held") {
      const missing = missingDocuments(relay.documents).map((document) => document.label + " (" + document.korean + ")");
      return {ok: false, reason: "The insurer holds this claim: " + missing.join(", ") + " is missing. Attach it first; the payout is already computed."};
    }
    if (relay.status !== "ready") {
      return {ok: false, reason: "The relay is still at stage " + Math.min(relay.stageIndex + 1, relay.maxStages) + "; it must reach the claim stage before it can be filed."};
    }
    if (args.expectedVersion !== undefined && Number(args.expectedVersion) !== this.version) {
      return {ok: false, reason: "The page changed since you read it (version " + this.version + " now). Read the relay again; nothing was filed."};
    }
    const settlement = relay.settlement;
    return {
      ok: true,
      relayId: relay.id,
      title: relay.title,
      hospital: relay.hospital.name,
      patient: relay.patient,
      claimType: relay.claimType,
      total: relay.bill.total,
      payable: settlement.payable,
      cap: settlement.perVisit.cap,
      policyId: settlement.policyId,
      documents: presentDocuments(relay).map((document) => document.id),
      version: this.version,
      note: "Filing records this claim in this browser. It is transmitted to no insurer and moves no money.",
    };
  }

  /**
   * File the claim. Irreversible: a filed claim cannot be reopened or revoked.
   *
   * @param args {expectedVersion, actor}
   * @return {object}
   */
  submitClaim(args = {}) {
    const check = this.checkSubmitClaim(args);
    if (!check.ok) {
      return this.refuse(check.reason);
    }
    const relay = this.relay;
    this.clearTimer();
    relay.status = "filed";
    relay.closedAt = this.now().toISOString();
    relay.claimId = "CR-" + this.now().toISOString().slice(0, 10).replace(/-/g, "") + "-" + String(++this.claimCount).padStart(3, "0");
    relay.timeline.push({
      seq: relay.timeline.length + 1,
      stage: "claim",
      actor: "portal",
      kind: "file",
      status: "ok",
      headline: "Claim " + relay.claimId + " filed for " + won(check.payable) + ".",
      numbers: [
        {label: "Claim", value: relay.claimId},
        {label: "Payable", value: won(check.payable)},
        {label: "Policy", value: check.policyId},
      ],
      notes: ["Filed in this browser only: nothing was sent to an insurer.", "A filed claim cannot be reopened or revoked from this page."],
    });
    this.version += 1;
    this.error = "";
    this.status = "Filed claim " + relay.claimId + " for " + won(check.payable) + ".";
    this.remember({id: relay.id, title: relay.title, status: "filed", payable: check.payable, at: relay.closedAt, claimId: relay.claimId});
    this.render();
    return {ok: true, claimId: relay.claimId, payable: check.payable, policyId: check.policyId};
  }

  /**
   * The read-only part of revoking a relay. Changes nothing.
   *
   * @param args {expectedVersion}
   * @return {object}
   */
  checkRevokeRelay(args = {}) {
    const relay = this.relay;
    if (!relay) {
      return {ok: false, reason: "No relay is open, so there is nothing to revoke."};
    }
    if (relay.status === "filed") {
      return {ok: false, reason: "Claim " + relay.claimId + " is already filed; a filed claim cannot be revoked from this page."};
    }
    if (relay.status === "revoked") {
      return {ok: false, reason: "This relay is already revoked."};
    }
    if (args.expectedVersion !== undefined && Number(args.expectedVersion) !== this.version) {
      return {ok: false, reason: "The page changed since you read it (version " + this.version + " now). Read the relay again; nothing was revoked."};
    }
    return {
      ok: true,
      relayId: relay.id,
      title: relay.title,
      status: relay.status,
      stages: relay.stageIndex,
      payable: relay.settlement ? relay.settlement.payable : null,
      version: this.version,
      note: "Revoking closes this relay for good. The stages stay on the timeline as a record.",
    };
  }

  /**
   * Revoke the relay. Irreversible: it closes and cannot be reopened.
   *
   * @param args {expectedVersion, actor}
   * @return {object}
   */
  revokeRelay(args = {}) {
    const check = this.checkRevokeRelay(args);
    if (!check.ok) {
      return this.refuse(check.reason);
    }
    const relay = this.relay;
    this.clearTimer();
    relay.status = "revoked";
    relay.closedAt = this.now().toISOString();
    relay.timeline.push({
      seq: relay.timeline.length + 1,
      stage: relay.stageIndex > 0 ? STAGES[Math.min(relay.stageIndex - 1, STAGES.length - 1)].id : "intake",
      actor: "portal",
      kind: "revoke",
      status: "revoked",
      headline: "Relay revoked by the patient.",
      numbers: [{label: "Stages taken", value: String(check.stages)}],
      notes: ["The stages above stay as a record; the relay cannot be reopened."],
    });
    this.version += 1;
    this.error = "";
    this.status = "Revoked the relay on " + relay.title + ".";
    this.remember({id: relay.id, title: relay.title, status: "revoked", payable: check.payable, at: relay.closedAt, claimId: ""});
    this.render();
    return {ok: true, status: relay.status};
  }

  /**
   * Add a row to the claim book in this browser.
   * @param row {id, title, status, payable, at, claimId}
   */
  remember(row) {
    this.book = [row, ...this.book.filter((item) => item.id !== row.id)].slice(0, 20);
    this.store.write(this.book);
  }

  // ------------------------------------------------------------------- io

  /** @return {string} The page's base, for resolving the peer's folder. */
  pageBase() {
    if (CareRelayPage.origin) {
      return CareRelayPage.origin;
    }
    if (typeof document !== "undefined" && document.baseURI) {
      return document.baseURI;
    }
    return "http://localhost/";
  }

  /**
   * A plain GET, with the status and the text.
   *
   * @param url The address.
   * @return {Promise<object>} {ok, status, text, error}
   */
  static async browserFetch(url) {
    const entry = {ok: false, status: 0, text: "", error: ""};
    try {
      const response = await fetch(url, {mode: "cors", credentials: "omit", cache: "no-store"});
      entry.status = response.status;
      entry.ok = response.ok;
      entry.text = await response.text();
      if (!response.ok) {
        entry.error = "HTTP " + response.status;
      }
    } catch (error) {
      entry.error = String((error && error.message) || error);
    }
    return entry;
  }

  /**
   * @param text A string.
   * @return {Promise<string>} Its SHA-256 as hex, or "" when the platform has no digest.
   */
  static async sha256(text) {
    const crypto = globalThis.crypto;
    if (!crypto || !crypto.subtle) {
      return "";
    }
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  // ------------------------------------------------------------- rendering

  /** Draw the whole page from the current state. */
  render() {
    this.renderScenarios();
    this.renderForm();
    this.renderRelayHead();
    this.renderStages();
    this.renderLines();
    this.renderSettlement();
    this.renderTimeline();
    this.renderDocuments();
    this.renderPeer();
    this.renderOutcome();
    this.renderBook();
    this.renderStatus(this.error ? this.error : this.status, this.error ? "error" : "ok");
  }

  /**
   * @param id An element id.
   * @return The element, or null when the page has no such id.
   */
  el(id) {
    if (typeof document === "undefined") {
      return null;
    }
    return document.getElementById(id);
  }

  /**
   * @param tag A tag name.
   * @param className A class, or null.
   * @param text Text content, or null.
   * @return {Element}
   */
  static make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) {
      node.setAttribute("class", className);
    }
    if (text !== undefined && text !== null) {
      node.textContent = String(text);
    }
    return node;
  }

  /** The scenario cards. */
  renderScenarios() {
    const list = this.el("scenario-list");
    if (!list) {
      return;
    }
    // Rebuild only when the set changes: re-rendering on every stage would swallow a click.
    if (!list.children || list.children.length !== SCENARIOS.length) {
      this.buildScenarios(list);
    }
    SCENARIOS.forEach((scenario, index) => {
      const card = list.children ? list.children[index] : null;
      if (card) {
        card.setAttribute("class", "scenario" + (scenario.id === this.selectedScenario ? " scenario-on" : ""));
      }
    });
  }

  /**
   * Draw the scenario cards once.
   * @param list The list element.
   */
  buildScenarios(list) {
    list.replaceChildren();
    for (const scenario of SCENARIOS) {
      const card = CareRelayPage.make("button", "scenario" + (scenario.id === this.selectedScenario ? " scenario-on" : ""));
      card.setAttribute("type", "button");
      card.setAttribute("data-scenario", scenario.id);
      card.append(CareRelayPage.make("span", "scenario-category", scenario.category));
      card.append(CareRelayPage.make("span", "scenario-title", scenario.title));
      card.append(CareRelayPage.make("span", "scenario-subtitle", scenario.subtitle));
      const foot = CareRelayPage.make("span", "scenario-foot");
      foot.append(CareRelayPage.make("span", "scenario-total", won(scenario.bill.total)));
      foot.append(CareRelayPage.make("span", "scenario-type", scenario.isCustom ? "your numbers" : scenario.visitType));
      card.append(foot);
      const self = this;
      card.addEventListener("click", function () {
        self.selectScenario(scenario.id);
      });
      list.append(card);
    }
  }

  /** The scenario select. */
  renderForm() {
    const select = this.el("relay-scenario");
    if (select) {
      if (!select.children || select.children.length !== SCENARIOS.length) {
        select.replaceChildren?.();
        for (const scenario of SCENARIOS) {
          const option = document.createElement("option");
          option.value = scenario.id;
          option.textContent = scenario.title;
          select.append(option);
        }
      }
      select.value = this.selectedScenario;
    }
  }

  /** The relay's title, chip and story. */
  renderRelayHead() {
    const relay = this.relay;
    const title = this.el("relay-title");
    const chip = this.el("relay-chip");
    const subtitle = this.el("relay-subtitle");
    const story = this.el("relay-story");
    const label = this.el("stage-label");
    if (!relay) {
      if (title) {
        title.textContent = "No relay open";
      }
      if (chip) {
        chip.textContent = "idle";
        chip.setAttribute("class", "chip-status chip-idle");
      }
      if (subtitle) {
        subtitle.textContent = "Pick a scenario above, or start the relay.";
      }
      if (story) {
        story.textContent = "";
      }
      if (label) {
        label.textContent = "Stage 0 of 4";
      }
      return;
    }
    if (title) {
      title.textContent = relay.title;
    }
    if (chip) {
      chip.textContent = relay.status;
      chip.setAttribute("class", "chip-status " + CareRelayPage.statusClass(relay.status));
    }
    if (subtitle) {
      subtitle.textContent = relay.hospital.name + " · " + relay.hospital.department + (relay.hospital.city ? " · " + relay.hospital.city : "") + " · " + (relay.visitDate || "undated") + " · " + relay.visitType;
    }
    if (story) {
      story.textContent = relay.story;
    }
    if (label) {
      label.textContent = "Stage " + Math.min(relay.stageIndex + 1, relay.maxStages) + " of " + relay.maxStages + " · " + (this.peerPolicy() ? "policy read from the insurer's published network" : "policy from this bundle");
    }
  }

  /**
   * @param status A relay status.
   * @return {string} The chip class for it.
   */
  static statusClass(status) {
    if (status === "filed" || status === "ready") {
      return "chip-agreed";
    }
    if (status === "held" || status === "revoked") {
      return "chip-dead";
    }
    if (status === "relaying") {
      return "chip-live";
    }
    return "chip-idle";
  }

  /** The four-stage strip. */
  renderStages() {
    const strip = this.el("stage-strip");
    if (!strip) {
      return;
    }
    if (!strip.children || strip.children.length !== STAGES.length) {
      strip.replaceChildren();
      for (const stage of STAGES) {
        const item = CareRelayPage.make("div", "stage stage-pending");
        item.setAttribute("data-stage", stage.id);
        item.append(CareRelayPage.make("span", "stage-index", String(STAGES.indexOf(stage) + 1)));
        const body = CareRelayPage.make("span", "stage-body");
        body.append(CareRelayPage.make("span", "stage-name", stage.label));
        body.append(CareRelayPage.make("span", "stage-party", stage.party));
        item.append(body);
        item.append(CareRelayPage.make("span", "stage-state", "pending"));
        strip.append(item);
      }
    }
    const relay = this.relay;
    STAGES.forEach((stage, index) => {
      const item = strip.children ? strip.children[index] : null;
      if (!item) {
        return;
      }
      const state = relay && relay.stages[index] ? relay.stages[index].status : "pending";
      const current = relay && relay.status === "relaying" && relay.stageIndex === index;
      item.setAttribute("class", "stage stage-" + state + (current ? " stage-current" : ""));
      const stateNode = item.children[2];
      if (stateNode) {
        stateNode.textContent = state;
      }
    });
  }

  /** The settlement table and the cap bar. */
  renderSettlement() {
    const relay = this.relay;
    const settlement = relay ? relay.settlement : null;
    const set = (id, text) => {
      const node = this.el(id);
      if (node) {
        node.textContent = text;
      }
    };
    const hold = this.el("settle-hold");
    if (!settlement) {
      for (const id of ["settle-total", "settle-covered", "settle-share", "settle-deductible", "settle-gross", "settle-payable", "settle-gap", "settle-policy"]) {
        set(id, "—");
      }
      if (hold) {
        hold.textContent = relay ? "The payout appears when the document stage runs." : "No relay open.";
      }
      this.renderBar(null, null);
      return;
    }
    set("settle-total", won(settlement.total));
    set("settle-covered", won(settlement.covered) + " · 비급여 " + won(settlement.nonCovered));
    set("settle-share", won(settlement.coinsurance.patientShare));
    set("settle-deductible", won(settlement.deductible));
    set("settle-gross", won(settlement.gross));
    set("settle-payable", won(settlement.payable));
    set("settle-gap", won(settlement.gap));
    set("settle-policy", settlement.policyId);
    if (hold) {
      hold.textContent = relay.status === "held"
        ? "Held: " + missingDocuments(relay.documents).map((document) => document.label + " (" + document.korean + ")").join(", ") + " missing. " + won(settlement.payable) + " waits, and nothing is paid until the paper is attached."
        : settlement.paymentStatement.needed
          ? "Payment statement needed: " + settlement.paymentStatement.reason
          : "No hold. " + settlement.paymentStatement.reason;
    }
    this.renderBar(settlementBar(settlement), settlement);
  }

  /**
   * Draw the bill / cap / payout bar.
   * @param bar A bar from settlementBar(), or null.
   * @param settlement The settlement behind the bar, for the note under it.
   */
  renderBar(bar, settlement) {
    const total = this.el("cap-total");
    const cap = this.el("cap-cap");
    const payable = this.el("cap-payable");
    const note = this.el("cap-note");
    const totalLabel = this.el("cap-total-label");
    const capLabel = this.el("cap-cap-label");
    const payableLabel = this.el("cap-payable-label");
    if (!total || !cap || !payable) {
      return;
    }
    if (!bar) {
      total.style.width = "0%";
      payable.style.width = "0%";
      cap.style.left = "0%";
      if (note) {
        note.textContent = "No bill on the desk.";
      }
      if (totalLabel) {
        totalLabel.textContent = "—";
      }
      if (capLabel) {
        capLabel.textContent = "—";
      }
      if (payableLabel) {
        payableLabel.textContent = "—";
      }
      return;
    }
    total.style.width = bar.totalPercent + "%";
    payable.style.width = bar.payablePercent + "%";
    cap.style.left = bar.capPercent + "%";
    if (totalLabel) {
      totalLabel.textContent = "billed " + won(bar.total);
    }
    if (capLabel) {
      capLabel.textContent = "cap " + won(bar.cap);
    }
    if (payableLabel) {
      payableLabel.textContent = "paid " + won(bar.payable);
    }
    if (note) {
      const ratio = bar.cap > 0 ? (bar.total / bar.cap).toFixed(2) : "0";
      const capped = settlement ? settlement.reduction : 0;
      note.textContent = capped > 0
        ? "The bill is " + ratio + "× the per-visit cap of " + won(bar.cap) + ": " + won(capped) + " of the insurer's share sits above it and is not paid, so the patient carries " + won(bar.total - bar.payable) + " in all."
        : "The bill is under the " + won(bar.cap) + " per-visit cap: the insurer pays its share, and the " + won(bar.total - bar.payable) + " left with the patient is coinsurance and the deductible, which this policy never pays.";
    }
  }

  /** The itemized bill, with each line's coverage class. */
  renderLines() {
    const body = this.el("bill-body");
    if (!body) {
      return;
    }
    body.replaceChildren();
    const relay = this.relay;
    const total = this.el("bill-total-line");
    if (!relay) {
      if (total) {
        total.textContent = "—";
      }
      return;
    }
    for (const line of relay.bill.lines) {
      const row = CareRelayPage.make("tr", "bill-row");
      row.append(CareRelayPage.make("th", "bill-name", line.label));
      const coverage = CareRelayPage.make("td", "bill-coverage");
      const badge = line.coverage === "covered" ? "read" : line.coverage === "excluded" ? "irreversible" : "write";
      coverage.append(CareRelayPage.make("span", "badge badge-" + badge, line.coverage === "nonCovered" ? "비급여" : line.coverage === "covered" ? "급여" : "excluded"));
      row.append(coverage);
      row.append(CareRelayPage.make("td", "mono bill-amount", won(line.amount)));
      row.append(CareRelayPage.make("td", "bill-source", line.source === "pharmacy" ? "pharmacy" : "clinic"));
      body.append(row);
    }
    if (total) {
      total.textContent = won(relay.bill.total);
    }
  }

  /** The stage-by-stage timeline. */  renderTimeline() {
    const list = this.el("timeline");
    if (!list) {
      return;
    }
    list.replaceChildren();
    const relay = this.relay;
    const empty = this.el("timeline-empty");
    const count = this.el("timeline-count");
    const entries = relay ? relay.timeline : [];
    if (count) {
      const stages = entries.filter((entry) => entry.kind !== "resume").length;
      count.textContent = stages + (stages === 1 ? " entry" : " entries") + " across the relay";
    }
    if (empty) {
      empty.hidden = entries.length > 0;
    }
    for (const entry of entries) {
      const row = CareRelayPage.make("li", "tl tl-" + entry.kind + " tl-" + entry.status);
      const head = CareRelayPage.make("div", "tl-head");
      head.append(CareRelayPage.make("span", "tl-seq", "#" + entry.seq));
      head.append(CareRelayPage.make("span", "tl-actor actor-" + entry.actor, CareRelayPage.actorName(entry.actor)));
      head.append(CareRelayPage.make("span", "tl-kind", entry.kind));
      row.append(head);
      row.append(CareRelayPage.make("p", "tl-headline", entry.headline));
      if (entry.numbers && entry.numbers.length) {
        const chips = CareRelayPage.make("div", "tl-numbers");
        for (const number of entry.numbers) {
          const chip = CareRelayPage.make("span", "tl-number");
          chip.append(CareRelayPage.make("span", "tl-number-label", number.label));
          chip.append(CareRelayPage.make("span", "tl-number-value mono", number.value));
          chips.append(chip);
        }
        row.append(chips);
      }
      if (entry.notes && entry.notes.length) {
        const details = CareRelayPage.make("details", "tl-notes");
        details.append(CareRelayPage.make("summary", null, "why"));
        const notes = CareRelayPage.make("ul", null, null);
        for (const note of entry.notes) {
          notes.append(CareRelayPage.make("li", null, note));
        }
        details.append(notes);
        row.append(details);
      }
      list.append(row);
    }
  }

  /**
   * @param actor An actor id.
   * @return {string} The party's name.
   */
  static actorName(actor) {
    const stage = STAGES.find((item) => item.actor === actor);
    return stage ? stage.party : actor;
  }

  /** The document checklist, with an attach button on anything missing. */
  renderDocuments() {
    const list = this.el("documents-list");
    if (!list) {
      return;
    }
    list.replaceChildren();
    const relay = this.relay;
    const count = this.el("documents-count");
    if (!relay) {
      if (count) {
        count.textContent = "No relay open.";
      }
      return;
    }
    const onFile = presentDocuments(relay).length;
    if (count) {
      count.textContent = onFile + " of " + relay.documents.length + " on file · " + relay.claimType + " claim";
    }
    const self = this;
    for (const document of relay.documents) {
      const row = CareRelayPage.make("li", "doc-row doc-" + (document.present ? "present" : "missing"));
      const body = CareRelayPage.make("span", "doc-body");
      body.append(CareRelayPage.make("span", "doc-label", document.label));
      body.append(CareRelayPage.make("span", "doc-korean", document.korean + " · " + document.issuedBy));
      row.append(body);
      row.append(CareRelayPage.make("span", "doc-state", document.present ? "on file" : "missing"));
      if (!document.present && relay.status !== "filed" && relay.status !== "revoked") {
        const button = CareRelayPage.make("button", "ghost small", "Attach");
        button.setAttribute("type", "button");
        button.setAttribute("data-document", document.id);
        button.addEventListener("click", function () {
          self.attach({documentId: document.id, actor: "page"});
        });
        row.append(button);
      }
      list.append(row);
    }
  }

  /** The insurer peer's handshake card. */
  renderPeer() {
    const status = this.el("peer-status");
    const base = this.el("peer-base");
    const agent = this.el("peer-agent");
    const hash = this.el("peer-hash");
    const at = this.el("peer-at");
    const detail = this.el("peer-detail");
    const peer = this.peer;
    if (status) {
      status.textContent = peer.status === "linked" ? "linked" : peer.status === "bundled" ? "bundled fallback" : "not read yet";
      status.setAttribute("class", "chip-status " + (peer.status === "linked" ? "chip-agreed" : peer.status === "bundled" ? "chip-warn" : "chip-idle"));
    }
    if (base) {
      base.textContent = peer.base || "—";
    }
    if (agent) {
      agent.textContent = peer.agent ? peer.agent + " · " + peer.network : "—";
    }
    if (hash) {
      hash.textContent = peer.hash ? peer.hash.slice(0, 16) + "…" : "—";
    }
    if (at) {
      at.textContent = peer.at ? peer.at.replace("T", " ").slice(0, 19) + "Z · " + peer.ms + " ms" : "—";
    }
    if (detail) {
      detail.textContent = peer.status === "linked"
        ? "The page is paying this claim from the policy the insurer publishes, read in " + peer.ms + " ms" + (peer.policy ? " (policy " + peer.policy.id + ")" : "") + ". Any other site can read the same two files."
        : peer.status === "bundled"
          ? "The insurer's published files could not be read (" + peer.error + "), so this page is using its bundled copy of the same policy."
          : "The page falls back to its bundled copy when the peer cannot be read; the chip says which one is in force.";
    }
  }

  /** The outcome card and its two irreversible buttons. */
  renderOutcome() {
    const relay = this.relay;
    const chip = this.el("outcome-chip");
    const note = this.el("outcome-note");
    const lines = this.el("outcome-lines");
    const claim = this.el("claim-btn");
    const revoke = this.el("revoke-btn");
    const ref = this.el("outcome-ref");
    if (lines) {
      lines.replaceChildren();
    }
    if (!relay) {
      if (chip) {
        chip.textContent = "—";
        chip.setAttribute("class", "chip-status chip-idle");
      }
      if (note) {
        note.textContent = "Nothing to file yet.";
      }
      if (claim) {
        claim.disabled = true;
      }
      if (revoke) {
        revoke.disabled = true;
      }
      if (ref) {
        ref.textContent = "";
      }
      return;
    }
    if (chip) {
      chip.textContent = relay.status;
      chip.setAttribute("class", "chip-status " + CareRelayPage.statusClass(relay.status));
    }
    const settlement = relay.settlement;
    if (note) {
      note.textContent = relay.status === "ready"
        ? "The insurer pays " + won(settlement.payable) + " on this claim after coinsurance, the deductible and the cap. Filing it is the visitor's decision."
        : relay.status === "held"
          ? "The claim is held: the payout is computed but nothing is filed until the missing document is attached."
          : relay.status === "filed"
            ? "Claim " + relay.claimId + " is filed. The relay is closed."
            : relay.status === "revoked"
              ? "The relay was revoked before a claim was filed."
              : "Stage " + Math.min(relay.stageIndex + 1, relay.maxStages) + " of " + relay.maxStages + ": the relay is still running.";
    }
    if (lines && settlement) {
      const rows = [
        ["Billed", won(settlement.total)],
        ["Patient coinsurance + deductible", won(settlement.coinsurance.patientShare + settlement.deductible)],
        ["Insurer pays", won(settlement.payable)],
      ];
      if (settlement.reduction > 0) {
        rows.push(["Above the cap", won(settlement.reduction)]);
      }
      rows.push(["Cap", won(settlement.perVisit.cap)], ["Policy", settlement.policyId]);
      for (const [label, value] of rows) {
        const row = CareRelayPage.make("li", "outcome-line");
        row.append(CareRelayPage.make("span", "outcome-line-name", label));
        row.append(CareRelayPage.make("span", "outcome-line-value mono", value));
        lines.append(row);
      }
    }
    if (claim) {
      claim.disabled = relay.status !== "ready";
    }
    if (revoke) {
      revoke.disabled = !(relay.status === "relaying" || relay.status === "held" || relay.status === "ready");
    }
    if (ref) {
      ref.textContent = relay.claimId ? "claim " + relay.claimId : "";
    }
  }

  /** The claim book. */
  renderBook() {
    const list = this.el("book-list");
    if (!list) {
      return;
    }
    list.replaceChildren();
    const count = this.el("book-count");
    if (count) {
      count.textContent = this.book.length
        ? this.book.length + (this.book.length === 1 ? " row" : " rows") + " in this browser"
        : "No claims in this browser.";
    }
    for (const row of this.book) {
      const item = CareRelayPage.make("li", "book-row");
      item.append(CareRelayPage.make("span", "book-status book-" + row.status, row.status));
      item.append(CareRelayPage.make("span", "book-title", row.title));
      item.append(CareRelayPage.make("span", "book-payable mono", row.payable ? won(row.payable) : "—"));
      item.append(CareRelayPage.make("span", "book-id mono", row.claimId || row.id));
      item.append(CareRelayPage.make("span", "book-time", row.at ? row.at.replace("T", " ").slice(0, 16) + "Z" : ""));
      list.append(item);
    }
  }

  /**
   * Write the status line.
   * @param text The message.
   * @param kind "ok", "error" or "busy".
   */
  renderStatus(text, kind) {
    const status = this.el("scan-status");
    if (status) {
      status.textContent = text || "";
      status.setAttribute("class", "scan-status status-" + (kind || "ok"));
    }
    const hint = this.el("demo-hint");
    if (hint) {
      hint.textContent = this.running
        ? "relaying…"
        : this.relay && this.relay.maxStages
          ? this.relay.maxStages + " stages · ≈ " + (this.relay.maxStages * 0.7).toFixed(1) + " s"
          : "1 click · 4 stages · ~2.8 s";
    }
    const open = this.el("relay-open");
    if (open) {
      open.disabled = Boolean(this.busy);
    }
  }
}

// In a browser: draw the page, read the insurer's published policy, and run the first relay
// at once, so a visitor or a judge never lands on an empty board. Reset clears it for their
// own run.
if (typeof window !== "undefined") {
  App.boot();
  App.page.pendingStart = (async () => {
    await App.page.loadPeer();
    await App.page.runDemo({stageMs: 0});
  })();
}
