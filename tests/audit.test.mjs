// The security rubric: AgentGuard's own scanner, run over CareRelay's public artifacts.
//
// AgentGuard audits public artifacts only and never runs the audited site's code, so this is
// a real audit of what is published here, not a re-implementation of it. The insurer peer is
// audited the same way, because it is a published agentic site too.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import {AgentGuardScanner, digest} from "../vendor/agentguard/scanner.js";
import {fileFetcher} from "./fixtures.mjs";

const BASE = "http://localhost:8080/carerelay/";
const root = new URL("..", import.meta.url).pathname.replace(/\/$/, "");

/**
 * Audit one folder through the real scanner.
 * @param label A label for the report.
 * @param base The URL the folder answers on.
 * @param missing Paths the host does not serve, for the negative test.
 * @param folder The folder to serve.
 * @return {Promise<object>} The report.
 */
async function audit(label, base, missing = [], folder = root) {
  const io = {
    origin: new URL(base).origin,
    baseUrl: base,
    get: fileFetcher(folder, base, {missing: missing}),
    hash: async (text) => createHash("sha256").update(text).digest("hex"),
    now: () => Date.now(),
  };
  const book = await AgentGuardScanner.collect({base: base, label: label, kind: "live", input: base}, io);
  return AgentGuardScanner.analyze(book, {label: label, kind: "live"});
}

test("the CareRelay desk scores 100/100 (A+) on AgentGuard's rubric", async () => {
  const report = await audit("CareRelay (relay desk)", BASE);
  const dirty = report.findings.filter((finding) => finding.status !== "pass");
  assert.equal(report.score, 100, `Scored ${report.score}: ${JSON.stringify(dirty.map((finding) => finding.id + ": " + finding.summary))}`);
  assert.equal(report.grade, "A+");
  assert.equal(report.findings.filter((finding) => finding.status === "fail").length, 0);
  assert.equal(report.counts.skip, 0, "No check may be skipped: every one must be decided.");
  // Every dimension full, and every artifact hashed.
  for (const category of report.categories) {
    assert.equal(category.score, 100, `${category.id} scored ${category.score}`);
  }
  assert.ok(report.artifacts.some((row) => row.key === "actionsModule" && row.ok));
  assert.ok(report.artifacts.some((row) => row.key === "bridgeActions" && row.ok));
  assert.ok(report.artifacts.every((row) => !row.ok || row.hash.length === 64));
});

test("the insurer peer scores 100/100 (A+) as its own site", async () => {
  const report = await audit("CareRelay Insurer Desk (peer network)", BASE + "peer/", [], path.join(root, "peer"));
  assert.equal(report.score, 100, JSON.stringify(report.findings.filter((finding) => finding.status !== "pass")));
  assert.equal(report.grade, "A+");
  assert.equal(report.target.networkName, "insurer");
  for (const category of report.categories) {
    assert.equal(category.score, 100, `${category.id} scored ${category.score}`);
  }
});

test("the rubric discriminates: a host that hides the manifest fails", async () => {
  const report = await audit("CareRelay, manifest withheld", BASE, ["agent-manifest.json"]);
  assert.ok(report.score < 100, "A site with no manifest must not score 100.");
  const failed = report.findings.filter((finding) => finding.status === "fail").map((finding) => finding.id);
  assert.ok(failed.length >= 1);
  assert.ok(failed.some((id) => id.startsWith("discovery.")), `Expected a discovery failure, got ${failed.join(", ")}`);
});

test("re-scoring the same artifacts gives the same score", async () => {
  const io = {
    origin: new URL(BASE).origin,
    baseUrl: BASE,
    get: fileFetcher(root, BASE),
    hash: async (text) => createHash("sha256").update(text).digest("hex"),
    now: () => Date.now(),
  };
  const book = await AgentGuardScanner.collect({base: BASE, label: "CareRelay (relay desk)", kind: "live", input: BASE}, io);
  const first = AgentGuardScanner.analyze(book, {label: "CareRelay (relay desk)", kind: "live"});
  const second = AgentGuardScanner.analyze(book, {label: "CareRelay (relay desk)", kind: "live"});
  assert.equal(first.score, 100);
  assert.equal(second.score, first.score);
  assert.equal(digest(second, 8), digest(first, 8), "The audit must be a pure function of the artifacts.");
  const stored = JSON.parse(await readFile(new URL("../audit/carerelay-audit.json", import.meta.url), "utf8"));
  assert.equal(stored.reports.length, 2);
  assert.deepEqual(stored.reports.map((report) => report.score), [100, 100]);
});
