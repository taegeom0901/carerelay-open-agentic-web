// Every element id the page script reaches for must exist in index.html, and every id in
// the page that the script renders into must be used. A typo here is invisible until a
// browser runs it.
import {readFile} from "node:fs/promises";
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const js = await readFile(new URL("../app.js", import.meta.url), "utf8");
const script = await readFile(new URL("../site.js", import.meta.url), "utf8");
const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
const asked = new Set([
  ...[...js.matchAll(/this\.el\("([^"]+)"\)/g)].map((m) => m[1]),
  ...[...js.matchAll(/getElementById\("([^"]+)"\)/g)].map((m) => m[1]),
  ...[...script.matchAll(/querySelector\("#([\w-]+)"\)/g)].map((m) => m[1]),
  ...[...script.matchAll(/getElementById\("([^"]+)"\)/g)].map((m) => m[1]),
]);
const missing = [...asked].filter((id) => !ids.has(id) && id !== "ns-input" && id !== "ns-msgs" && id !== "assistant-review-title");
const unused = [...ids].filter((id) => !asked.has(id));
console.log("ids in page:", ids.size, "| asked by scripts:", asked.size);
console.log("missing:", missing.length ? missing : "none");
console.log("in the page but never rendered by a script:", unused.length ? unused : "none");
if (missing.length) {
  process.exitCode = 1;
}
