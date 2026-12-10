// Feeds the page and the peer reader files from disk, so the tests exercise the real page,
// the real negotiation engine and the real published artifacts without a network.
import {readFile} from "node:fs/promises";

/**
 * Build a fetcher that serves files from a folder the way a CORS-enabled host would.
 *
 * @param root The folder the site is served from.
 * @param base The URL prefix that folder answers on, such as "http://localhost:8080/dealroom/".
 * @param options {missing: string[], acao: string} paths that answer 404, and the header
 * @return {function(string): Promise<object>}
 */
export function fileFetcher(root, base, options = {}) {
  const missing = new Set(options.missing || []);
  const acao = options.acao === undefined ? "*" : options.acao;
  const folder = root.endsWith("/") ? root : root + "/";
  return async function get(url) {
    if (!url.startsWith(base)) {
      return {ok: false, status: 404, text: "", error: "HTTP 404", acao: acao, cors: "allowed"};
    }
    const relative = decodeURIComponent(url.slice(base.length)).replace(/^\.?\//, "");
    if (missing.has(relative)) {
      return {ok: false, status: 404, text: "", error: "HTTP 404", acao: acao, cors: "allowed"};
    }
    try {
      return {ok: true, status: 200, text: await readFile(new URL("./" + relative, "file://" + folder), "utf8"), acao: acao, cors: "allowed"};
    } catch (error) {
      return {ok: false, status: 404, text: "", error: "HTTP 404", acao: acao, cors: "allowed"};
    }
  };
}
