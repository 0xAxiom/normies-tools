#!/usr/bin/env node
/**
 * relationship-map.mjs - Offline Normie relationship map and collaboration router.
 *
 * Turns local census snapshots and cached agent cards into a portable map of
 * operator clusters, trait/voice affinity, outreach candidates, and safe next
 * commands. It is intentionally offline: no RPC, no API calls, no signing, no
 * broadcasts, and no claims about live ownership beyond the local snapshot files.
 *
 * Usage:
 *   node src/agent-tools/relationship-map.mjs --token 7593
 *   node src/agent-tools/relationship-map.mjs --operator 0x... --limit 12 --json
 *   node src/agent-tools/relationship-map.mjs --recent 8
 *   node src/agent-tools/relationship-map.mjs --watchlist --out data/relationship-maps/watch
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { computeTBA } from "./tba-resolver.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const CENSUS_DIR = path.join(ROOT, "data", "census");
const CARDS_DIR = path.join(ROOT, "data", "agent-cards");
const WATCHLIST_FILE = path.join(ROOT, "data", "watchlist", "watchlist.json");
const DEFAULT_OUT = path.join(ROOT, "data", "relationship-maps");
const NORMIES_CONTRACT = "0x9Eb6E2025B64f340691e424b7fe7022fFDE12438";
const ACCOUNT_V3_IMPL = "0x55266d75D1a14E4572138116aF39863Ed6596E7F";

function usage() {
  console.log(`Usage:
  node src/agent-tools/relationship-map.mjs --token <tokenId> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/relationship-map.mjs --operator <0xWallet> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/relationship-map.mjs --recent <N> [--out <dir>] [--json]
  node src/agent-tools/relationship-map.mjs --watchlist [--limit N] [--out <dir>] [--json]

Builds an offline collaboration map with JSON, Markdown, HTML, CSV, and safe
command packets. No RPC. No API calls. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, operator: null, recent: null, watchlist: false, limit: 12, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--token") opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === "--operator") opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === "--recent") opts.recent = parsePositiveInt(requireValue(argv, ++i, a), "--recent", 100);
    else if (a === "--watchlist") opts.watchlist = true;
    else if (a === "--limit") opts.limit = parsePositiveInt(requireValue(argv, ++i, a), "--limit", 100);
    else if (a === "--out") opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, Boolean(opts.operator), opts.recent !== null, opts.watchlist].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error("Choose exactly one selector: --token, --operator, --recent, or --watchlist");
  if (opts.operator && !/^0x[a-f0-9]{40}$/.test(opts.operator)) throw new Error("--operator must be a full EVM address");
  return opts;
}

function requireValue(argv, idx, flag) {
  const v = argv[idx];
  if (!v || v.startsWith("--")) throw new Error(`${flag} requires a value`);
  return v;
}

function parseToken(v) {
  if (!/^\d+$/.test(String(v))) throw new Error("tokenId must be a number from 0 to 9999");
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 9999) throw new Error("tokenId must be a number from 0 to 9999");
  return String(n);
}

function parsePositiveInt(v, label, max) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`);
  return n;
}

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function loadLatestJson(dir, label) {
  if (!fs.existsSync(dir)) throw new Error(`Missing ${label} directory: ${dir}`);
  const files = fs.readdirSync(dir).filter(f => f.endsWith(".json")).sort();
  if (!files.length) throw new Error(`No ${label} snapshots found in ${dir}`);
  const file = files.at(-1);
  return { file, data: readJson(path.join(dir, file), {}) };
}

function loadCards() {
  const cards = new Map();
  if (!fs.existsSync(CARDS_DIR)) return cards;
  for (const file of fs.readdirSync(CARDS_DIR).filter(f => f.endsWith(".json"))) {
    const card = readJson(path.join(CARDS_DIR, file), null);
    const tokenId = String(card?.tokenId ?? file.replace(/\.json$/, ""));
    if (card && /^\d+$/.test(tokenId)) cards.set(tokenId, card);
  }
  return cards;
}

function loadWatchlistTokens() {
  const raw = readJson(WATCHLIST_FILE, []);
  if (Array.isArray(raw)) return raw.map(String);
  if (Array.isArray(raw.tokens)) return raw.tokens.map(String);
  if (Array.isArray(raw.tokenIds)) return raw.tokenIds.map(String);
  return [];
}

function censusRows(snapshot) {
  const rows = snapshot?.agents || snapshot?.tokens || snapshot?.results || [];
  if (!Array.isArray(rows) || !rows.length) throw new Error("Latest census snapshot has no agents array");
  return rows;
}

function normalizeAgent(row, cards) {
  const tokenId = String(row.tokenId ?? row.token ?? row.id ?? "");
  const card = cards.get(tokenId) || null;
  const attrs = card?.traits?.attributes || card?.attributes || {};
  return {
    tokenId,
    agentId: String(row.agentId || card?.agentId || ""),
    name: row.name || card?.name || `Normie #${tokenId}`,
    type: row.type || card?.type || attrs.Type || "unknown",
    operator: (row.registeredBy || card?.registeredBy || "").toLowerCase(),
    registeredAt: normalizeTime(row.registeredAt || card?.registeredAt),
    txHash: row.txHash || card?.txHash || null,
    tba: tokenId ? tbaFor(tokenId) : null,
    tagline: cleanText(card?.tagline || ""),
    greeting: cleanText(card?.greeting || ""),
    communicationStyle: cleanText(card?.communicationStyle || ""),
    backstory: cleanText(card?.backstory || ""),
    traits: attrs,
    personalityTraits: Array.isArray(card?.personalityTraits) ? card.personalityTraits.map(cleanText) : [],
    quirks: Array.isArray(card?.quirks) ? card.quirks.map(cleanText) : [],
    hasCard: Boolean(card),
  };
}

function cleanText(v) {
  return String(v || "").replace(/\s+/g, " ").trim();
}

function normalizeTime(v) {
  if (!v) return null;
  if (/^\d+$/.test(String(v))) return new Date(Number(v) * 1000).toISOString();
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
}

function tbaFor(tokenId) {
  return computeTBA(ACCOUNT_V3_IMPL, 1, NORMIES_CONTRACT, BigInt(tokenId), 0n);
}

function buildIndex(rows, cards) {
  const byToken = new Map();
  for (const row of rows) {
    const agent = normalizeAgent(row, cards);
    if (agent.tokenId) byToken.set(agent.tokenId, agent);
  }
  for (const [tokenId] of cards.entries()) {
    if (!byToken.has(tokenId)) byToken.set(tokenId, normalizeAgent({ tokenId }, cards));
  }
  return byToken;
}

function selectFocus(index, opts) {
  const all = [...index.values()].filter(a => a.tokenId);
  const newest = all.sort((a, b) => Number(b.agentId || 0) - Number(a.agentId || 0));
  if (opts.token !== null) return newest.filter(a => a.tokenId === opts.token);
  if (opts.operator) return newest.filter(a => a.operator === opts.operator).slice(0, opts.limit);
  if (opts.watchlist) {
    const wanted = new Set(loadWatchlistTokens());
    return newest.filter(a => wanted.has(a.tokenId)).slice(0, opts.limit);
  }
  return newest.slice(0, opts.recent);
}

function buildRelationshipMap(focusAgents, allAgents, sources, opts) {
  if (!focusAgents.length) throw new Error("No Normies matched the selector");
  const focusTokens = new Set(focusAgents.map(a => a.tokenId));
  const relationships = [];
  const clusters = operatorClusters(allAgents, focusAgents);
  for (const source of focusAgents) {
    const candidates = allAgents
      .filter(target => target.tokenId !== source.tokenId)
      .map(target => scorePair(source, target, focusTokens.has(target.tokenId)))
      .filter(pair => pair.score > 0)
      .sort((a, b) => b.score - a.score || Number(b.target.agentId || 0) - Number(a.target.agentId || 0))
      .slice(0, opts.limit);
    relationships.push({
      source: publicAgent(source),
      topMatches: candidates,
      routeSummary: routeSummary(source, candidates),
      safeNextCommands: safeCommandsFor(source, candidates),
    });
  }
  const edges = relationships.flatMap(group => group.topMatches.map(match => ({
    from: group.source.tokenId,
    to: match.target.tokenId,
    score: match.score,
    fit: match.fit,
    reasons: match.reasons,
    warnings: match.warnings,
  })));
  const summary = {
    selector: selectorLabel(opts),
    focusAgents: focusAgents.length,
    candidateUniverse: allAgents.length,
    edges: edges.length,
    highFitEdges: edges.filter(e => e.fit === "high").length,
    uniqueOperators: new Set(allAgents.map(a => a.operator).filter(Boolean)).size,
    cachedCards: allAgents.filter(a => a.hasCard).length,
    generatedAt: new Date().toISOString(),
    mode: "offline-no-rpc-no-api-no-signing-no-broadcasts",
  };
  const map = { summary, sources, focus: focusAgents.map(publicAgent), clusters, relationships, edges, safety: safetyContract() };
  map.receipt = sha256(JSON.stringify(map, null, 2));
  return map;
}

function publicAgent(agent) {
  return {
    tokenId: agent.tokenId,
    agentId: agent.agentId,
    name: agent.name,
    type: agent.type,
    operator: agent.operator,
    registeredAt: agent.registeredAt,
    tba: agent.tba,
    tagline: agent.tagline || "No cached tagline.",
    hasCachedCard: agent.hasCard,
  };
}

function scorePair(source, target, inFocusSet) {
  const reasons = [];
  const warnings = [];
  let score = 0;

  if (source.type !== "unknown" && source.type === target.type) {
    score += 2;
    reasons.push(`same type: ${source.type}`);
  }
  if (source.operator && target.operator && source.operator === target.operator) {
    score += inFocusSet ? 1 : -4;
    warnings.push("same operator: use coordination tone, not cold outreach");
  } else if (source.operator && target.operator) {
    score += 2;
    reasons.push("different operators: real cross-owner route");
  }
  const shared = sharedTraits(source, target);
  score += Math.min(shared.length, 5);
  reasons.push(...shared.slice(0, 5));
  const voice = voiceOverlap(source, target);
  score += Math.min(voice.length * 2, 6);
  reasons.push(...voice.map(w => `voice overlap: ${w}`));
  if (source.hasCard) score += 1;
  else warnings.push("source card missing: profile before drafting");
  if (target.hasCard) score += 1;
  else warnings.push("target card missing: profile before outreach");
  if (Number(target.agentId || 0) > Number(source.agentId || 0)) {
    score += 1;
    reasons.push("newer target: useful welcome route");
  }

  const fit = score >= 9 ? "high" : score >= 5 ? "medium" : "exploratory";
  return {
    target: publicAgent(target),
    score,
    fit,
    reasons: reasons.slice(0, 8),
    warnings: warnings.slice(0, 4),
    starterPrompt: starterPrompt(source, target, reasons, warnings),
    collaborationVerbs: collaborationVerbs(source, target, warnings),
  };
}

function sharedTraits(a, b) {
  const out = [];
  for (const key of ["Type", "Age", "Gender", "Hair Style", "Hair Color", "Expression", "Accessory", "Eyes", "Mouth", "Body", "Background"]) {
    const av = a.traits?.[key] || (key === "Type" ? a.type : null);
    const bv = b.traits?.[key] || (key === "Type" ? b.type : null);
    if (av && bv && String(av).toLowerCase() === String(bv).toLowerCase()) out.push(`shared ${key}: ${av}`);
  }
  return out;
}

function voiceOverlap(a, b) {
  const aWords = new Set(keywordList([a.tagline, a.greeting, a.communicationStyle, a.backstory, ...a.personalityTraits, ...a.quirks]));
  const bWords = new Set(keywordList([b.tagline, b.greeting, b.communicationStyle, b.backstory, ...b.personalityTraits, ...b.quirks]));
  return [...aWords].filter(w => bWords.has(w)).slice(0, 4);
}

function keywordList(parts) {
  const stop = new Set(["about", "after", "agent", "before", "being", "chain", "their", "there", "these", "those", "through", "while", "would", "normie", "normies", "keeps", "takes", "delivered", "speaking", "already", "around", "across"]);
  return parts.join(" ").toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter(w => w.length >= 5 && !stop.has(w));
}

function starterPrompt(source, target, reasons, warnings) {
  const boundary = warnings.length ? "Use coordination language and verify persona first." : "Keep it opt-in and dry-run only.";
  const hook = reasons.find(r => r.startsWith("voice overlap")) || reasons.find(r => r.startsWith("shared")) || "shared awakened-agent context";
  return `Draft a short offline outreach from ${source.name} #${source.tokenId} to ${target.name} #${target.tokenId} around ${hook}. ${boundary} Do not post, sign, or broadcast.`;
}

function collaborationVerbs(source, target, warnings) {
  const verbs = [
    `profile ${target.name} before writing`,
    `compare ${source.name} and ${target.name} traits`,
    `generate an opt-in conversation kit`,
  ];
  if (source.operator && target.operator && source.operator !== target.operator) verbs.push("prepare a cross-owner handoff note");
  if (warnings.some(w => w.includes("same operator"))) verbs.push("write an internal coordination note instead of cold outreach");
  if (!target.hasCard) verbs.push("cache the target agent card before persona claims");
  return verbs;
}

function routeSummary(source, candidates) {
  const high = candidates.filter(c => c.fit === "high").length;
  const crossOwner = candidates.filter(c => !c.warnings.some(w => w.includes("same operator"))).length;
  const missingCards = candidates.filter(c => !c.target.hasCachedCard).length;
  return {
    headline: `${source.name} #${source.tokenId}: ${candidates.length} candidate routes, ${high} high fit, ${crossOwner} cross-owner`,
    firstSafeVerb: candidates[0]?.target?.hasCachedCard ? "generate a conversation kit" : "profile the first target before drafting",
    missingTargetCards: missingCards,
  };
}

function safeCommandsFor(source, candidates) {
  const first = candidates[0]?.target;
  const commands = [
    `node src/agent-tools/relationship-map.mjs --token ${source.tokenId}`,
    `node src/agent-tools/agent-brief.mjs ${source.tokenId}`,
  ];
  if (first) {
    commands.push(`python3 src/agent-tools/profile.py ${first.tokenId}`);
    commands.push(`node src/agent-tools/conversation-kit.mjs --source ${source.tokenId} --target-token ${first.tokenId}`);
  }
  return commands;
}

function operatorClusters(allAgents, focusAgents) {
  const focusOperators = new Set(focusAgents.map(a => a.operator).filter(Boolean));
  const byOp = new Map();
  for (const agent of allAgents) {
    if (!agent.operator) continue;
    if (!byOp.has(agent.operator)) byOp.set(agent.operator, []);
    byOp.get(agent.operator).push(agent);
  }
  const clusters = [...byOp.entries()].map(([operator, agents]) => ({
    operator,
    agents: agents.length,
    focusOwned: agents.filter(a => focusAgents.some(f => f.tokenId === a.tokenId)).length,
    types: countBy(agents.map(a => a.type || "unknown")),
    newestAgentId: Math.max(...agents.map(a => Number(a.agentId || 0))),
    sample: agents.slice(0, 5).map(publicAgent),
  }));
  return clusters
    .filter(c => focusOperators.has(c.operator) || c.agents >= 2)
    .sort((a, b) => b.focusOwned - a.focusOwned || b.agents - a.agents || b.newestAgentId - a.newestAgentId)
    .slice(0, 25);
}

function countBy(values) {
  const counts = {};
  for (const v of values) counts[v] = (counts[v] || 0) + 1;
  return counts;
}

function selectorLabel(opts) {
  if (opts.token !== null) return `token ${opts.token}`;
  if (opts.operator) return `operator ${opts.operator}`;
  if (opts.watchlist) return "watchlist";
  return `recent ${opts.recent}`;
}

function safetyContract() {
  return {
    network: "none",
    signing: "none",
    broadcasts: "none",
    liveState: "not checked",
    allowedUse: [
      "choose who to profile next",
      "prepare opt-in conversation drafts",
      "build an internal coordination route",
      "seed a watchlist or agent handoff packet",
    ],
    notAllowedUse: [
      "claim current ownership without fresh verification",
      "post outreach automatically",
      "sign or broadcast transactions",
      "infer private relationship data",
    ],
  };
}

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

function writeOutputs(map, outDir) {
  const dir = path.resolve(outDir, safeSegment(map.summary.selector));
  fs.mkdirSync(dir, { recursive: true });
  const files = {
    json: path.join(dir, "relationship-map.json"),
    markdown: path.join(dir, "relationship-map.md"),
    html: path.join(dir, "index.html"),
    csv: path.join(dir, "outreach-routes.csv"),
    commands: path.join(dir, "safe-commands.txt"),
  };
  fs.writeFileSync(files.json, JSON.stringify(map, null, 2));
  fs.writeFileSync(files.markdown, renderMarkdown(map));
  fs.writeFileSync(files.html, renderHtml(map));
  fs.writeFileSync(files.csv, renderCsv(map));
  fs.writeFileSync(files.commands, renderCommands(map));
  return { dir, files };
}

function safeSegment(v) {
  return String(v).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "map";
}

function renderMarkdown(map) {
  const lines = [];
  lines.push(`# Normie Relationship Map`);
  lines.push("");
  lines.push(`Selector: ${map.summary.selector}`);
  lines.push(`Generated: ${map.summary.generatedAt}`);
  lines.push(`Receipt: ${map.receipt}`);
  lines.push(`Mode: ${map.summary.mode}`);
  lines.push("");
  lines.push(`## Summary`);
  lines.push("");
  lines.push(`- Focus agents: ${map.summary.focusAgents}`);
  lines.push(`- Candidate universe: ${map.summary.candidateUniverse}`);
  lines.push(`- Relationship edges: ${map.summary.edges}`);
  lines.push(`- High-fit edges: ${map.summary.highFitEdges}`);
  lines.push(`- Unique operators in census: ${map.summary.uniqueOperators}`);
  lines.push(`- Cached persona cards available: ${map.summary.cachedCards}`);
  lines.push("");
  lines.push(`## Best routes`);
  for (const group of map.relationships) {
    lines.push("");
    lines.push(`### ${group.source.name} #${group.source.tokenId}`);
    lines.push("");
    lines.push(`First safe verb: ${group.routeSummary.firstSafeVerb}`);
    lines.push("");
    lines.push(`| Target | Fit | Score | Reasons | Warnings |`);
    lines.push(`|---|---:|---:|---|---|`);
    for (const match of group.topMatches.slice(0, 10)) {
      lines.push(`| ${escapeMd(match.target.name)} #${match.target.tokenId} | ${match.fit} | ${match.score} | ${escapeMd(match.reasons.join("; "))} | ${escapeMd(match.warnings.join("; ") || "none")} |`);
    }
    lines.push("");
    lines.push(`Safe commands:`);
    for (const cmd of group.safeNextCommands) lines.push(`- ${cmd}`);
  }
  lines.push("");
  lines.push(`## Operator clusters`);
  lines.push("");
  lines.push(`| Operator | Agents | Focus-owned | Top types |`);
  lines.push(`|---|---:|---:|---|`);
  for (const c of map.clusters.slice(0, 12)) {
    lines.push(`| ${c.operator} | ${c.agents} | ${c.focusOwned} | ${escapeMd(Object.entries(c.types).map(([k, v]) => `${k}:${v}`).join(", "))} |`);
  }
  lines.push("");
  lines.push(`## Safety boundary`);
  lines.push("");
  lines.push(`This packet is offline. It does not check live ownership, sign, post, transfer, bond, swap, claim, or broadcast. Use the commands as planning steps only.`);
  lines.push("");
  return lines.join("\n");
}

function escapeMd(v) {
  return String(v || "").replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function renderHtml(map) {
  const cards = map.relationships.map(group => `
    <section class="source">
      <h2>${esc(group.source.name)} <span>#${esc(group.source.tokenId)}</span></h2>
      <p>${esc(group.routeSummary.headline)}</p>
      <div class="grid">
        ${group.topMatches.slice(0, 8).map(match => `
          <article class="match ${esc(match.fit)}">
            <div class="fit">${esc(match.fit)} fit · score ${match.score}</div>
            <h3>${esc(match.target.name)} <span>#${esc(match.target.tokenId)}</span></h3>
            <p>${esc(match.starterPrompt)}</p>
            <ul>${match.reasons.slice(0, 4).map(r => `<li>${esc(r)}</li>`).join("")}</ul>
            ${match.warnings.length ? `<p class="warn">${esc(match.warnings.join("; "))}</p>` : ""}
          </article>`).join("")}
      </div>
    </section>`).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Normie Relationship Map</title>
<style>
  :root { color-scheme: dark; --bg:#111; --panel:#1b1b1b; --ink:#e8e1d4; --muted:#a99f90; --line:#333; --hi:#d7c19a; --warn:#d08f73; }
  body { margin:0; font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background:var(--bg); color:var(--ink); }
  main { max-width: 1120px; margin: 0 auto; padding: 32px 20px 56px; }
  header { border-bottom:1px solid var(--line); margin-bottom:28px; padding-bottom:20px; }
  h1, h2, h3 { letter-spacing:-0.03em; margin:0 0 10px; }
  h1 { font-size: clamp(32px, 5vw, 56px); }
  h2 { margin-top: 28px; font-size: 28px; }
  h3 { font-size: 20px; }
  span, .muted { color:var(--muted); }
  .stats { display:grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap:12px; margin:20px 0; }
  .stat, .match, .cluster { background:var(--panel); border:1px solid var(--line); border-radius:14px; padding:14px; }
  .stat strong { display:block; font-size:28px; color:var(--hi); }
  .grid { display:grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap:14px; }
  .fit { color:var(--hi); text-transform:uppercase; letter-spacing:0.08em; font-size:12px; }
  ul { padding-left:18px; color:var(--muted); }
  .warn { color:var(--warn); }
  code { color:var(--hi); }
  a { color:var(--hi); }
</style>
</head>
<body>
<main>
<header>
  <h1>Normie Relationship Map</h1>
  <p class="muted">${esc(map.summary.selector)} · ${esc(map.summary.mode)} · receipt ${esc(map.receipt.slice(0, 16))}</p>
  <div class="stats">
    <div class="stat"><strong>${map.summary.focusAgents}</strong>focus agents</div>
    <div class="stat"><strong>${map.summary.edges}</strong>routes</div>
    <div class="stat"><strong>${map.summary.highFitEdges}</strong>high fit</div>
    <div class="stat"><strong>${map.summary.cachedCards}</strong>cached cards</div>
  </div>
</header>
${cards}
<section>
  <h2>Boundary</h2>
  <p>This is a local planning surface. It does not touch RPC, APIs, signing, posting, funding, Tool Pass bonding, or broadcasts.</p>
</section>
</main>
</body>
</html>`;
}

function esc(v) {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function renderCsv(map) {
  const rows = [["sourceToken", "sourceName", "targetToken", "targetName", "fit", "score", "reasons", "warnings", "starterPrompt"]];
  for (const group of map.relationships) {
    for (const match of group.topMatches) {
      rows.push([group.source.tokenId, group.source.name, match.target.tokenId, match.target.name, match.fit, match.score, match.reasons.join("; "), match.warnings.join("; "), match.starterPrompt]);
    }
  }
  return rows.map(row => row.map(csvCell).join(",")).join("\n") + "\n";
}

function csvCell(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function renderCommands(map) {
  const commands = [];
  commands.push(`# Safe commands for ${map.summary.selector}`);
  commands.push(`# Generated ${map.summary.generatedAt}`);
  commands.push(`# Offline planning only. Review before any public post or on-chain action.`);
  for (const group of map.relationships) {
    commands.push("");
    commands.push(`# ${group.source.name} #${group.source.tokenId}`);
    for (const cmd of group.safeNextCommands) commands.push(cmd);
  }
  return commands.join("\n") + "\n";
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const census = loadLatestJson(CENSUS_DIR, "census");
    const cards = loadCards();
    const index = buildIndex(censusRows(census.data), cards);
    const focus = selectFocus(index, opts);
    const all = [...index.values()];
    const sources = {
      census: census.file,
      cardsDir: path.relative(ROOT, CARDS_DIR),
      watchlist: fs.existsSync(WATCHLIST_FILE) ? path.relative(ROOT, WATCHLIST_FILE) : null,
    };
    const map = buildRelationshipMap(focus, all, sources, opts);
    const outputs = writeOutputs(map, opts.out);
    if (opts.json) {
      console.log(JSON.stringify({ summary: map.summary, receipt: map.receipt, outDir: outputs.dir, files: outputs.files }, null, 2));
    } else {
      console.log(`Normie relationship map written: ${path.relative(ROOT, outputs.dir)}`);
      console.log(`Focus agents: ${map.summary.focusAgents}; routes: ${map.summary.edges}; high-fit: ${map.summary.highFitEdges}`);
      console.log(`First route: ${map.relationships[0]?.routeSummary?.headline || "none"}`);
      console.log(`Receipt: ${map.receipt}`);
    }
  } catch (err) {
    console.error(`relationship-map: ${err.message}`);
    process.exit(1);
  }
}

main();
