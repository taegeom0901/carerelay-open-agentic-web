// Audit CareRelay (and its published insurer peer) with AgentGuard's own engine.
//
// Usage:
//   node tools/audit_carerelay.mjs [--write]
//
// It serves this folder's public artifacts from disk the way a CORS-enabled host would,
// runs AgentGuard's real collect() + analyze() over them, prints the score and every
// finding that is not clean, and with --write stores the report in audit/.
//
// AgentGuard is entry 1 of this hackathon; its scanner is the rubric this site is held to.

import {mkdir, readFile, writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import path from "node:path";
import {AgentGuardScanner, digest} from "../vendor/agentguard/scanner.js";

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = "http://localhost:8080/carerelay/";

/**
 * Answer like a host that sends Access-Control-Allow-Origin: * on every file, which is what
 * GitHub Pages does and what serve_site.mjs does for a local check.
 *
 * @param root The folder to serve.
 * @param base The URL prefix it answers on.
 * @return {Promise<function(string): Promise<object>>}
 */
async function fileFetcher(root, base) {
  return async function get(url) {
    if (!url.startsWith(base)) {
      return {ok: false, status: 404, contentType: "text/plain", acao: "*", cors: "allowed", text: "", error: "HTTP 404"};
    }
    const relative = decodeURIComponent(url.slice(base.length)).replace(/^\//, "") || "index.html";
    try {
      const text = await readFile(path.join(root, relative), "utf8");
      const json = relative.endsWith(".json");
      return {ok: true, status: 200, contentType: json ? "application/json" : "text/javascript", acao: "*", cors: "allowed", text: text};
    } catch (error) {
      return {ok: false, status: 404, contentType: "text/plain", acao: "*", cors: "allowed", text: "", error: "HTTP 404"};
    }
  };
}

/**
 * Audit one target folder through the real scanner.
 *
 * @param label A label for the report.
 * @param folder The folder.
 * @param base The URL that folder answers on.
 * @return {Promise<object>} The report.
 */
async function audit(label, folder, base) {
  const io = {
    origin: new URL(base).origin,
    baseUrl: base,
    get: await fileFetcher(folder, base),
    hash: async (text) => {
      const {createHash} = await import("node:crypto");
      return createHash("sha256").update(text).digest("hex");
    },
    now: () => Date.now(),
  };
  const book = await AgentGuardScanner.collect({base: base, label: label, kind: "live", input: base}, io);
  return AgentGuardScanner.analyze(book, {label: label, kind: "live"});
}

/**
 * @param report An AgentGuard report.
 * @return {string} A Markdown file of it.
 */
function markdown(report) {
  const lines = [];
  lines.push(`# CareRelay audit — ${report.target.label}`);
  lines.push("");
  lines.push(`- Score: **${report.score}/100 (${report.grade})**`);
  lines.push(`- Verdict: ${report.verdict}`);
  lines.push(`- Rubric: ${report.rubric}`);
  lines.push(`- Target: ${report.target.base}`);
  lines.push(`- Network: \`${report.target.networkName}\``);
  lines.push(`- Audited: ${report.startedAt} (${Math.round(report.durationMs)} ms)`);
  lines.push(`- Auditor: AgentGuard scanner v1 (entry 1), reading public artifacts only; no target code executed`);
  lines.push("");
  lines.push("## Dimensions");
  lines.push("");
  lines.push("| Dimension | Score | pass / warn / fail |");
  lines.push("| --- | --- | --- |");
  for (const category of report.categories) {
    lines.push(`| ${category.title} | ${category.score === null ? "n/a" : category.score + "/100"} | ${category.counts.pass} / ${category.counts.warn} / ${category.counts.fail} |`);
  }
  lines.push("");
  lines.push("## Findings");
  lines.push("");
  for (const finding of report.findings) {
    lines.push(`### [${finding.status.toUpperCase()}] ${finding.id} — ${finding.title}`);
    lines.push("");
    lines.push(`- Severity: ${finding.severity} · weight ${finding.weight} · ${finding.confidence}`);
    lines.push(`- ${finding.summary}`);
    for (const evidence of finding.evidence) {
      if (evidence.value) {
        lines.push(`- Evidence · ${evidence.label}: ${String(evidence.value).slice(0, 300)}`);
      }
    }
    if (finding.fix) {
      lines.push(`- Fix: ${finding.fix}`);
    }
    if (finding.spec) {
      lines.push(`- Reference: ${finding.spec}`);
    }
    lines.push("");
  }
  lines.push("## Artifacts");
  lines.push("");
  lines.push("| Artifact | HTTP | CORS | Bytes | SHA-256 |");
  lines.push("| --- | --- | --- | --- | --- |");
  for (const row of report.artifacts) {
    lines.push(`| ${row.label} | ${row.status || "—"} | ${row.cors} | ${row.bytes} | ${row.hash ? "`" + row.hash + "`" : "—"} |`);
  }
  lines.push("");
  return lines.join("\n");
}

const write = process.argv.includes("--write");
const reports = [];
for (const [label, folder, base] of [
  ["CareRelay (relay desk)", SITE, BASE],
  ["CareRelay Insurer Desk (peer network)", path.join(SITE, "peer"), BASE + "peer/"],
]) {
  const report = await audit(label, folder, base);
  reports.push(report);
  console.log("=".repeat(72));
  console.log(digest(report, 12));
  const dirty = report.findings.filter((finding) => finding.status !== "pass");
  console.log(`\n${report.counts.pass} pass · ${report.counts.warn} warn · ${report.counts.fail} fail · ${report.counts.skip} skipped`);
  if (!dirty.length) {
    console.log("Every check passed.");
  }
  for (const finding of dirty) {
    console.log(`- [${finding.status}] ${finding.id} (${finding.weight} pt): ${finding.summary}`);
  }
}

if (write) {
  await mkdir(path.join(SITE, "audit"), {recursive: true});
  await writeFile(path.join(SITE, "audit", "carerelay-audit.json"), JSON.stringify({auditedAt: new Date().toISOString(), reports: reports}, null, 2) + "\n");
  await writeFile(path.join(SITE, "audit", "carerelay-audit.md"), reports.map(markdown).join("\n\n---\n\n") + "\n");
  console.log("\nWrote audit/carerelay-audit.json and audit/carerelay-audit.md");
}

const worst = Math.min(...reports.map((report) => report.score));
process.exitCode = worst === 100 ? 0 : 1;
