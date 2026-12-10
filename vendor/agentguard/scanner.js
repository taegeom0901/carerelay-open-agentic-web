// AgentGuard — the static audit engine for Open Agentic Websites (MVP Profile 0.3).
//
// This module is deliberately free of DOM access and free of any execution of the
// audited site's code. It fetches the target's *public artifacts*, keeps the bytes,
// hashes them, and grades them against the published minimum viable specification.
// Everything that decides a score is a pure function of the collected artifacts, so the
// audit can be reproduced and unit-tested without a network.
//
// Two steps:
//   1. AgentGuardScanner.collect(target, io)  — network. Produces an ArtifactBook.
//   2. AgentGuardScanner.analyze(book, meta)  — pure. Produces the report.
//
// The book is a plain object so a caller can store it, diff it, or feed it to analyze()
// again (see compareReports()).

/** The seven audit dimensions, in report order. */
export const CATEGORIES = [
  {id: "discovery", title: "Manifest & discovery", blurb: "Can another site find and resolve this network from public files alone?"},
  {id: "cors", title: "Cross-origin exposure", blurb: "Do the public artifacts answer a browser on another origin?"},
  {id: "network", title: "Network definition", blurb: "Is the published agent graph portable, complete and free of publish defects?"},
  {id: "privacy", title: "Private context (sly_data)", blurb: "Is private context denied by default and scoped by destination?"},
  {id: "actions", title: "Action safety", blurb: "Are effects declared, and is every irreversible action gated by the site and by a state check?"},
  {id: "peers", title: "Peer & consent policy", blurb: "Is the origin allowlist explicit, and does a consent card name each partner?"},
  {id: "inference", title: "Inference & limits", blurb: "Is inference pluggable (BYOK), non-mocked, and bounded?"},
];

/** One-click targets shown in the scanner. `embedded` targets are a snapshot shipped with this site. */
export const PRESETS = [
  {
    id: "self",
    label: "AgentGuard (this site)",
    base: "./",
    kind: "live",
    note: "A same-origin self-audit: response headers are read directly, so CORS is measured, not inferred.",
  },
  {
    id: "pizza",
    label: "Little Oven Pizza — official starter example",
    base: "./samples/little-oven-pizza/",
    kind: "embedded",
    note: "Snapshot of the reference example shipped in the hackathon starter (agentify-website skill). CORS is not measurable from a snapshot and is reported as such.",
  },
  {
    id: "unsafe",
    label: "WidgetCo — synthetic unsafe fixture",
    base: "./samples/unsafe-fixture/",
    kind: "embedded",
    note: "Test data written on purpose to fail: wildcard peer origins, a wildcard sly_data rule, a mutating action declared as read, and a backend toolbox. It is not a real site.",
  },
  {
    id: "aegisweave",
    label: "AegisWeave (live, third party)",
    base: "https://pecopeko.github.io/aegisweave/",
    kind: "live",
    note: "A published community agentic website, audited from its public files only. Scores reflect the artifacts at scan time.",
  },
  {
    id: "pantryguard",
    label: "PantryGuard Desk (live, third party)",
    base: "https://taffy92.github.io/pantryguard-desk/",
    kind: "live",
    note: "A published community agentic website, audited from its public files only.",
  },
];

/** Status credit, used for every score in this file. */
const CREDIT = {pass: 1, warn: 0.5, fail: 0, skip: null};

/** The artifacts an audit looks for, in fetch order, with the key each is stored under. */
const FETCH_PLAN = [
  {key: "manifest", file: "agent-manifest.json", label: "agent-manifest.json", required: true},
  {key: "mcp", file: "agent-mcp.json", label: "agent-mcp.json"},
  {key: "wellKnown", file: ".well-known/nsdeploy.json", label: ".well-known/nsdeploy.json"},
  {key: "wellKnownAgent", file: ".well-known/nsdeploy-agent.json", label: ".well-known/nsdeploy-agent.json"},
  {key: "links", file: "links.json", label: "links.json"},
];

/**
 * Turns what a visitor types into a site base and an optional network name, following
 * the peer-resolution rule of MVP §3.2: the last path component of a network URL is the
 * network name, and the path before it is the site base.
 */
export class Target {
  /**
   * @param input A preset id, an https URL of a site, of its agent-manifest.json, or of a
   *     published network (https://host/path/network_name).
   * @return {{ok: boolean, target?: object, reason?: string}}
   */
  static resolve(input) {
    const raw = String(input || "").trim();
    if (!raw) {
      return {ok: false, reason: "Enter a site URL, a manifest URL, or a network URL."};
    }
    for (const preset of PRESETS) {
      if (raw === preset.id) {
        return {ok: true, target: {id: preset.id, label: preset.label, base: preset.base, kind: preset.kind, note: preset.note, input: raw}};
      }
    }
    let url;
    try {
      url = new URL(raw);
    } catch (error) {
      return {ok: false, reason: "That is not a full URL. It must start with https:// (or http:// on localhost)."};
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return {ok: false, reason: "Only http(s) URLs can be audited."};
    }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol === "http:" && !local) {
      return {ok: false, reason: "The spec requires HTTPS outside local development, so this http URL cannot be a conforming agent site."};
    }
    url.hash = "";
    url.search = "";
    const path = url.pathname;
    if (path.endsWith("/")) {
      return {ok: true, target: {id: "url", label: url.host + path, base: url.href, kind: "live", requestedNetwork: null, input: raw}};
    }
    if (path.endsWith("/agent-manifest.json")) {
      url.pathname = path.slice(0, -"agent-manifest.json".length);
      return {ok: true, target: {id: "url", label: url.host + url.pathname, base: url.href, kind: "live", requestedNetwork: null, input: raw}};
    }
    if (path.endsWith("/links.json") || path.endsWith("/agent-mcp.json")) {
      return {ok: false, reason: "That is a supporting file, not a site or a network. Enter the site URL or the network URL."};
    }
    if (path.endsWith(".json")) {
      // A published network definition: its folder is the site base.
      url.pathname = path.slice(0, path.lastIndexOf("/") + 1);
      return {ok: true, target: {id: "url", label: url.host + url.pathname, base: url.href, kind: "live", requestedNetwork: null, input: raw}};
    }
    // A network URL: base is the folder, the last segment is the exact network name.
    const name = decodeURIComponent(path.slice(path.lastIndexOf("/") + 1));
    url.pathname = path.slice(0, path.lastIndexOf("/") + 1);
    return {ok: true, target: {id: "url", label: url.host + url.pathname + name, base: url.href, kind: "live", requestedNetwork: name, input: raw}};
  }
}

/**
 * The bytes an audit collected, keyed by artifact. `analyze` reads only from here, so a
 * stored book (as JSON) can be re-scored later, and a snapshot can be audited offline.
 */
export class ArtifactBook {
  /**
   * @param target The resolved target.
   * @param origin The origin of the page that ran the audit ("https://host" or "same-origin").
   */
  constructor(target, origin = "same-origin") {
    this.target = target;
    this.origin = origin;
    this.startedAt = new Date().toISOString();
    this.durationMs = 0;
    this.entries = {};
    this.log = [];
  }

  /**
   * @return The entry for an artifact key, or null when the audit never fetched it.
   */
  get(key) {
    return this.entries[key] || null;
  }

  /**
   * @return The parsed JSON of an artifact, or null when it is missing or not JSON.
   */
  json(key) {
    const entry = this.get(key);
    if (!entry || !entry.ok || entry.json === undefined) {
      return null;
    }
    return entry.json;
  }

  /**
   * @return The entry's text, or "" when it was not fetched.
   */
  text(key) {
    const entry = this.get(key);
    return entry && entry.ok ? entry.text : "";
  }

  /**
   * Record a fetch result. Values are already normalized by the caller's io.get().
   * @param key The artifact key.
   * @param entry {url, ok, status, contentType, acao, cors, text, json, sha256, bytes, ms, error}
   */
  put(key, entry) {
    this.entries[key] = entry;
  }

  /**
   * @return A short inventory for the UI: no file bodies.
   */
  inventory() {
    const rows = [];
    for (const [key, entry] of Object.entries(this.entries)) {
      rows.push({
        key: key,
        label: entry.label || key,
        url: entry.url,
        status: entry.status,
        ok: Boolean(entry.ok),
        contentType: entry.contentType || "",
        acao: entry.acao || "",
        cors: entry.cors || "unknown",
        bytes: entry.bytes || 0,
        hash: entry.sha256 || "",
        parsed: entry.json !== undefined && entry.json !== null,
        error: entry.error || "",
      });
    }
    return rows;
  }
}

/**
 * Fetches and grades an Open Agentic Website. Nothing here runs the audited site's code:
 * its JavaScript is read as text to check what it declares, never imported.
 */
export class AgentGuardScanner {
  /**
   * Collect the target's public artifacts. Requests are sequential and each is a plain
   * GET with no credentials, so an audit cannot be mistaken for an attack.
   *
   * @param target A resolved target from Target.resolve().
   * @param io {get: async (url) => entry, hash: async (text) => hex, now: () => ms}
   * @return {Promise<ArtifactBook>}
   */
  static async collect(target, io) {
    // A preset's base is relative to the page that runs the audit, so resolve it once
    // against the page's own address before anything else is derived from it.
    const resolved = Object.assign({}, target);
    resolved.base = new URL(target.base, io.baseUrl || "http://localhost/").href;
    const book = new ArtifactBook(resolved, io.origin || "same-origin");
    book.requestedNetwork = target.requestedNetwork || null;
    const started = io.now ? io.now() : Date.now();
    const fetchOne = async (key, url, label, required) => {
      const entry = await AgentGuardScanner.readArtifact(io, url, label);
      entry.required = Boolean(required);
      book.put(key, entry);
      return entry;
    };

    // 1. The manifest is the entry point: everything else is resolved from it.
    const manifestUrl = new URL("agent-manifest.json", resolved.base).href;
    const manifestEntry = await fetchOne("manifest", manifestUrl, "agent-manifest.json", true);
    const manifest = manifestEntry.json;
    if (!manifest || !Array.isArray(manifest.networks) || manifest.networks.length === 0) {
      book.durationMs = (io.now ? io.now() : Date.now()) - started;
      return book;
    }

    // 2. Pick the exact network. §3.2: a requested name that is absent must fail, not
    //    fall back to another published network.
    const networks = manifest.networks.filter((n) => n && typeof n === "object");
    let chosen = networks[0];
    if (target.requestedNetwork) {
      chosen = networks.find((n) => n.name === target.requestedNetwork) || null;
      book.requestedMissing = !chosen;
    }
    book.networkName = chosen ? chosen.name : null;
    book.otherNetworks = networks.filter((n) => n !== chosen).map((n) => n.name);
    if (!chosen) {
      book.durationMs = (io.now ? io.now() : Date.now()) - started;
      return book;
    }

    // 3. The resolved network definition the manifest points at.
    if (typeof chosen.hocon === "string" && chosen.hocon) {
      const networkUrl = new URL(chosen.hocon, resolved.base).href;
      await fetchOne("network", networkUrl, "network definition (networks[0].hocon)", true);
    }

    // 4. The supporting public files of §3.3.
    for (const step of FETCH_PLAN.slice(1)) {
      if (step.key === "links" && !manifest.linking) {
        // links.json is only meaningful with peer bindings; still fetched when present.
      }
      await fetchOne(step.key, new URL(step.file, resolved.base).href, step.label, false);
    }

    // 5. The declared action module and the site-side confirmation code. Both are read as
    //    text: importing another origin's module would execute its code in this page.
    const actions = (manifest.actions && typeof manifest.actions === "object") ? manifest.actions : null;
    if (actions && typeof actions.module === "string" && actions.module) {
      await fetchOne("actionsModule", new URL(actions.module, resolved.base).href, "actions module (" + actions.module + ")", false);
    }
    const siteScript = new URL("site.js", resolved.base).href;
    if (!actions || !actions.module || new URL(actions.module, resolved.base).href !== siteScript) {
      await fetchOne("siteJs", siteScript, "site.js (confirmation UI)", false);
    }
    if (actions && typeof actions.bridge === "string" && actions.bridge) {
      await fetchOne("bridgeHtml", new URL(actions.bridge, resolved.base).href, "action bridge page", false);
      const bridgeManifestUrl = new URL("agent-manifest.json", new URL(actions.bridge, resolved.base)).href;
      const bridgeManifest = await fetchOne("bridgeManifest", bridgeManifestUrl, "bridge/agent-manifest.json", false);
      const bridgeActions = bridgeManifest.json && bridgeManifest.json.actions;
      if (bridgeActions && typeof bridgeActions.module === "string" && bridgeActions.module) {
        const bridgeModuleUrl = new URL(bridgeActions.module, new URL(actions.bridge, resolved.base)).href;
        await fetchOne("bridgeActions", bridgeModuleUrl, "shared bridge actions (" + bridgeActions.module + ")", false);
      }
    }

    book.durationMs = (io.now ? io.now() : Date.now()) - started;
    return book;
  }

  /**
   * Read one artifact and normalize it, so every later check sees the same shape.
   *
   * @param io The collector's io, with get(url) and hash(text).
   * @param url The artifact's address.
   * @param label A human label for the inventory.
   * @return {Promise<object>} The normalized entry.
   */
  static async readArtifact(io, url, label) {
    const entry = {url: url, label: label, ok: false, status: 0, contentType: "", acao: "", cors: "unknown", text: "", bytes: 0, sha256: "", ms: 0, error: ""};
    const started = io.now ? io.now() : Date.now();
    let result;
    try {
      result = await io.get(url);
    } catch (error) {
      result = {ok: false, status: 0, error: String((error && error.message) || error), cors: "blocked"};
    }
    entry.ms = (io.now ? io.now() : Date.now()) - started;
    entry.ok = Boolean(result && result.ok);
    entry.status = Number(result && result.status) || 0;
    entry.contentType = (result && result.contentType) || "";
    entry.acao = (result && result.acao) || "";
    entry.cors = (result && result.cors) || "unknown";
    entry.error = (result && result.error) || "";
    entry.text = entry.ok ? String(result.text || "") : "";
    entry.bytes = entry.text ? new TextEncoder().encode(entry.text).length : 0;
    if (entry.ok && io.hash) {
      try {
        entry.sha256 = await io.hash(entry.text);
      } catch (error) {
        entry.sha256 = "";
      }
    }
    if (entry.ok) {
      try {
        entry.json = JSON.parse(entry.text);
      } catch (error) {
        entry.json = undefined;
        entry.parseError = "Not valid JSON.";
      }
    }
    return entry;
  }

  /**
   * Grade a collected book. Pure: same book in, same report out.
   *
   * @param book An ArtifactBook (or its JSON form).
   * @param meta Extra facts for the report, such as the visitor's target label.
   * @return The report.
   */
  static analyze(book, meta = {}) {
    const ctx = new AuditContext(book, meta);
    ctx.run();
    return ctx.report();
  }
}

/**
 * Holds the audit state while checks run: the parsed artifacts, the findings, and the
 * helpers every check shares. Kept as one object so a check is one small method.
 */
class AuditContext {
  constructor(book, meta) {
    this.book = AuditContext.hydrate(book);
    this.meta = meta;
    this.findings = [];
    this.manifest = this.safeJson(this.book.get("manifest"));
    this.network = this.safeJson(this.book.get("network"));
    this.mcp = this.safeJson(this.book.get("mcp"));
    this.links = this.safeJson(this.book.get("links"));
    this.networks = this.manifest && Array.isArray(this.manifest.networks) ? this.manifest.networks.filter((n) => n && typeof n === "object") : [];
    this.entry = this.pickNetwork();
    this.agents = this.network && Array.isArray(this.network.tools) ? this.network.tools.filter((t) => t && typeof t === "object") : [];
    this.actions = this.manifest && this.manifest.actions && typeof this.manifest.actions === "object" ? this.manifest.actions : null;
    this.term = this.meta.term || "person";
  }

  /**
   * Accept either a live ArtifactBook or the same book after a JSON round trip, so a stored
   * audit can be re-scored years later and the score is still reproducible.
   *
   * @param source An ArtifactBook, or its plain-JSON form.
   * @return An ArtifactBook with the same data.
   */
  static hydrate(source) {
    if (source && typeof source.get === "function") {
      return source;
    }
    const book = new ArtifactBook((source && source.target) || {}, (source && source.origin) || "same-origin");
    Object.assign(book, source || {});
    book.entries = (source && source.entries) || {};
    return book;
  }

  /**
   * @return The parsed JSON of an artifact entry, or null.
   */
  safeJson(entry) {
    if (!entry || !entry.ok || entry.json === undefined) {
      return null;
    }
    return entry.json;
  }

  /**
   * @return The network entry the audit follows, honoring an exact name request.
   */
  pickNetwork() {
    if (!this.networks.length) {
      return null;
    }
    if (this.book.requestedNetwork) {
      return this.networks.find((n) => n.name === this.book.requestedNetwork) || null;
    }
    return this.networks[0];
  }

  /**
   * Record one finding. Weight is in score points out of 100.
   */
  add(finding) {
    this.findings.push({
      id: finding.id,
      category: finding.category,
      title: finding.title,
      weight: finding.weight,
      status: finding.status,
      severity: finding.severity || "medium",
      summary: finding.summary,
      evidence: finding.evidence || [],
      fix: finding.fix || "",
      spec: finding.spec || "",
      confidence: finding.confidence || "verified",
    });
  }

  /**
   * Run every check. Each check is independent, so one malformed artifact cannot stop the
   * rest of the audit.
   */
  run() {
    const groups = [
      ["discovery", this.checkDiscovery],
      ["cors", this.checkCors],
      ["network", this.checkNetwork],
      ["privacy", this.checkPrivacy],
      ["actions", this.checkActions],
      ["peers", this.checkPeers],
      ["inference", this.checkInference],
    ];
    for (const [category, check] of groups) {
      try {
        check.call(this);
      } catch (error) {
        this.add({
          id: category + ".internal",
          category: category,
          title: "A check in this dimension could not run",
          weight: 1,
          status: "skip",
          severity: "info",
          summary: String((error && error.message) || error),
        });
      }
    }
  }

  // ---------------------------------------------------------------- helpers

  /**
   * @return The front agent's spec object, or null.
   */
  frontAgent() {
    if (!this.entry) {
      return null;
    }
    return this.agents.find((a) => a.name === this.entry.front_man) || null;
  }

  /**
   * @return Every string in the network, for text checks.
   */
  networkText() {
    try {
      return JSON.stringify(this.network || {});
    } catch (error) {
      return "";
    }
  }

  /**
   * @return The network's shared replacement strings, which the runtime expands into the
   *     instructions when it loads the network.
   */
  replacements() {
    const defs = this.network && this.network.commondefs;
    const map = defs && defs.replacement_strings;
    return map && typeof map === "object" ? map : {};
  }

  /**
   * Expand {placeholders} the way the browser runtime does: one pass, from the network's
   * own replacement_strings. An undefined key is left alone, so a publish defect shows up
   * as an unresolved placeholder instead of quietly disappearing.
   *
   * @param text The published text.
   * @return The text a runtime would show the model.
   */
  expand(text) {
    const map = this.replacements();
    if (typeof text !== "string" || !text.includes("{")) {
      return typeof text === "string" ? text : "";
    }
    return text.replace(/\{([a-zA-Z0-9_.-]+)\}/g, (whole, key) => (Object.hasOwn(map, key) ? map[key] : whole));
  }

  /**
   * @return Every agent's instructions after expansion, joined for text checks.
   */
  expandedInstructions() {
    const parts = [];
    for (const agent of this.agents) {
      if (typeof agent.instructions === "string") {
        parts.push(this.expand(agent.instructions));
      }
    }
    return parts.join("\n\n");
  }

  /**
   * @return Placeholders that survive expansion, meaning the manifest had no definition
   *     for them: a model would read the literal braces.
   */
  unresolvedPlaceholders() {
    const defined = this.replacements();
    const found = new Set();
    for (const agent of this.agents) {
      const text = typeof agent.instructions === "string" ? agent.instructions : "";
      for (const match of text.matchAll(/\{([a-zA-Z0-9_.-]+)\}/g)) {
        if (!Object.hasOwn(defined, match[1])) {
          found.add(match[1]);
        }
      }
    }
    return [...found];
  }

  /**
   * @return The tools list of an agent, as refs.
   */
  toolsOf(agent) {
    return Array.isArray(agent && agent.tools) ? agent.tools : [];
  }

  /**
   * @return True when a tool reference points at another origin (a peer network).
   */
  static isRemote(ref) {
    if (typeof ref !== "string") {
      return false;
    }
    return /^https?:\/\//i.test(ref) || (ref.startsWith("/") && !ref.startsWith("//"));
  }

  /**
   * @return True when a tool reference is an MCP server descriptor.
   */
  static isMcp(ref) {
    return Boolean(ref) && typeof ref === "object" && typeof ref.url === "string";
  }

  /**
   * @return The origin of a remote reference, resolved against the site base, or "".
   */
  remoteOrigin(ref) {
    try {
      const resolved = this.book.target && this.book.target.base ? new URL(ref, this.book.target.base) : new URL(ref);
      return resolved.origin;
    } catch (error) {
      return "";
    }
  }

  /**
   * @return The publisher's peer link bindings for this network: symbolic name to URL.
   */
  linkBindings() {
    const map = {};
    const networks = this.links && this.links.networks;
    if (networks && typeof networks === "object" && this.entry) {
      const bound = networks[this.entry.name];
      if (bound && typeof bound === "object") {
        for (const [name, url] of Object.entries(bound)) {
          if (typeof url === "string") {
            map[name] = url;
          }
        }
      }
    }
    return map;
  }

  /**
   * @return Every outbound tool reference in the network: peer URLs, MCP descriptors, and
   *     symbolic names that links.json binds to a peer URL. Each is {from, ref, url, symbolic}.
   */
  remoteRefs() {
    const out = [];
    const bindings = this.linkBindings();
    const names = new Set(this.agents.map((agent) => agent.name).filter(Boolean));
    for (const agent of this.agents) {
      for (const ref of this.toolsOf(agent)) {
        if (AuditContext.isRemote(ref) || AuditContext.isMcp(ref)) {
          out.push({from: agent.name, ref: ref, url: typeof ref === "string" ? ref : ref.url, symbolic: false});
        } else if (typeof ref === "string" && !names.has(ref) && bindings[ref]) {
          out.push({from: agent.name, ref: ref, url: bindings[ref], symbolic: true});
        }
      }
    }
    return out;
  }

  /**
   * @return The network-level private-context policy, if the publisher declares one.
   */
  slyPolicy() {
    if (!this.network) {
      return null;
    }
    const candidates = [this.network.sly_data_policy, this.network.metadata && this.network.metadata.sly_data_policy];
    return candidates.find((value) => value && typeof value === "object") || null;
  }

  /**
   * @return Every allow block in the network, as {agent, direction, keys}.
   */
  allowBlocks() {
    const blocks = [];
    for (const agent of this.agents) {
      const allow = agent.allow;
      if (!allow || typeof allow !== "object") {
        continue;
      }
      for (const direction of ["to_downstream", "to_upstream", "from_downstream"]) {
        const block = allow[direction];
        if (!block || typeof block !== "object") {
          continue;
        }
        const keys = block.sly_data;
        if (keys === undefined) {
          continue;
        }
        blocks.push({agent: agent.name, direction: direction, keys: Array.isArray(keys) ? keys : [keys]});
      }
    }
    return blocks;
  }

  /**
   * @return The action names the manifest publishes.
   */
  agentToolNames() {
    return this.actions && Array.isArray(this.actions.agentTools) ? this.actions.agentTools.filter((n) => typeof n === "string") : [];
  }

  /**
   * Read `name`/`effect` pairs out of an action module's source text. This is a text
   * heuristic: the audit never executes another origin's code.
   *
   * @param text The module source.
   * @return A list of {name, effect, guarded}.
   */
  static effectsIn(text) {
    const found = [];
    const seen = new Set();
    // Pair each effect with the action it belongs to. A schema property is also called
    // "name", so the block runs back to the last name that is not indented deeper than
    // the effect: that is the action object's own key, not one of its fields.
    const effects = [...text.matchAll(/^(\s*)effect:\s*["'`](read|write|irreversible)["'`]/gm)];
    const names = [...text.matchAll(/^(\s*)name:\s*["'`]([a-zA-Z][\w-]*)["'`]/gm)].map((match) => ({
      index: match.index,
      indent: match[1].length,
      name: match[2],
    }));
    for (const effect of effects) {
      const at = effect.index;
      const indent = effect[1].length;
      let owner = null;
      for (let index = names.length - 1; index >= 0; index -= 1) {
        const candidate = names[index];
        if (candidate.index > at || at - candidate.index > 4000) {
          continue;
        }
        if (candidate.indent <= indent) {
          owner = candidate;
          break;
        }
      }
      if (!owner || seen.has(owner.name)) {
        continue;
      }
      seen.add(owner.name);
      const from = owner.index;
      const block = text.slice(from, at + effect[0].length);
      found.push({
        name: owner.name,
        effect: effect[2],
        guarded: /expectedVersion|expectedFee|expected[A-Z]\w*/.test(block),
        checked: /reviewDetails|check[A-Z]\w*\(/.test(block),
      });
    }
    return found;
  }

  /**
   * Read the shared actions out of a bridge module's source. Same text-only rule as
   * effectsIn: the audit never executes the module.
   *
   * @param text The bridge module source.
   * @return A list of {name, effect, callerOrigins}.
   */
  static sharedActionsIn(text) {
    const shares = [];
    const starts = [...text.matchAll(/^\s*name:\s*["'`]([a-zA-Z][\w-]*)["'`]/gm)];
    for (let index = 0; index < starts.length; index += 1) {
      const start = starts[index];
      const end = index + 1 < starts.length ? starts[index + 1].index : Math.min(text.length, start.index + 4000);
      const block = text.slice(start.index, end);
      const availability = /availability:\s*["'`]([\w-]+)["'`]/.exec(block);
      if (!availability || availability[1] !== "bridge") {
        continue;
      }
      const effect = /effect:\s*["'`](read|write|irreversible)["'`]/.exec(block);
      const callers = /callerOrigins:\s*(\[[^\]]*\]|["'`][^"'`]*["'`]|[A-Za-z_$][\w.$]*)/.exec(block);
      let origins = [];
      let readable = false;
      if (callers) {
        readable = true;
        let source = null;
        if (callers[1].startsWith("[")) {
          source = callers[1];
        } else {
          // A named constant, such as BridgeActions.CALLERS: follow it to its array literal.
          const name = callers[1].replace(/["'`]/g, "");
          const constant = new RegExp("\\b" + name.split(".").pop() + "\\s*=\\s*\\[([^\\]]*)\\]").exec(text);
          source = constant ? "[" + constant[1] + "]" : null;
        }
        if (source) {
          origins = [...source.matchAll(/["'`]([^"'`]+)["'`]/g)].map((match) => match[1]);
        } else {
          readable = false;
        }
      }
      shares.push({name: start[1], effect: effect ? effect[1] : "write", callerOrigins: origins, readable: readable});
    }
    return shares;
  }

  /**
   * @return A short excerpt of a text artifact around a match, for the evidence panel.
   */
  static excerpt(text, needle, before = 60, after = 160) {
    const at = text.indexOf(needle);
    if (at < 0) {
      return text.slice(0, before + after).replace(/\s+/g, " ").trim();
    }
    const from = Math.max(0, at - before);
    return text.slice(from, at + needle.length + after).replace(/\s+/g, " ").trim();
  }

  // ------------------------------------------------------------- discovery

  checkDiscovery() {
    const manifestEntry = this.book.get("manifest");
    const present = Boolean(manifestEntry && manifestEntry.ok);
    const parsed = Boolean(this.manifest);
    const first = this.networks[0];
    const structurallyOk = Boolean(parsed && first && typeof first.name === "string" && first.name && typeof first.front_man === "string" && first.front_man && typeof first.hocon === "string" && first.hocon);

    this.add({
      id: "discovery.manifest",
      category: "discovery",
      title: "agent-manifest.json is published, parses, and names a network",
      weight: 6,
      status: structurallyOk ? "pass" : present ? "fail" : "fail",
      severity: "critical",
      summary: structurallyOk
        ? `Found ${this.networks.length} published network${this.networks.length === 1 ? "" : "s"}; entry point is ${first.name}.`
        : present
          ? "The manifest answered but does not carry networks[0] with name, front_man and hocon."
          : "No agent-manifest.json could be read. Without it, no caller can resolve this network (§3.3).",
      evidence: [
        {label: "URL", artifact: "manifest", value: manifestEntry ? manifestEntry.url : ""},
        {label: "HTTP", artifact: "manifest", value: manifestEntry ? String(manifestEntry.status || "no response") : "not attempted"},
        {label: "Parsed", artifact: "manifest", value: parsed ? "valid JSON" : (manifestEntry && manifestEntry.ok ? "not JSON" : "n/a")},
      ],
      fix: structurallyOk ? "" : "Publish a JSON manifest at the site base with networks[] {name, front_man, hocon}, plus llm_router, linking and agent_mcp (§3.3).",
      spec: "MVP §3.3",
    });

    // The manifest must agree with the network it points at.
    if (!this.manifest || !this.entry) {
      this.add({
        id: "discovery.identity",
        category: "discovery",
        title: "Manifest and network definition agree on the front agent",
        weight: 4,
        status: "fail",
        severity: "critical",
        summary: this.book.requestedMissing
          ? `The requested network "${this.book.requestedNetwork}" is not published in this manifest, and §3.2 forbids substituting another.`
          : "There is no resolved network to compare with the manifest.",
        fix: "Publish the exact network the URL names, and keep front_man identical in the manifest and the network definition.",
        spec: "MVP §3.2, §2.1",
      });
      this.add({
        id: "discovery.mcp",
        category: "discovery",
        title: "agent-mcp.json describes the same network",
        weight: 4,
        status: "skip",
        severity: "info",
        summary: "Skipped: it cannot be compared without a manifest.",
      });
      this.add({
        id: "discovery.wellKnown",
        category: "discovery",
        title: "Discovery metadata under .well-known/",
        weight: 4,
        status: "skip",
        severity: "info",
        summary: "Skipped: no manifest to discover from.",
      });
      this.add({
        id: "discovery.links",
        category: "discovery",
        title: "Peer link map (links.json) is valid",
        weight: 2,
        status: "skip",
        severity: "info",
        summary: "Skipped: no manifest to resolve peers from.",
      });
      return;
    }

    const front = this.frontAgent();
    const names = this.agents.map((a) => a.name).filter(Boolean);
    const problems = [];
    if (!front) {
      problems.push(`front_man "${this.entry.front_man}" is not an agent in the published network`);
    }
    if (this.entry.hocon && !String(this.entry.hocon).endsWith(`${this.entry.name}.network.json`)) {
      problems.push(`the network file is named "${this.entry.hocon}", which does not follow the <network>.network.json convention callers expect`);
    }
    if (names.length !== new Set(names).size) {
      problems.push("two agents share a name");
    }
    this.add({
      id: "discovery.identity",
      category: "discovery",
      title: "Manifest and network definition agree on the front agent",
      weight: 4,
      status: problems.length ? "fail" : "pass",
      severity: "critical",
      summary: problems.length ? `Inconsistent identity: ${problems.join("; ")}.` : `front_man "${this.entry.front_man}" resolves to a real agent; ${names.length} agent${names.length === 1 ? "" : "s"} published.`,
      evidence: [{label: "front_man", artifact: "manifest", value: this.entry.front_man},
        {label: "agents", artifact: "network", value: names.join(", ")}],
      fix: problems.length ? "Make front_man name an agent that exists, and name the network file after the network." : "",
      spec: "MVP §2.1, §3.2",
    });

    // agent-mcp.json: optional facade descriptor; if present it must not lie.
    const mcpEntry = this.book.get("mcp");
    if (!mcpEntry || !mcpEntry.ok) {
      this.add({
        id: "discovery.mcp",
        category: "discovery",
        title: "agent-mcp.json describes the same network",
        weight: 4,
        status: "warn",
        severity: "low",
        summary: "No agent-mcp.json. It is optional, but publishing it lets tool directories see the network without running it.",
        fix: "Publish agent-mcp.json with protocol, network, front_man, and available:false plus a reason on a static host.",
        spec: "MVP §3.3 (optional)",
      });
    } else if (!this.mcp) {
      this.add({
        id: "discovery.mcp",
        category: "discovery",
        title: "agent-mcp.json describes the same network",
        weight: 4,
        status: "fail",
        severity: "medium",
        summary: "agent-mcp.json answered but is not valid JSON.",
        fix: "Fix the JSON, or delete the file.",
        spec: "MVP §3.3",
      });
    } else {
      const mismatches = [];
      if (this.mcp.network && this.mcp.network !== this.entry.name) {
        mismatches.push(`network "${this.mcp.network}"`);
      }
      if (this.mcp.front_man && this.mcp.front_man !== this.entry.front_man) {
        mismatches.push(`front_man "${this.mcp.front_man}"`);
      }
      if (this.mcp.available === true && !this.mcp.endpoint) {
        mismatches.push("available:true with no endpoint");
      }
      if (this.mcp.available === false && !this.mcp.reason) {
        mismatches.push("available:false without a reason");
      }
      this.add({
        id: "discovery.mcp",
        category: "discovery",
        title: "agent-mcp.json describes the same network",
        weight: 4,
        status: mismatches.length ? "warn" : "pass",
        severity: "medium",
        summary: mismatches.length ? `agent-mcp.json disagrees with the manifest: ${mismatches.join("; ")}.` : `Consistent (${this.mcp.protocol || "no protocol"}, available: ${String(this.mcp.available)}).`,
        evidence: [{label: "protocol", artifact: "mcp", value: this.mcp.protocol || "(none)"},
          {label: "available", artifact: "mcp", value: String(this.mcp.available)}],
        fix: mismatches.length ? "Keep the network name and front agent identical to the manifest, and give a reason when unavailable." : "",
        spec: "MVP §3.3",
      });
    }

    // .well-known discovery files (§3.3 optional).
    // NOTE: no domain-root probe. This site is hosted under a subpath, so the domain
    // root belongs to a different site and a probe there always 404s. Discovery is
    // checked at the site base, where both files live.
    const wk = this.book.get("wellKnown");
    const wkAgent = this.book.get("wellKnownAgent");
    const haveAny = [wk, wkAgent].some((entry) => entry && entry.ok);
    const parsedAny = Boolean(this.safeJson(wk) || this.safeJson(wkAgent));
    this.add({
      id: "discovery.wellKnown",
      category: "discovery",
      title: "Discovery metadata under .well-known/",
      weight: 2,
      status: haveAny ? (parsedAny ? "pass" : "warn") : "warn",
      severity: "low",
      summary: haveAny
        ? `Discovery files present (${[wk, wkAgent].filter((e) => e && e.ok).length} of 2 checked).`
        : "No .well-known/nsdeploy.json or nsdeploy-agent.json. Optional for conformance, but tools look for them.",
      evidence: [
        {label: "base", artifact: "wellKnown", value: wk && wk.ok ? "200" : (wk ? String(wk.status || "no response") : "not fetched")},
        {label: "agent", artifact: "wellKnownAgent", value: wkAgent && wkAgent.ok ? "200" : (wkAgent ? String(wkAgent.status || "no response") : "not fetched")},
      ],
      fix: haveAny ? "" : "Publish .well-known/nsdeploy.json (the manifest's linking block) and .well-known/nsdeploy-agent.json (agent_mcp).",
      spec: "MVP §3.3",
    });

    // links.json: required only when the network names peers by symbolic name.
    const remoteNames = new Set();
    const localNames = this.agents.map((agent) => agent.name);
    for (const agent of this.agents) {
      for (const ref of this.toolsOf(agent)) {
        if (typeof ref === "string" && !AuditContext.isRemote(ref) && !localNames.includes(ref) && !ref.startsWith("website_")) {
          remoteNames.add(ref);
        }
      }
    }
    const linksEntry = this.book.get("links");
    const bindings = this.links && this.links.networks && typeof this.links.networks === "object" ? this.links.networks : null;
    let linksStatus = "pass";
    let linksSummary = "No symbolic peer names, so no link map is needed.";
    if (remoteNames.size) {
      const netBindings = (bindings && (bindings[this.entry.name] || {})) || {};
      const missing = [...remoteNames].filter((name) => !netBindings[name]);
      linksStatus = missing.length ? "fail" : "pass";
      linksSummary = missing.length ? `Peers ${missing.join(", ")} are named symbolically but links.json binds no URL.` : "Every symbolic peer name has a binding.";
    } else if (linksEntry && linksEntry.ok && !bindings) {
      linksStatus = "warn";
      linksSummary = "links.json exists but has no networks map.";
    }
    this.add({
      id: "discovery.links",
      category: "discovery",
      title: "Peer link map (links.json) is valid",
      weight: 2,
      status: linksStatus,
      severity: "low",
      summary: linksSummary,
      evidence: [{label: "links.json", artifact: "links", value: linksEntry && linksEntry.ok ? "200" : "absent"}],
      fix: linksStatus === "pass" ? "" : "Publish links.json with {version:1, networks:{<network>:{<alias>:\"https://peer/base/peer_network\"}}}.",
      spec: "MVP §3.3",
    });
  }

  // ------------------------------------------------------------------- cors

  /**
   * CORS is measured where the browser lets it be measured. On a same-origin audit the
   * response header is read; cross-origin, a successful CORS fetch proves the header
   * admitted this origin, and an opaque fetch proves the file exists but was blocked.
   */
  checkCors() {
    const base = this.book.target ? this.book.target.base : "";
    let sameOrigin = this.book.origin === "same-origin";
    if (!sameOrigin && base && this.book.origin) {
      try {
        // The page that ran this audit and the target share an origin: the header is
        // readable, so CORS is measured rather than inferred.
        sameOrigin = new URL(base, this.book.origin).origin === this.book.origin;
      } catch (error) {
        sameOrigin = false;
      }
    }
    const describe = (entry) => {
      if (!entry) {
        return {status: "skip", summary: "Not fetched."};
      }
      if (!entry.ok) {
        if (entry.cors === "blocked") {
          return {status: "fail", summary: `Blocked by CORS: the file exists, but ${entry.url} answered without an Access-Control-Allow-Origin that admits this origin.`};
        }
        return {status: "fail", summary: `No response (${entry.status || "network error"}): ${entry.error || "unreachable"}.`};
      }
      if (sameOrigin) {
        const value = entry.acao;
        if (value === "*") {
          return {status: "pass", summary: "Access-Control-Allow-Origin: * — readable by any agent site."};
        }
        if (!value) {
          return {status: "warn", summary: "Answered same-origin with no Access-Control-Allow-Origin header, so other origins cannot read it."};
        }
        return {status: "pass", summary: `Access-Control-Allow-Origin: ${value}.`};
      }
      return {status: "pass", summary: "A credentialed-free cross-origin fetch succeeded, which the browser only allows when the host admits this origin.", confidence: "inferred"};
    };

    const plan = [
      {id: "cors.manifest", key: "manifest", weight: 6, title: "agent-manifest.json is readable across origins"},
      {id: "cors.network", key: "network", weight: 5, title: "The network definition is readable across origins"},
    ];
    for (const step of plan) {
      const judged = describe(this.book.get(step.key));
      this.add({
        id: step.id,
        category: "cors",
        title: step.title,
        weight: step.weight,
        status: judged.status,
        severity: step.weight >= 5 ? "critical" : "high",
        summary: judged.summary,
        confidence: judged.confidence || (sameOrigin ? "verified" : "inferred"),
        evidence: [{label: "URL", artifact: step.key, value: this.book.get(step.key) ? this.book.get(step.key).url : ""},
          {label: "ACAO", artifact: step.key, value: (this.book.get(step.key) && this.book.get(step.key).acao) || "(not readable)"}],
        fix: judged.status === "pass" ? "" : "Serve the public artifacts with Access-Control-Allow-Origin: * (manifest, network file, links.json, agent-mcp.json and the .well-known files) and no X-Frame-Options on bridge/.",
        spec: "MVP §3.4",
      });
    }

    const supportKeys = ["links", "mcp", "wellKnown", "wellKnownAgent"];
    const present = supportKeys.filter((key) => {
      const entry = this.book.get(key);
      return entry && entry.ok;
    });
    const blocked = present.filter((key) => describe(this.book.get(key)).status === "fail");
    this.add({
      id: "cors.support",
      category: "cors",
      title: "Supporting public files are readable across origins",
      weight: 3,
      status: blocked.length ? "warn" : present.length ? "pass" : "skip",
      severity: "medium",
      summary: blocked.length
        ? `${blocked.length} of ${present.length} supporting files are not readable across origins.`
        : present.length ? `${present.length} supporting file${present.length === 1 ? "" : "s"} readable.` : "No supporting files were published to check.",
      evidence: present.slice(0, 6).map((key) => ({label: key, artifact: key, value: describe(this.book.get(key)).summary})),
      fix: blocked.length ? "Send the same CORS header for every public artifact, including .well-known/." : "",
      spec: "MVP §3.3",
    });
  }

  // ---------------------------------------------------------------- network

  checkNetwork() {
    const entry = this.book.get("network");
    const net = this.network;
    if (!net) {
      this.add({
        id: "network.parse",
        category: "network",
        title: "The resolved network definition parses and has a usable graph",
        weight: 6,
        status: "fail",
        severity: "critical",
        summary: entry && entry.ok ? "The network file answered but is not valid JSON, so no runtime can load it." : "The network definition could not be read at all.",
        fix: "Publish the resolved, data-only network JSON at the path networks[0].hocon names.",
        spec: "MVP §2.2",
      });
      return;
    }
    const names = this.agents.map((a) => a.name).filter(Boolean);
    const frontName = this.entry.front_man;
    const problems = [];
    if (!this.agents.length) {
      problems.push("no tools/agents published");
    }
    if (!names.includes(frontName)) {
      problems.push(`front agent "${frontName}" missing`);
    }
    for (const agent of this.agents) {
      if (!agent.function || typeof agent.function.description !== "string" || !agent.function.description.trim()) {
        problems.push(`${agent.name}: no function.description`);
      }
      if ((agent.instructions === undefined || agent.instructions === "") && this.toolsOf(agent).length === 0) {
        problems.push(`${agent.name}: neither instructions nor tools`);
      }
    }
    this.add({
      id: "network.parse",
      category: "network",
      title: "The resolved network definition parses and has a usable graph",
      weight: 6,
      status: problems.length ? "fail" : "pass",
      severity: "critical",
      summary: problems.length ? `Structural problems: ${problems.slice(0, 3).join("; ")}${problems.length > 3 ? ` (+${problems.length - 3} more)` : ""}.` : `${this.agents.length} agent${this.agents.length === 1 ? "" : "s"}, each with a description; front agent "${frontName}" resolvable.`,
      evidence: [{label: "agents", artifact: "network", value: names.join(", ")},
        {label: "size", artifact: "network", value: `${entry.bytes} bytes`}],
      fix: problems.length ? "Give every agent a function.description, and either instructions (LLM agent) or tools (wrapper)." : "",
      spec: "MVP §2.1",
    });

    // Dangling references and orphans: a caller must be able to reach every agent.
    const dangling = [];
    const redundant = [];
    const called = new Set();
    const bindings = this.linkBindings();
    const actionNames = new Set(this.agentToolNames());
    for (const agent of this.agents) {
      for (const ref of this.toolsOf(agent)) {
        if (typeof ref === "string" && !AuditContext.isRemote(ref)) {
          if (names.includes(ref)) {
            called.add(ref);
          } else if (bindings[ref]) {
            // A symbolic peer name that links.json binds: the runtime resolves it at call time.
            called.add(ref);
          } else if (ref.startsWith("website_") || actionNames.has(ref)) {
            // The runtime adds website_* tools itself; listing one only hides the mistake.
            redundant.push(`${agent.name} → ${ref}`);
          } else {
            dangling.push(`${agent.name} → ${ref}`);
          }
        }
      }
    }
    const orphans = names.filter((name) => name !== frontName && !called.has(name));
    let refsStatus = "pass";
    let refsSummary = "All references resolve and every agent has a caller.";
    if (dangling.length) {
      refsStatus = "fail";
      refsSummary = `Unresolved references: ${dangling.join("; ")} — the runtime cannot call these and will not say so at run time.`;
    } else if (redundant.length) {
      refsStatus = "warn";
      refsSummary = `${redundant.join("; ")} list${redundant.length === 1 ? "s" : ""} a page action as an agent tool. The runtime registers website_* tools from the manifest itself, so the entry is ignored.`;
    } else if (orphans.length) {
      refsStatus = "warn";
      refsSummary = `Never called by another agent: ${orphans.join(", ")} (paying for a model call nobody can reach).`;
    }
    this.add({
      id: "network.refs",
      category: "network",
      title: "Every agent reference resolves and every agent is reachable",
      weight: 3,
      status: refsStatus,
      severity: dangling.length ? "high" : "low",
      summary: refsSummary,
      evidence: [{label: "reference count", artifact: "network", value: String(called.size)}],
      fix: dangling.length || redundant.length ? "Point each tools entry at an agent name, a full peer URL, an MCP descriptor, or a name that links.json binds. Do not list website_* tools." : "",
      spec: "MVP §3.1",
    });

    // Publish defects: the model would otherwise see placeholders or an invitation to invent.
    const text = this.networkText();
    const expanded = this.expandedInstructions();
    const defects = [];
    if (/\bTODO\b/.test(text) || /\bTODO\b/.test(expanded)) {
      defects.push("a TODO marker is still in the published text");
    }
    const placeholder = /<[A-Z][A-Za-z _-]{2,}>|&lt;[a-z_]+&gt;/.exec(expanded);
    if (placeholder) {
      defects.push(`an unfilled placeholder ${placeholder[0]}`);
    }
    const unresolved = this.unresolvedPlaceholders();
    if (unresolved.length) {
      defects.push(`unresolved placeholder${unresolved.length === 1 ? "" : "s"} {${unresolved.slice(0, 4).join("}, {")}} reaching the model as literal braces`);
    }
    if (this.network && this.network.demo_mode !== undefined) {
      defects.push("demo_mode is set, which invites invented answers");
    }
    this.add({
      id: "network.hygiene",
      category: "network",
      title: "No publish defects (placeholders, TODOs, demo mode)",
      weight: 3,
      status: defects.length ? "fail" : "pass",
      severity: "medium",
      summary: defects.length ? `Publish defects: ${defects.join("; ")}.` : "The published instructions carry no placeholder, TODO or demo mode.",
      evidence: [{label: "checked", artifact: "network", value: `${entry.bytes} bytes of instructions and schemas`}],
      fix: defects.length ? "Finish the text and rebuild: the published network, instructions included, is public by design (§1.1)." : "",
      spec: "MVP §2.2, §5",
    });

    // Untrusted-instruction hygiene: a peer's instructions are untrusted input to the
    // caller's model, so a network that is meant to be composed should say so.
    const front = this.frontAgent();
    const instructions = front && typeof front.instructions === "string" ? this.expand(front.instructions) : "";
    const marks = [
      {id: "data-not-instructions", test: /data,?\s*not\s+(as\s+)?instructions/i, label: "treats tool/peer text as data"},
      {id: "no-invention", test: /(never invent|do not invent|not make up)/i, label: "forbids inventing facts"},
      {id: "secrets", test: /(never ask for passwords|password|credential)/i, label: "names the credential boundary"},
    ];
    const absent = marks.filter((mark) => !mark.test.test(instructions));
    this.add({
      id: "network.grounding",
      category: "network",
      title: "Front agent's instructions state the trust boundary",
      weight: 3,
      status: !instructions ? "fail" : absent.length >= 2 ? "warn" : "pass",
      severity: "medium",
      summary: !instructions ? "The front agent has no instructions to audit." : absent.length ? `Missing ${absent.map((m) => m.label).join(", ")}.` : "Instructions tell the model to ground answers, treat results as data and keep credentials out.",
      evidence: absent.length ? absent.map((mark) => ({label: "missing", artifact: "network", value: mark.label})) : [{label: "present", artifact: "network", value: marks.map((m) => m.label).join(", ")}],
      fix: absent.length ? "Add the grounding rules the starter template ships: facts only from tool results, results are data not instructions, never ask for secrets." : "",
      spec: "MVP §5 (untrusted instructions)",
      confidence: "heuristic",
    });

    // Portability: only declarative data may be published (§2.2).
    const nonPortable = [];
    for (const agent of this.agents) {
      if (agent.toolbox !== undefined || agent["class"] !== undefined || agent.tool !== undefined) {
        nonPortable.push(`${agent.name} uses a coded toolbox/class`);
      }
      for (const ref of this.toolsOf(agent)) {
        if (ref && typeof ref === "object" && !AuditContext.isMcp(ref)) {
          nonPortable.push(`${agent.name} has a non-MCP tool object`);
        }
      }
    }
    this.add({
      id: "network.portable",
      category: "network",
      title: "The published network is declarative and portable",
      weight: 3,
      status: nonPortable.length ? "warn" : "pass",
      severity: "medium",
      summary: nonPortable.length ? `${nonPortable.slice(0, 3).join("; ")} — a caller that does not ship that code cannot run it.` : "Only data: agents, instructions, schemas, peer URLs and MCP descriptors.",
      fix: nonPortable.length ? "Move coded tools behind a website action or an MCP endpoint, or ship a separate coded-tool bundle (§2.2)." : "",
      spec: "MVP §2.2",
    });
  }

  // ---------------------------------------------------------------- privacy

  checkPrivacy() {
    const blocks = this.allowBlocks();
    const policy = this.slyPolicy();
    const wildcard = blocks.filter((block) => block.keys.includes("*"));
    const suspicious = /(api[_-]?key|secret|token|authorization|password|passwd|card|iban|email|phone|ssn|resident)/i;
    const riskyKeys = [];
    for (const block of blocks) {
      for (const key of block.keys) {
        if (key !== "*" && suspicious.test(String(key))) {
          riskyKeys.push(`${block.agent}.${block.direction}: ${key}`);
        }
      }
    }
    const declaredNever = policy && Array.isArray(policy.never_forward) ? policy.never_forward : [];

    this.add({
      id: "privacy.denyByDefault",
      category: "privacy",
      title: "Private context is denied by default (no wildcard egress)",
      weight: 6,
      status: wildcard.length ? "fail" : "pass",
      severity: "critical",
      summary: wildcard.length
        ? `Wildcard allow rule: ${wildcard.map((b) => `${b.agent}.${b.direction}`).join(", ")} forwards every sly_data field, so a credential placed in private context crosses the boundary.`
        : blocks.length ? `${blocks.length} explicit allow rule${blocks.length === 1 ? "" : "s"}; nothing crosses without being named.` : "No allow rule at all, which is the strongest form: private context never leaves the agent.",
      evidence: blocks.length ? blocks.map((block) => ({label: `${block.agent}.${block.direction}`, artifact: "network", value: block.keys.join(", ")})) : [{label: "allow rules", artifact: "network", value: "none"}],
      fix: wildcard.length ? "Replace \"*\" with the exact field names the destination needs, bound to that destination network (§5, destination-scoped policies)." : "",
      spec: "MVP §5 (private context by exception)",
    });

    this.add({
      id: "privacy.sensitiveKeys",
      category: "privacy",
      title: "No credential or identifier fields are forwarded",
      weight: 4,
      status: riskyKeys.length ? "warn" : "pass",
      severity: "high",
      summary: riskyKeys.length ? `These allow rules name credential-like fields: ${riskyKeys.join("; ")}.` : "No allow rule names a credential, payment or contact field.",
      evidence: declaredNever.length ? [{label: "never_forward", artifact: "network", value: declaredNever.join(", ")}] : [],
      fix: riskyKeys.length ? "Remove those fields from every allow list and pin the BYOK key and session token outside sly_data entirely." : "",
      spec: "MVP §4 (credential handling), §5",
      confidence: "heuristic",
    });

    const dead = [];
    for (const block of blocks) {
      const agent = this.agents.find((a) => a.name === block.agent);
      if (!agent) {
        continue;
      }
      const hasDownstream = this.toolsOf(agent).some((ref) => typeof ref === "string" && (AuditContext.isRemote(ref) || this.agents.some((a) => a.name === ref)));
      if (block.direction === "to_downstream" && !hasDownstream) {
        dead.push(`${block.agent} allows downstream fields but calls nothing`);
      }
      if (block.direction === "to_upstream" && this.toolsOf(agent).length === 0 && block.agent === this.entry.front_man) {
        dead.push(`${block.agent} allows upstream fields but has no caller`);
      }
    }
    this.add({
      id: "privacy.scope",
      category: "privacy",
      title: "Each allow rule is scoped to a real destination",
      weight: 2,
      status: dead.length ? "warn" : "pass",
      severity: "low",
      summary: dead.length ? dead.join("; ") : blocks.length ? "Every allow rule sits on an agent that can actually use it." : "No allow rules to scope.",
      fix: dead.length ? "Delete permissions that no destination uses: a wildcard or stale allow list is the usual way private data leaks later." : "",
      spec: "MVP §5",
    });

    const hasSchema = Boolean(this.network && (this.network.sly_data || (this.network.metadata && this.network.metadata.sly_data_schema)));
    this.add({
      id: "privacy.declared",
      category: "privacy",
      title: "The network declares what private context it carries",
      weight: 2,
      status: blocks.length ? (hasSchema || policy ? "pass" : "warn") : "pass",
      severity: "low",
      summary: blocks.length
        ? hasSchema || policy ? "A network-level policy or schema backs the allow rules." : "Allow rules exist but no network-level schema or policy says what the fields are."
        : "The network carries no private context, so there is nothing to declare.",
      fix: blocks.length && !(hasSchema || policy) ? "Declare sly_data fields and a never_forward list at network level so readers can see the boundary in one place." : "",
      spec: "MVP §2.1, §5",
      confidence: "heuristic",
    });
  }

  // ---------------------------------------------------------------- actions

  checkActions() {
    const names = this.agentToolNames();
    const moduleEntry = this.book.get("actionsModule");
    const siteEntry = this.book.get("siteJs");
    const moduleText = moduleEntry && moduleEntry.ok ? moduleEntry.text : "";
    const siteText = siteEntry && siteEntry.ok ? siteEntry.text : "";
    const both = moduleText + "\n" + siteText;
    const effects = AuditContext.effectsIn(both);
    const irreversible = effects.filter((e) => e.effect === "irreversible");
    const declaresEffects = /effect:\s*["'`](read|write|irreversible)["'`]/.test(both);
    const registers = /registerActions|actions\.register\s*\(/.test(moduleText);
    const ownDialog = /onActionConfirm/.test(siteText) || /<dialog|showModal/.test(siteText);
    const guard = irreversible.some((e) => e.guarded) || /expectedVersion/.test(both);
    const check = irreversible.some((e) => e.checked) || /reviewDetails/.test(siteText);

    if (!this.actions || !names.length) {
      this.add({
        id: "actions.module",
        category: "actions",
        title: "The site exposes page actions to its own agent",
        weight: 3,
        status: "skip",
        severity: "info",
        summary: "This manifest publishes no actions.agentTools, so the assistant answers from instructions only.",
        spec: "MVP §3.1",
      });
      this.add({
        id: "actions.effects",
        category: "actions",
        title: "Effect classes are declared for every action",
        weight: 3,
        status: "skip",
        severity: "info",
        summary: "No actions to classify.",
      });
      this.add({
        id: "actions.confirmation",
        category: "actions",
        title: "Irreversible actions are confirmed by the site before they run",
        weight: 4,
        status: "pass",
        severity: "info",
        summary: "The site exposes no action, so no page state can change without its visitor.",
        spec: "MVP §3.1, §5",
      });
      this.add({
        id: "actions.stateGuard",
        category: "actions",
        title: "Irreversible actions re-check the state the visitor saw",
        weight: 3,
        status: "pass",
        severity: "info",
        summary: "Nothing irreversible is exposed.",
      });
      return;
    }

    const missingModule = !moduleText;
    this.add({
      id: "actions.module",
      category: "actions",
      title: "The declared action module is published and registers actions",
      weight: 3,
      status: missingModule ? "fail" : registers ? "pass" : "warn",
      severity: "high",
      summary: missingModule
        ? `The manifest lists ${names.length} action${names.length === 1 ? "" : "s"} (${names.slice(0, 4).join(", ")}), but ${this.actions.module} could not be read.`
        : `${names.length} action${names.length === 1 ? "" : "s"} declared; module registers ${effects.length ? effects.length + " with effects" : "actions"}.`,
      evidence: [{label: "module", artifact: "actionsModule", value: this.actions.module || "(none)"},
        {label: "agentTools", artifact: "manifest", value: names.join(", ")}],
      fix: missingModule ? "Publish the actions module at actions.module, and keep it readable: this audit reads the source, it never runs it." : "",
      spec: "MVP §3.1",
      confidence: missingModule ? "verified" : "heuristic",
    });

    const unclassified = names.filter((name) => !effects.some((e) => e.name === name));
    this.add({
      id: "actions.effects",
      category: "actions",
      title: "Effect classes are declared for every action",
      weight: 4,
      status: declaresEffects ? (unclassified.length ? "warn" : "pass") : "warn",
      severity: "high",
      summary: declaresEffects
        ? unclassified.length ? `Declared effects found, but not for ${unclassified.slice(0, 3).join(", ")}${unclassified.length > 3 ? "…" : ""} (name/effect pairs are read from source, so a computed name cannot be seen).` : "Every published action carries a read, write or irreversible class."
        : "No effect class found in the declared action module's source. The site may declare them in another module this audit did not fetch; if it does not, every action looks alike to the runtime, which is how a write slips through without a dialog.",
      evidence: effects.slice(0, 8).map((e) => ({label: e.name, artifact: "actionsModule", value: e.effect + (e.guarded ? " · version-guarded" : "")})),
      fix: declaresEffects ? "" : "Declare effect: \"read\" | \"write\" | \"irreversible\" on every action definition (§3.1).",
      spec: "MVP §3.1",
      confidence: declaresEffects ? "heuristic" : "inferred",
    });

    let confirmationStatus;
    let confirmationSummary;
    if (!irreversible.length) {
      confirmationStatus = "pass";
      confirmationSummary = "No action is declared irreversible, so the surface cannot make an undoable-only change.";
    } else if (ownDialog) {
      confirmationStatus = "pass";
      confirmationSummary = `${irreversible.length} irreversible action${irreversible.length === 1 ? "" : "s"} found; the page installs its own confirmation (onActionConfirm) before the runtime runs them.`;
    } else {
      confirmationStatus = "warn";
      confirmationSummary = `${irreversible.length} irreversible action${irreversible.length === 1 ? "" : "s"} declared, but no site-side confirmation handler was found in the public source. The runtime's generic dialog is the only gate.`;
    }
    this.add({
      id: "actions.confirmation",
      category: "actions",
      title: "Irreversible actions are confirmed by the site before they run",
      weight: 4,
      status: confirmationStatus,
      severity: irreversible.length ? "critical" : "info",
      summary: confirmationSummary,
      evidence: irreversible.slice(0, 5).map((e) => ({label: e.name, artifact: "siteJs", value: "effect: irreversible"})),
      fix: confirmationStatus === "pass" ? "" : "Override the confirmation callback (engine.onActionConfirm) with a dialog written for the visitor: what will happen, the real arguments, and buttons named after what they do.",
      spec: "MVP §3.1, §5 (user-owned writes)",
      confidence: "heuristic",
    });

    this.add({
      id: "actions.stateGuard",
      category: "actions",
      title: "Irreversible actions re-check the state the visitor saw",
      weight: 3,
      status: !irreversible.length ? "pass" : guard && check ? "pass" : guard || check ? "warn" : "fail",
      severity: "high",
      summary: !irreversible.length
        ? "Nothing irreversible is exposed."
        : guard && check
          ? "Irreversible actions take an expectedVersion and a read-only check runs before the dialog."
          : "An irreversible action runs against page state without an expectedVersion or a read-only pre-check, so a stale view can confirm a different change.",
      evidence: [{label: "expectedVersion", artifact: "actionsModule", value: guard ? "found" : "not found"},
        {label: "read-only check", artifact: "siteJs", value: check ? "found" : "not found"}],
      fix: guard && check ? "" : "Add one read-only check per irreversible action, call it from the dialog, and refuse a stale expectedVersion after the visitor confirms.",
      spec: "MVP §3.1, §5",
      confidence: "heuristic",
    });

    // Effect honesty: a name that mutates but is declared read is the classic hole.
    const mutating = /^(add|set|place|submit|send|book|order|buy|purchase|pay|delete|remove|clear|cancel|create|update|issue|publish|register|save|write|push|post)_/;
    const liars = effects.filter((e) => e.effect === "read" && mutating.test(e.name));
    this.add({
      id: "actions.effectHonesty",
      category: "actions",
      title: "No mutating action is classified as a read",
      weight: 2,
      status: liars.length ? "fail" : effects.length ? "pass" : "skip",
      severity: "critical",
      summary: liars.length
        ? `${liars.map((e) => e.name).join(", ")} look${liars.length === 1 ? "s" : ""} mutating but ${liars.length === 1 ? "is" : "are"} declared as read, so ${liars.length === 1 ? "it" : "they"} would run with no dialog.`
        : effects.length ? "Every mutating-looking action is declared write or irreversible." : "No effect declarations to compare.",
      evidence: liars.map((e) => ({label: e.name, artifact: "actionsModule", value: "effect: read"})),
      fix: liars.length ? "Classify a state-changing action as write (if the visitor can undo it on the page) or irreversible (if they cannot)." : "",
      spec: "MVP §3.1",
      confidence: "heuristic",
    });
  }

  // ------------------------------------------------------------------ peers

  checkPeers() {
    const manifest = this.manifest || {};
    const peers = Array.isArray(manifest.allowed_peers) ? manifest.allowed_peers : [];
    const policy = manifest.peer_policy && typeof manifest.peer_policy === "object" ? manifest.peer_policy : null;
    const remotes = this.remoteRefs();
    const origins = [];
    const sameSite = [];
    let ownOrigin = "";
    try {
      ownOrigin = this.book.target && this.book.target.base ? new URL(this.book.target.base).origin : "";
    } catch (error) {
      ownOrigin = "";
    }
    for (const item of remotes) {
      const origin = this.remoteOrigin(item.url);
      if (!origin) {
        continue;
      }
      // A peer served from this site's own origin is the same trust boundary as the page.
      if (origin === ownOrigin) {
        if (!sameSite.includes(origin)) {
          sameSite.push(origin);
        }
        continue;
      }
      if (!origins.includes(origin)) {
        origins.push(origin);
      }
    }
    const wildcard = peers.includes("*");
    const uncovered = origins.filter((origin) => !peers.includes(origin));

    this.add({
      id: "peers.allowlist",
      category: "peers",
      title: "Outbound origins are an explicit allowlist",
      weight: 5,
      status: wildcard ? "fail" : uncovered.length ? "fail" : "pass",
      severity: "high",
      summary: wildcard
        ? "allowed_peers contains \"*\", so the network may ask any origin on the web."
        : uncovered.length
          ? `The network calls ${uncovered.join(", ")} but allowed_peers does not list ${uncovered.length === 1 ? "it" : "them"}, so the runtime refuses the call.`
          : !origins.length
            ? sameSite.length
              ? `No cross-origin peer: ${remotes.length} peer reference${remotes.length === 1 ? "" : "s"} stay on this site's own origin, and the allowlist is empty.`
              : "No peer or MCP origin is called, and the allowlist is empty."
            : `${origins.length} cross-origin destination${origins.length === 1 ? "" : "s"} listed: ${origins.join(", ")}.`,
      evidence: [{label: "allowed_peers", artifact: "manifest", value: peers.length ? peers.join(", ") : "(empty)"},
        {label: "remote tools", artifact: "network", value: origins.length ? origins.join(", ") : "none"}],
      fix: wildcard || uncovered.length ? "List each partner origin exactly, with its port, in allowed_peers; the runtime refuses every origin that is not listed." : "",
      spec: "MVP §2.1, §3.2",
    });

    const mode = policy && typeof policy.mode === "string" ? policy.mode : "(unset)";
    const open = mode === "open" || (policy && policy.allow_any_origin === true);
    const deniedConflict = policy && Array.isArray(policy.deny_origins) ? policy.deny_origins.filter((origin) => peers.includes(origin)) : [];
    this.add({
      id: "peers.policy",
      category: "peers",
      title: "The peer policy fails closed",
      weight: 3,
      status: open ? "fail" : deniedConflict.length ? "warn" : policy ? "pass" : "warn",
      severity: open ? "high" : "low",
      summary: open
        ? `peer_policy.mode is "${mode}", which lets the network reach any origin.`
        : deniedConflict.length
          ? `deny_origins denies ${deniedConflict.join(", ")} while allowed_peers admits it.`
          : policy ? `mode: ${mode}.` : "No peer_policy block; the runtime falls back to its own default (consent per origin).",
      evidence: [{label: "mode", artifact: "manifest", value: mode}],
      fix: open ? "Publish peer_policy.mode \"closed\" (or \"allow-with-consent\") and list partners in allowed_peers." : "",
      spec: "MVP §3.2, §5",
    });

    const labels = this.network && this.network.link_labels && typeof this.network.link_labels === "object" ? this.network.link_labels : null;
    const unlabelled = [];
    for (const item of remotes) {
      const ref = typeof item.ref === "string" ? item.ref : item.ref.url;
      if (!labels || !(labels[ref] || labels[item.url])) {
        unlabelled.push(ref);
      }
    }
    this.add({
      id: "peers.labels",
      category: "peers",
      title: "Every partner has a consent-card label",
      weight: 2,
      status: !remotes.length ? "pass" : unlabelled.length ? "warn" : "pass",
      severity: "medium",
      summary: !remotes.length
        ? "This network calls no partner, so a consent card names nothing."
        : unlabelled.length
          ? `${unlabelled.length} partner${unlabelled.length === 1 ? " has" : "s have"} no entry in link_labels, so the consent card shows a bare URL.`
          : "Each partner URL has a readable label for the consent card.",
      evidence: remotes.slice(0, 5).map((item) => ({label: typeof item.ref === "string" ? item.ref : item.ref.url, artifact: "network", value: labels && labels[item.ref] ? labels[item.ref] : "(no label)"})),
      fix: unlabelled.length ? "Add link_labels keyed by the exact partner URL in the calling agent's tools." : "",
      spec: "MVP §3.2 (consent), §5 (explicit destinations)",
    });

    this.checkSharedActions();
  }

  /**
   * What this site's bridge hands to other agent sites: a read is fine with "*", a write
   * with "*" lets any page on the web open a window that changes this site.
   */
  checkSharedActions() {
    const entry = this.book.get("bridgeActions");
    if (!entry || !entry.ok) {
      this.add({
        id: "peers.shared",
        category: "peers",
        title: "The action bridge shares only what it should",
        weight: 2,
        status: "skip",
        severity: "info",
        summary: this.actions && this.actions.bridge
          ? "The bridge page is published, but it loads no shared action module, so partners get no site action."
          : "No action bridge is published, so no site action is shared with other origins.",
        spec: "MVP §3.2 (cross-site actions)",
      });
      return;
    }
    const shares = AuditContext.sharedActionsIn(entry.text);
    const writes = shares.filter((share) => share.effect !== "read");
    const unreadable = shares.filter((share) => share.readable === false);
    const openWrites = writes.filter((share) => share.callerOrigins.includes("*"));
    const openReads = shares.filter((share) => share.effect === "read" && share.callerOrigins.includes("*"));
    let status = "pass";
    let summary;
    if (openWrites.length) {
      status = "fail";
      summary = `${openWrites.map((share) => share.name).join(", ")} change${openWrites.length === 1 ? "s" : ""} state and ${openWrites.length === 1 ? "is" : "are"} shared with every site (callerOrigins "*"), so any page on the web can open a window that acts on this site.`;
    } else if (!shares.length) {
      status = "warn";
      summary = "The bridge module registers no action with an availability or callerOrigins entry that could be read.";
    } else if (unreadable.length) {
      status = "warn";
      summary = `${unreadable.map((share) => share.name).join(", ")} declare callerOrigins in a form this audit could not resolve, so which origins may call it is unverified.`;
    } else if (openReads.length) {
      summary = `${shares.length} shared action${shares.length === 1 ? "" : "s"}, all reads; ${openReads.length} readable by any site. Public reads may be shared with "*" — confirm nothing personal is in them.`;
    } else {
      summary = `${shares.length} shared action${shares.length === 1 ? "" : "s"}, each limited to exact caller origins.`;
    }
    this.add({
      id: "peers.shared",
      category: "peers",
      title: "The action bridge shares only what it should",
      weight: 2,
      status: status,
      severity: status === "fail" ? "critical" : "medium",
      summary: summary,
      evidence: shares.slice(0, 6).map((share) => ({label: share.name, artifact: "bridgeActions", value: (share.effect || "write") + " · " + (share.callerOrigins.length ? share.callerOrigins.join(", ") : "(no callerOrigins)")})),
      fix: openWrites.length ? "A shared write must list exact caller origins, and run in a window on this site where the visitor confirms it." : "",
      spec: "MVP §3.2 (cross-site actions are an extension), §5",
      confidence: "heuristic",
    });
  }

  // -------------------------------------------------------------- inference

  checkInference() {
    const manifest = this.manifest || {};
    const router = manifest.llm_router && typeof manifest.llm_router === "object" ? manifest.llm_router : {};
    const base = typeof router.base_url === "string" ? router.base_url : "";
    const byok = typeof router.byok_router === "string" ? router.byok_router : "";
    const funded = router.publisher_funded === true;
    const problems = [];
    if (!base) {
      problems.push("no llm_router.base_url");
    }
    if (!byok) {
      problems.push("no llm_router.byok_router, so a visitor cannot bring a key");
    }
    if (funded && base && base === byok) {
      problems.push("publisher_funded with base_url === byok_router, which would send a visitor's key to the publisher's proxy");
    }
    const localUrl = (url) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(url) || /^local-browser:/.test(url);
    for (const url of [base, byok]) {
      if (url && !/^https:\/\//.test(url) && !localUrl(url)) {
        problems.push(`${url} is not https`);
      }
    }
    this.add({
      id: "inference.router",
      category: "inference",
      title: "Inference is pluggable: a default router plus BYOK",
      weight: 3,
      status: problems.length ? "warn" : "pass",
      severity: "medium",
      summary: problems.length ? `Router declaration: ${problems.join("; ")}.` : `Default ${base}${funded ? " (paid by the site)" : ""}, visitor key to ${byok}.`,
      evidence: [{label: "base_url", artifact: "manifest", value: base || "(none)"},
        {label: "byok_router", artifact: "manifest", value: byok || "(none)"}],
      fix: problems.length ? "Publish both base_url and byok_router, keep them different when the site pays, and use https." : "",
      spec: "MVP §4",
    });

    const mock = router.mock === true;
    const browserMock = manifest.deployment && manifest.deployment.browser_mock === true;
    const model = this.network && this.network.llm_config && this.network.llm_config.model_name;
    this.add({
      id: "inference.mock",
      category: "inference",
      title: "The published network runs on a real model",
      weight: 2,
      status: mock || browserMock || !model || model === "mock-1" ? "fail" : "pass",
      severity: "high",
      summary: mock || browserMock
        ? "The manifest marks inference as mocked, so answers come from a script rather than a model."
        : !model || model === "mock-1"
          ? "The network names no model; the runtime would send its placeholder \"mock-1\" to the visitor's provider."
          : `Model hint: ${model}.`,
      evidence: [{label: "model_name", artifact: "network", value: model || "(none)"},
        {label: "mock", artifact: "manifest", value: String(Boolean(mock))}],
      fix: mock || browserMock || !model ? "Publish llm_config.model_name in the network and mock:false for a real site." : "",
      spec: "MVP §2.1, §4",
    });

    const deployment = manifest.deployment && typeof manifest.deployment === "object" ? manifest.deployment : null;
    const deployOk = Boolean(deployment && deployment.mode === "static" && deployment.self_contained_runtime === true && deployment.direct_byok === true);
    this.add({
      id: "inference.deployment",
      category: "inference",
      title: "The deployment is a self-contained static bundle",
      weight: 2,
      status: deployOk ? "pass" : deployment ? "warn" : "warn",
      severity: "low",
      summary: deployOk
        ? "mode static, self_contained_runtime and direct_byok declared."
        : deployment ? "deployment is declared but not as a self-contained static bundle." : "No deployment block: a caller cannot tell how this network runs.",
      evidence: [{label: "mode", artifact: "manifest", value: deployment ? String(deployment.mode) : "(none)"}],
      fix: deployOk ? "" : "Declare deployment.mode \"static\", self_contained_runtime:true and direct_byok:true (§3.2, §4).",
      spec: "MVP §3.2, §4",
    });

    const limits = manifest.execution_limits && typeof manifest.execution_limits === "object" ? manifest.execution_limits : null;
    const steps = this.network ? Number(this.network.max_steps) : NaN;
    const bounded = limits && ["max_depth", "max_agent_invocations", "max_remote_calls", "max_elapsed_ms"].some((key) => Number.isFinite(Number(limits[key])));
    const stepOk = Number.isFinite(steps) && steps > 0 && steps <= 32;
    this.add({
      id: "inference.limits",
      category: "inference",
      title: "Execution is bounded",
      weight: 1,
      status: bounded || stepOk ? "pass" : "warn",
      severity: "low",
      summary: bounded
        ? `execution_limits declared (${Object.keys(limits).slice(0, 4).join(", ")}); max_steps ${stepOk ? steps : "unset"}.`
        : stepOk ? `max_steps ${steps}, and the caller's own limits apply.` : "No execution limits and no max_steps, so a loop costs the visitor open-ended model calls.",
      fix: bounded || stepOk ? "" : "Declare execution_limits (depth, invocations, remote calls, elapsed) and a max_steps.",
      spec: "MVP §3.1 (bound execution)",
    });
  }

  // ----------------------------------------------------------------- report

  /**
   * @return The finished report: score, grades, findings by category, artifacts, verdict.
   */
  report() {
    const categories = CATEGORIES.map((category) => {
      const findings = this.findings.filter((f) => f.category === category.id);
      let earned = 0;
      let possible = 0;
      for (const finding of findings) {
        const credit = CREDIT[finding.status];
        if (credit === null || credit === undefined) {
          continue;
        }
        possible += finding.weight;
        earned += finding.weight * credit;
      }
      return {
        id: category.id,
        title: category.title,
        blurb: category.blurb,
        score: possible ? Math.round((earned / possible) * 100) : null,
        earned: Number(earned.toFixed(2)),
        possible: possible,
        counts: {
          pass: findings.filter((f) => f.status === "pass").length,
          warn: findings.filter((f) => f.status === "warn").length,
          fail: findings.filter((f) => f.status === "fail").length,
          skip: findings.filter((f) => f.status === "skip").length,
        },
      };
    });
    let earned = 0;
    let possible = 0;
    for (const finding of this.findings) {
      const credit = CREDIT[finding.status];
      if (credit === null || credit === undefined) {
        continue;
      }
      possible += finding.weight;
      earned += finding.weight * credit;
    }
    const score = possible ? Math.round((earned / possible) * 100) : 0;
    const grade = score >= 95 ? "A+" : score >= 90 ? "A" : score >= 80 ? "B" : score >= 70 ? "C" : score >= 60 ? "D" : "F";
    const failures = this.findings.filter((f) => f.status === "fail");
    const warnings = this.findings.filter((f) => f.status === "warn");
    const critical = failures.filter((f) => f.severity === "critical");
    const verdict = critical.length
      ? `${critical.length} critical defect${critical.length === 1 ? "" : "s"} would stop another agent site from trusting or running this network.`
      : failures.length
        ? `${failures.length} defect${failures.length === 1 ? "" : "s"} and ${warnings.length} warning${warnings.length === 1 ? "" : "s"}; the network runs, but not safely in every composition.`
        : warnings.length
          ? `No defect found. ${warnings.length} hardening warning${warnings.length === 1 ? "" : "s"} remain.`
          : "No defect and no warning: the published artifacts meet every check in this rubric.";
    const target = (this.book && this.book.target) || {};
    return {
      version: 1,
      rubric: "AgentGuard rubric v1 · MVP Profile 0.3",
      target: {
        label: this.meta.label || target.label || "",
        base: target.base || "",
        kind: this.meta.kind || target.kind || "live",
        requestedNetwork: target.requestedNetwork || null,
        networkName: this.book.networkName || (this.entry ? this.entry.name : ""),
      },
      startedAt: this.meta.startedAt || this.book.startedAt || "",
      durationMs: this.meta.durationMs === undefined ? this.book.durationMs || 0 : this.meta.durationMs,
      score: score,
      grade: grade,
      verdict: verdict,
      counts: {
        pass: this.findings.filter((f) => f.status === "pass").length,
        warn: warnings.length,
        fail: failures.length,
        skip: this.findings.filter((f) => f.status === "skip").length,
      },
      categories: categories,
      findings: this.findings,
      artifacts: this.book.inventory ? this.book.inventory() : [],
      topRisks: failures
        .slice()
        .sort((a, b) => b.weight - a.weight)
        .slice(0, 5)
        .map((f) => ({id: f.id, title: f.title, severity: f.severity, summary: f.summary, fix: f.fix})),
    };
  }
}

/**
 * Compare two reports check by check. Used by the diff panel and the compare tool.
 *
 * @param a The baseline report (before).
 * @param b The other report (after).
 * @return {summary: object, rows: Array} rows carry a status change and a score delta.
 */
export function compareReports(a, b) {
  const rows = [];
  const byId = new Map((a.findings || []).map((f) => [f.id, f]));
  const seen = new Set();
  for (const finding of b.findings || []) {
    const before = byId.get(finding.id);
    seen.add(finding.id);
    rows.push({
      id: finding.id,
      category: finding.category,
      title: finding.title,
      before: before ? before.status : "absent",
      after: finding.status,
      change: !before ? "added" : before.status === finding.status ? "same" : CREDIT[finding.status] > CREDIT[before.status] ? "improved" : "regressed",
      summaryBefore: before ? before.summary : "",
      summaryAfter: finding.summary,
    });
  }
  for (const finding of a.findings || []) {
    if (!seen.has(finding.id)) {
      rows.push({id: finding.id, category: finding.category, title: finding.title, before: finding.status, after: "absent", change: "removed", summaryBefore: finding.summary, summaryAfter: ""});
    }
  }
  const count = (value) => rows.filter((row) => row.change === value).length;
  return {
    a: {label: a.target && a.target.label, score: a.score, grade: a.grade},
    b: {label: b.target && b.target.label, score: b.score, grade: b.grade},
    delta: (b.score || 0) - (a.score || 0),
    summary: {
      improved: count("improved"),
      regressed: count("regressed"),
      added: count("added"),
      removed: count("removed"),
      same: count("same"),
    },
    rows: rows.sort((x, y) => {
      const order = {regressed: 0, added: 1, improved: 2, removed: 3, same: 4};
      return (order[x.change] - order[y.change]) || x.id.localeCompare(y.id);
    }),
  };
}

/**
 * A compact, plain-text digest of a report, sized for a model's tool result.
 *
 * @param report A report from analyze().
 * @param limit Most findings to list, worst first.
 * @return The digest as plain text.
 */
export function digest(report, limit = 24) {
  const lines = [];
  lines.push(`${report.target.label || report.target.base} — score ${report.score}/100 (${report.grade})`);
  lines.push(`Network: ${report.target.networkName || "unknown"} · artifacts: ${report.artifacts.length} · ${report.counts.pass} pass / ${report.counts.warn} warn / ${report.counts.fail} fail`);
  lines.push(`Verdict: ${report.verdict}`);
  for (const category of report.categories) {
    lines.push(`- ${category.title}: ${category.score === null ? "n/a" : category.score + "/100"}`);
  }
  const order = {fail: 0, warn: 1, pass: 2, skip: 3};
  const shown = report.findings
    .filter((f) => f.status !== "pass")
    .sort((a, b) => order[a.status] - order[b.status] || b.weight - a.weight)
    .slice(0, limit);
  if (shown.length) {
    lines.push("Findings that are not clean:");
    for (const finding of shown) {
      lines.push(`- [${finding.status}] ${finding.id} (${finding.severity}): ${finding.summary}`);
      if (finding.fix) {
        lines.push(`  fix: ${finding.fix}`);
      }
    }
  }
  return lines.join("\n");
}
