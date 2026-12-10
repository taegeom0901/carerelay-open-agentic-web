// Runs app.js the way a browser does — window defined, the auto-start — against a DOM
// stand-in, so the boot path is exercised without a browser.
//
//   SITE=http://127.0.0.1:8099/ node tools/browser_check.mjs live   # against a served copy
//   node tools/browser_check.mjs                                    # offline: peer falls back
//
// With `live`, serve the site first:
//   node ../agentic-web-starter/skills/agentify-website/scripts/serve_site.mjs . --port 8099
import {readFile} from "node:fs/promises";
import {StubDocument} from "../tests/stub_document.mjs";
import {StubElement} from "../tests/stub_element.mjs";
import {StubOption} from "../tests/stub_option.mjs";

const BASE = process.env.SITE || "http://127.0.0.1:8099/";
const live = process.argv.includes("live");
globalThis.document = StubDocument.fromHtml(await readFile(new URL("../index.html", import.meta.url), "utf8"), BASE);
globalThis.document.URL = BASE;
globalThis.document.baseURI = BASE;
globalThis.document.provide("#ns-input", [new StubElement("textarea")]);
globalThis.Option = StubOption;
globalThis.window = globalThis;
if (!live) {
  // No host: the peer read must fail over to the bundled policy, and the relay must still run.
  globalThis.fetch = async () => ({ok: false, status: 404, text: async () => "", error: "offline"});
}

const {App} = await import("../app.js");
App.setOrigin(BASE);
App.setClock(() => new Date("2026-12-10T06:00:00Z"));
await App.page.pendingStart;

const relay = App.page.relay;
const state = App.page.getState().relay;
console.log("relay:", relay.scenarioId, relay.status, "| stages:", state.stageIndex + "/" + state.maxStages,
  "| billed", state.bill.total);
console.log("settlement:", JSON.stringify({
  coinsurance: state.settlement.coinsurance.patientShare,
  deductible: state.settlement.deductible,
  payable: state.settlement.payable,
  gap: state.settlement.gap,
  binding: state.settlement.binding,
}));
console.log("peer:", App.page.peer.status, App.page.peer.error ? "— " + App.page.peer.error : "");
console.log("timeline rows:", document.getElementById("timeline").children.length,
  "| stages:", document.getElementById("stage-strip").children.length,
  "| bill lines:", document.getElementById("bill-body").children.length);
console.log("payable on page:", document.getElementById("settle-payable").textContent,
  "| gap:", document.getElementById("settle-gap").textContent,
  "| hold:", document.getElementById("settle-hold").textContent.slice(0, 60));
console.log("outcome:", document.getElementById("outcome-chip").textContent,
  "| claim enabled:", !document.getElementById("claim-btn").disabled);
App.page.clearTimer();
process.exitCode = relay.status === "ready" ? 0 : 1;
