#!/usr/bin/env node
/**
 * handoff-site.mjs - Offline static handoff site for Normie agents.
 *
 * Builds a portable local website from census snapshots and cached agent cards.
 * The site gives an owner or agent builder a safe handoff surface: per-agent
 * pages, context JSON, starter prompt cards, a risk ledger, and rerunnable
 * commands. It never calls RPC/APIs, never signs, and never broadcasts.
 *
 * Usage:
 *   node src/agent-tools/handoff-site.mjs --token 7593
 *   node src/agent-tools/handoff-site.mjs --recent 5 --json
 *   node src/agent-tools/handoff-site.mjs --operator 0x... --limit 10
 *   node src/agent-tools/handoff-site.mjs --watchlist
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
const DEFAULT_OUT = path.join(ROOT, "data", "handoff-sites");
const NORMIES_CONTRACT = "0x9Eb6E2025B64f340691e424b7fe7022fFDE12438";
const ACCOUNT_V3_IMPL = "0x55266d75D1a14E4572138116aF39863Ed6596E7F";
const MAX_TOKEN = 9999;

function usage() {
  console.log(`Usage:
  node src/agent-tools/handoff-site.mjs --token <tokenId> [--out <dir>] [--json]
  node src/agent-tools/handoff-site.mjs --recent <N> [--out <dir>] [--json]
  node src/agent-tools/handoff-site.mjs --operator <0xWallet> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/handoff-site.mjs --watchlist [--limit N] [--out <dir>] [--json]

Generates a local static handoff site with per-agent pages, context JSON, prompt
cards, a risk ledger CSV, and safe command packet. No RPC. No API calls. No
signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, recent: null, operator: null, watchlist: false, limit: 8, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--token") opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === "--recent") opts.recent = parsePositiveInt(requireValue(argv, ++i, a), "--recent", 50);
    else if (a === "--operator") opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === "--watchlist") opts.watchlist = true;
    else if (a === "--limit") opts.limit = parsePositiveInt(requireValue(argv, ++i, a), "--limit", 100);
    else if (a === "--out") opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, opts.recent !== null, Boolean(opts.operator), opts.watchlist].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error("Choose exactly one selector: --token, --recent, --operator, or --watchlist");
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
  if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error("tokenId must be a number from 0 to 9999");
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

function latestJson(dir, label) {
  if (!fs.existsSync(dir)) throw new Error(`Missing ${label} directory: ${dir}`);
  const files = fs.readdirSync(dir).filter(f => f.endsWith(".json")).sort();
  if (!files.length) throw new Error(`No ${label} snapshots found in ${dir}`);
  const file = files.at(-1);
  return { file, path: path.join(dir, file), data: readJson(path.join(dir, file), {}) };
}

function loadCards() {
  const cards = new Map();
  if (!fs.existsSync(CARDS_DIR)) return cards;
  for (const file of fs.readdirSync(CARDS_DIR).filter(f => f.endsWith(".json"))) {
    const card = readJson(path.join(CARDS_DIR, file), null);
    if (!card) continue;
    const tokenId = String(card.tokenId ?? file.replace(/\.json$/, ""));
    if (/^\d+$/.test(tokenId)) cards.set(tokenId, card);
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

function selectorSlug(opts) {
  if (opts.token) return `token-${opts.token}`;
  if (opts.operator) return `operator-${opts.operator.slice(2, 10)}`;
  if (opts.watchlist) return "watchlist";
  return `recent-${opts.recent}`;
}

function timestampSlug() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function selectRows(rows, opts) {
  const sorted = rows.filter(r => r.tokenId !== undefined && r.tokenId !== null).sort((a, b) => Number(b.agentId || 0) - Number(a.agentId || 0));
  if (opts.token) {
    const found = sorted.find(r => String(r.tokenId) === opts.token);
    if (!found) throw new Error(`Token ${opts.token} not found in latest census snapshot`);
    return [found];
  }
  if (opts.operator) return sorted.filter(r => (r.registeredBy || "").toLowerCase() === opts.operator).slice(0, opts.limit);
  if (opts.watchlist) {
    const wanted = new Set(loadWatchlistTokens());
    if (!wanted.size) throw new Error(`Watchlist is empty or missing: ${WATCHLIST_FILE}`);
    return sorted.filter(r => wanted.has(String(r.tokenId))).slice(0, opts.limit);
  }
  return sorted.slice(0, opts.recent);
}

function normalizeTime(v) {
  if (!v) return "unknown";
  if (/^\d+$/.test(String(v))) return new Date(Number(v) * 1000).toISOString();
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
}

function cleanText(v, max = 600) {
  return String(v || "").replace(/[—–]/g, "-").replace(/[`\\!$]/g, "").replace(/\s+/g, " ").trim().slice(0, max).trim();
}

function escapeHtml(v) {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function csvCell(v) {
  return `"${String(v ?? "").replace(/"/g, '""')}"`;
}

function hashObject(obj) {
  return createHash("sha256").update(JSON.stringify(obj)).digest("hex");
}

function shortAddress(v) {
  if (!v) return "unknown";
  return `${v.slice(0, 6)}...${v.slice(-4)}`;
}

function tbaFor(tokenId) {
  return computeTBA(ACCOUNT_V3_IMPL, 1, NORMIES_CONTRACT, BigInt(tokenId), 0n);
}

function traitPairs(card) {
  const attrs = card?.traits?.attributes || card?.attributes || {};
  return Object.entries(attrs)
    .filter(([, v]) => v !== null && v !== undefined && String(v).trim())
    .map(([k, v]) => ({ trait: cleanText(k, 80), value: cleanText(v, 120) }))
    .slice(0, 12);
}

function normalizeAgent(row, cards) {
  const tokenId = String(row.tokenId ?? row.token ?? row.id ?? "");
  const card = cards.get(tokenId) || null;
  const traits = traitPairs(card);
  const name = cleanText(row.name || card?.name || `Normie ${tokenId}`, 100);
  const type = cleanText(row.type || card?.type || card?.traits?.attributes?.Type || "unknown", 60);
  const operator = (row.registeredBy || card?.registeredBy || "unknown").toLowerCase();
  const agent = {
    tokenId,
    agentId: String(row.agentId || card?.agentId || ""),
    name,
    type,
    tagline: cleanText(card?.tagline || `Awakened ${type} Normie with local census evidence`, 160),
    operator,
    registeredAt: normalizeTime(row.registeredAt || card?.registeredAt),
    txHash: row.txHash || card?.txHash || null,
    tba: tokenId ? tbaFor(tokenId) : null,
    hasCachedAgentCard: Boolean(card),
    greeting: cleanText(card?.greeting || "", 220),
    communicationStyle: cleanText(card?.communicationStyle || "", 220),
    backstory: cleanText(card?.backstory || "", 800),
    personalityTraits: Array.isArray(card?.personalityTraits) ? card.personalityTraits.map(v => cleanText(v, 120)).filter(Boolean).slice(0, 8) : [],
    quirks: Array.isArray(card?.quirks) ? card.quirks.map(v => cleanText(v, 120)).filter(Boolean).slice(0, 8) : [],
    traits,
  };
  agent.risks = riskLedger(agent);
  agent.safeCommands = safeCommands(agent.tokenId);
  agent.promptCard = promptCard(agent);
  agent.nextActions = nextActions(agent);
  return agent;
}

function riskLedger(agent) {
  const rows = [
    { risk: "No live signing", boundary: "This packet is offline context only", ownerAction: "Use dry-run tools first", severity: "hard-stop" },
    { risk: "Persona confidence", boundary: agent.hasCachedAgentCard ? "Cached agent card found" : "No cached card found", ownerAction: agent.hasCachedAgentCard ? "Review prompt before use" : "Run profile.py before voice claims", severity: agent.hasCachedAgentCard ? "review" : "missing-evidence" },
    { risk: "Tool Pass and funding", boundary: "Local handoff does not prove balances", ownerAction: "Run readiness-check or tba-inventory before activation", severity: "verify-before-action" },
    { risk: "Public copy", boundary: "Claims are derived from local files", ownerAction: "Gate any post before publishing", severity: "content-gate" },
  ];
  if (!agent.agentId) rows.push({ risk: "Agent binding", boundary: "Missing agentId in census row", ownerAction: "Refresh census before handoff", severity: "missing-evidence" });
  return rows;
}

function safeCommands(tokenId) {
  return [
    `node src/agent-tools/normie-dossier.mjs ${tokenId}`,
    `node src/agent-tools/readiness-check.mjs ${tokenId}`,
    `node src/agent-tools/claim-room.mjs --token ${tokenId}`,
    `node src/agent-tools/share-card.mjs --token ${tokenId}`,
    `node src/agent-tools/watchlist.mjs add ${tokenId}`,
  ];
}

function nextActions(agent) {
  const actions = [];
  actions.push(agent.hasCachedAgentCard ? "Review the cached persona card with the receiving agent" : "Cache the agent profile before making personality claims");
  actions.push("Run readiness-check before any funding, Tool Pass bond, or post path");
  actions.push("Give the receiving agent the context JSON and prompt card, not wallet authority");
  actions.push("Add the token to watchlist before changing owner or activation state");
  return actions;
}

function promptCard(agent) {
  const traitLine = agent.traits.length ? agent.traits.slice(0, 6).map(t => `${t.trait}: ${t.value}`).join("; ") : "No cached trait list";
  return `You are helping with Normie ${agent.tokenId}, ${agent.name}. Treat this as a read-only handoff. Known local facts: type ${agent.type}; TBA ${agent.tba}; operator ${agent.operator}; traits ${traitLine}. Do not request private keys, sign transactions, move tokens, publish posts, or claim live state without a fresh verification command. Start by summarizing what is known, what is missing, and which safe command should be run next.`;
}

function publicSummary(agent) {
  return cleanText(`Normie ${agent.tokenId} (${agent.name}) is an awakened ${agent.type} agent in the local census. This handoff site packages context, prompts, risks, and safe next commands for another agent before any wallet action.`, 260);
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function writeJson(file, obj) {
  fs.writeFileSync(file, `${JSON.stringify(obj, null, 2)}\n`);
}

function renderIndex(agents, manifest) {
  const cards = agents.map(a => `
    <article class="card">
      <p class="eyebrow">Normie ${escapeHtml(a.tokenId)} ${escapeHtml(a.type)}</p>
      <h2><a href="agents/${escapeHtml(a.tokenId)}.html">${escapeHtml(a.name)}</a></h2>
      <p>${escapeHtml(publicSummary(a))}</p>
      <dl>
        <dt>TBA</dt><dd>${escapeHtml(a.tba)}</dd>
        <dt>Operator</dt><dd>${escapeHtml(shortAddress(a.operator))}</dd>
        <dt>Persona card</dt><dd>${a.hasCachedAgentCard ? "cached" : "missing"}</dd>
      </dl>
    </article>`).join("\n");
  return htmlPage("Normies handoff site", `
    <header>
      <p class="eyebrow">Offline handoff packet</p>
      <h1>Normies handoff site</h1>
      <p class="lede">A local, static handoff room for owners and agent builders. It packages context without granting wallet authority.</p>
    </header>
    <section class="summary">
      <strong>${agents.length}</strong> agent${agents.length === 1 ? "" : "s"} packaged from <code>${escapeHtml(manifest.censusFile)}</code>.
      <span>Receipt hash: <code>${escapeHtml(manifest.manifestHash.slice(0, 16))}</code></span>
    </section>
    <section class="grid">${cards}</section>
    <section class="files">
      <h2>Packet files</h2>
      <ul>
        <li><a href="handoff-site.json">handoff-site.json</a></li>
        <li><a href="risk-ledger.csv">risk-ledger.csv</a></li>
        <li><a href="safe-commands.sh">safe-commands.sh</a></li>
        <li><a href="prompts/">prompt cards</a></li>
        <li><a href="context/">context JSON</a></li>
      </ul>
    </section>`);
}

function renderAgent(agent) {
  const traits = agent.traits.length ? agent.traits.map(t => `<li><strong>${escapeHtml(t.trait)}</strong>: ${escapeHtml(t.value)}</li>`).join("\n") : "<li>No local trait cache yet.</li>";
  const risks = agent.risks.map(r => `<tr><td>${escapeHtml(r.risk)}</td><td>${escapeHtml(r.boundary)}</td><td>${escapeHtml(r.ownerAction)}</td><td>${escapeHtml(r.severity)}</td></tr>`).join("\n");
  const commands = agent.safeCommands.map(c => `<li><code>${escapeHtml(c)}</code></li>`).join("\n");
  const actions = agent.nextActions.map(a => `<li>${escapeHtml(a)}</li>`).join("\n");
  return htmlPage(`Normie ${agent.tokenId} handoff`, `
    <p><a href="../index.html">Back to handoff site</a></p>
    <header>
      <p class="eyebrow">Normie ${escapeHtml(agent.tokenId)} handoff</p>
      <h1>${escapeHtml(agent.name)}</h1>
      <p class="lede">${escapeHtml(publicSummary(agent))}</p>
    </header>
    <section class="facts">
      <h2>Known local facts</h2>
      <dl>
        <dt>Type</dt><dd>${escapeHtml(agent.type)}</dd>
        <dt>Agent ID</dt><dd>${escapeHtml(agent.agentId || "missing")}</dd>
        <dt>Registered</dt><dd>${escapeHtml(agent.registeredAt)}</dd>
        <dt>Operator</dt><dd>${escapeHtml(agent.operator)}</dd>
        <dt>TBA</dt><dd>${escapeHtml(agent.tba)}</dd>
        <dt>Persona card</dt><dd>${agent.hasCachedAgentCard ? "cached" : "missing"}</dd>
      </dl>
    </section>
    <section><h2>Traits</h2><ul>${traits}</ul></section>
    <section><h2>Next safe actions</h2><ol>${actions}</ol></section>
    <section><h2>Safe commands</h2><ul>${commands}</ul></section>
    <section><h2>Receiving-agent prompt</h2><pre>${escapeHtml(agent.promptCard)}</pre></section>
    <section><h2>Risk ledger</h2><table><thead><tr><th>Risk</th><th>Boundary</th><th>Owner action</th><th>Severity</th></tr></thead><tbody>${risks}</tbody></table></section>`);
}

function htmlPage(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root{color-scheme:dark;--bg:#111;--panel:#1b1b1b;--ink:#e7e1d7;--muted:#aaa093;--line:#34302a;--accent:#d8c7a1}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;padding:32px;max-width:1120px;margin-inline:auto}
a{color:var(--accent)}h1{font-size:clamp(2rem,6vw,4.5rem);line-height:.95;margin:.1rem 0 1rem}h2{margin-top:0}.lede{font-size:1.2rem;color:var(--muted);max-width:760px}.eyebrow{text-transform:uppercase;letter-spacing:.14em;color:var(--muted);font-size:.78rem}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:18px}.card,.summary,section{border:1px solid var(--line);background:var(--panel);border-radius:18px;padding:20px;margin:18px 0}.summary{display:flex;gap:18px;flex-wrap:wrap;align-items:center}dl{display:grid;grid-template-columns:120px 1fr;gap:8px 14px}dt{color:var(--muted)}dd{margin:0;word-break:break-word}code,pre{background:#0b0b0b;color:#eee1c2;border:1px solid var(--line);border-radius:10px}code{padding:2px 6px}pre{white-space:pre-wrap;padding:16px;overflow:auto}table{width:100%;border-collapse:collapse}td,th{border-top:1px solid var(--line);padding:10px;text-align:left;vertical-align:top}th{color:var(--muted)}
</style>
</head>
<body>${body}</body>
</html>\n`;
}

function buildSite(agents, outDir, censusFile) {
  ensureDir(outDir);
  ensureDir(path.join(outDir, "agents"));
  ensureDir(path.join(outDir, "context"));
  ensureDir(path.join(outDir, "prompts"));

  for (const agent of agents) {
    writeJson(path.join(outDir, "context", `${agent.tokenId}.json`), agent);
    fs.writeFileSync(path.join(outDir, "prompts", `${agent.tokenId}.md`), `# Normie ${agent.tokenId} receiving-agent prompt\n\n${agent.promptCard}\n`);
    fs.writeFileSync(path.join(outDir, "agents", `${agent.tokenId}.html`), renderAgent(agent));
  }

  const riskRows = ["tokenId,risk,boundary,ownerAction,severity"];
  for (const a of agents) for (const r of a.risks) riskRows.push([a.tokenId, r.risk, r.boundary, r.ownerAction, r.severity].map(csvCell).join(","));
  fs.writeFileSync(path.join(outDir, "risk-ledger.csv"), `${riskRows.join("\n")}\n`);

  const commandLines = ["#!/usr/bin/env bash", "set -euo pipefail", "# Safe read-only commands generated by handoff-site.mjs", ...agents.flatMap(a => a.safeCommands.map(c => `echo ${JSON.stringify(`> ${c}`)}; ${c}`))];
  fs.writeFileSync(path.join(outDir, "safe-commands.sh"), `${commandLines.join("\n")}\n`, { mode: 0o755 });

  const manifest = {
    generatedAt: new Date().toISOString(),
    tool: "handoff-site.mjs",
    censusFile,
    count: agents.length,
    tokenIds: agents.map(a => a.tokenId),
    files: {
      index: "index.html",
      manifest: "handoff-site.json",
      riskLedger: "risk-ledger.csv",
      safeCommands: "safe-commands.sh",
      contextDir: "context/",
      promptDir: "prompts/",
      agentPagesDir: "agents/",
    },
  };
  manifest.manifestHash = hashObject({ ...manifest, manifestHash: undefined });
  writeJson(path.join(outDir, "handoff-site.json"), { ...manifest, agents });
  fs.writeFileSync(path.join(outDir, "index.html"), renderIndex(agents, manifest));
  return manifest;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }
  const { file: censusFile, data: census } = latestJson(CENSUS_DIR, "census");
  const cards = loadCards();
  const rows = selectRows(censusRows(census), opts);
  if (!rows.length) throw new Error("Selector matched no agents");
  const agents = rows.map(row => normalizeAgent(row, cards));
  const outDir = path.join(opts.out, `${selectorSlug(opts)}-${timestampSlug()}`);
  const manifest = buildSite(agents, outDir, censusFile);
  const summary = { outDir, count: manifest.count, tokenIds: manifest.tokenIds, index: path.join(outDir, "index.html"), manifestHash: manifest.manifestHash };
  if (opts.json) console.log(JSON.stringify(summary, null, 2));
  else {
    console.log(`Handoff site generated: ${summary.index}`);
    console.log(`Agents: ${summary.count} (${summary.tokenIds.join(", ")})`);
    console.log(`Receipt: ${summary.manifestHash}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
