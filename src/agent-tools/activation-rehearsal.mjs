#!/usr/bin/env node
/**
 * activation-rehearsal.mjs - Build an offline activation rehearsal room.
 *
 * A no-network, no-signing planner that turns local census, cached cards, TBA
 * census state, and watchlist history into a runnable rehearsal packet. It gives
 * a Normie owner or agent builder a single first-use verb: rehearse the complete
 * safe activation sequence before touching wallets, bridges, bonds, or posts.
 *
 * Usage:
 *   node src/agent-tools/activation-rehearsal.mjs --token 7593
 *   node src/agent-tools/activation-rehearsal.mjs --operator 0x... --limit 5
 *   node src/agent-tools/activation-rehearsal.mjs --recent 3 --json
 *   node src/agent-tools/activation-rehearsal.mjs --watchlist --out data/activation-rehearsals/run
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { computeTBA } from "./tba-resolver.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const CENSUS_DIR = path.join(ROOT, "data", "census");
const CARDS_DIR = path.join(ROOT, "data", "agent-cards");
const TBA_CENSUS_DIR = path.join(ROOT, "data", "tba-census");
const WATCHLIST_FILE = path.join(ROOT, "data", "watchlist", "watchlist.json");
const WATCHLIST_SNAPSHOT_DIR = path.join(ROOT, "data", "watchlist", "snapshots");
const DEFAULT_OUT = path.join(ROOT, "data", "activation-rehearsals");
const NORMIES_CONTRACT = "0x9Eb6E2025B64f340691e424b7fe7022fFDE12438";
const ACCOUNT_V3_IMPL = "0x55266d75D1a14E4572138116aF39863Ed6596E7F";

function usage() {
  console.log(`Usage:
  node src/agent-tools/activation-rehearsal.mjs --token <tokenId> [--out <dir>] [--json]
  node src/agent-tools/activation-rehearsal.mjs --operator <0xWallet> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/activation-rehearsal.mjs --recent <N> [--out <dir>] [--json]
  node src/agent-tools/activation-rehearsal.mjs --watchlist [--out <dir>] [--json]

Builds an offline activation rehearsal room with Markdown, HTML, JSON, checklist,
and dry-run command files. No RPC. No API calls. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, operator: null, recent: null, watchlist: false, limit: 10, out: DEFAULT_OUT, json: false, help: false };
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

function loadLatestJson(dir, label, required = true) {
  if (!fs.existsSync(dir)) {
    if (required) throw new Error(`Missing ${label} directory: ${dir}`);
    return { file: null, data: null };
  }
  const files = fs.readdirSync(dir).filter(f => f.endsWith(".json")).sort();
  if (!files.length) {
    if (required) throw new Error(`No ${label} snapshots found in ${dir}`);
    return { file: null, data: null };
  }
  const file = files.at(-1);
  return { file, data: readJson(path.join(dir, file), {}) };
}

function loadCards() {
  const cards = new Map();
  if (!fs.existsSync(CARDS_DIR)) return cards;
  for (const file of fs.readdirSync(CARDS_DIR).filter(f => f.endsWith(".json"))) {
    const card = readJson(path.join(CARDS_DIR, file), null);
    if (card) cards.set(file.replace(/\.json$/, ""), card);
  }
  return cards;
}

function loadTbaMap() {
  const { file, data } = loadLatestJson(TBA_CENSUS_DIR, "TBA census", false);
  return { file, byToken: new Map((data?.agents || []).map(a => [String(a.tokenId), a])) };
}

function loadWatchlistTokens() {
  const raw = readJson(WATCHLIST_FILE, []);
  if (Array.isArray(raw)) return raw.map(String);
  if (Array.isArray(raw.tokens)) return raw.tokens.map(String);
  if (Array.isArray(raw.tokenIds)) return raw.tokenIds.map(String);
  return [];
}

function loadWatchHistory() {
  if (!fs.existsSync(WATCHLIST_SNAPSHOT_DIR)) return new Map();
  const files = fs.readdirSync(WATCHLIST_SNAPSHOT_DIR).filter(f => f.endsWith(".json")).sort().slice(-20);
  const byToken = new Map();
  for (const file of files) {
    const snap = readJson(path.join(WATCHLIST_SNAPSHOT_DIR, file), null);
    const rows = Array.isArray(snap) ? snap : snap?.tokens || snap?.normies || snap?.results || [];
    for (const row of rows) {
      const tokenId = String(row.tokenId ?? row.token ?? row.id ?? "");
      if (!tokenId) continue;
      if (!byToken.has(tokenId)) byToken.set(tokenId, []);
      byToken.get(tokenId).push({ file, owner: row.owner || row.operator || null, tba: row.tba || null, status: row.status || null });
    }
  }
  return byToken;
}

function selectAgents(allAgents, opts) {
  const sorted = [...allAgents].sort((a, b) => Number(b.agentId || 0) - Number(a.agentId || 0));
  if (opts.token !== null) return sorted.filter(a => String(a.tokenId) === opts.token);
  if (opts.operator) return sorted.filter(a => (a.registeredBy || "").toLowerCase() === opts.operator).slice(0, opts.limit);
  if (opts.watchlist) {
    const wanted = new Set(loadWatchlistTokens());
    return sorted.filter(a => wanted.has(String(a.tokenId)));
  }
  return sorted.slice(0, opts.recent);
}

function tbaFor(tokenId) {
  return computeTBA(ACCOUNT_V3_IMPL, 1, NORMIES_CONTRACT, BigInt(tokenId), 0n);
}

function normalizeAgent(agent, cards, tbaMap, watchHistory) {
  const tokenId = String(agent.tokenId);
  const card = cards.get(tokenId) || null;
  const tbaSnapshot = tbaMap.byToken.get(tokenId) || null;
  const watchRows = watchHistory.get(tokenId) || [];
  const checks = {
    identityCached: Boolean(card),
    awakened: Boolean(agent.agentId || card?.agentId),
    tbaL1Deployed: Boolean(tbaSnapshot?.deployedL1),
    tbaBaseDeployed: Boolean(tbaSnapshot?.deployedBase),
    funded: Number(tbaSnapshot?.l1Eth || 0) > 0 || Number(tbaSnapshot?.baseEth || 0) > 0,
    toolPassBonded: Number(tbaSnapshot?.toolPassCount || 0) > 0,
    watched: watchRows.length > 0,
  };
  const tba = tbaSnapshot?.tba || tbaFor(tokenId);
  const rehearsedSteps = buildRehearsalSteps(tokenId, checks);
  const stopGates = buildStopGates(tokenId, checks);
  const ownerQuestions = buildOwnerQuestions(tokenId, checks, agent, card);
  return {
    tokenId,
    agentId: String(agent.agentId || card?.agentId || ""),
    name: agent.name || card?.name || `Normie #${tokenId}`,
    type: agent.type || card?.type || "unknown",
    operator: (agent.registeredBy || card?.registeredBy || "").toLowerCase(),
    registeredAt: agent.registeredAt || card?.registeredAt || null,
    tba,
    tagline: card?.tagline || "",
    firstUseVerdict: firstUseVerdict(checks),
    rehearsalScore: Object.values(checks).filter(Boolean).length,
    checks,
    rehearsedSteps,
    stopGates,
    ownerQuestions,
    localArtifacts: expectedArtifacts(tokenId),
    watchHistory: watchRows.slice(-5),
  };
}

function firstUseVerdict(checks) {
  if (!checks.identityCached) return "start by caching the official agent card";
  if (!checks.tbaL1Deployed || !checks.tbaBaseDeployed) return "rehearse account deployment before any funding or bonding";
  if (!checks.funded) return "estimate funding gaps and owner confirmations before activation";
  if (!checks.toolPassBonded) return "verify Tool Pass entitlement path before premium endpoint claims";
  if (!checks.watched) return "put the Normie on a watchlist before delegating operations";
  return "ready for bounded agent handoff rehearsal";
}

function buildRehearsalSteps(tokenId, checks) {
  const steps = [];
  steps.push(step("1", "Resolve identity", `node src/agent-tools/normie-dossier.mjs ${tokenId}`, "Confirms owner, TBA, readiness, persona, and local context."));
  if (!checks.identityCached) steps.push(step("2", "Cache official card", `python3 src/agent-tools/profile.py ${tokenId}`, "Fetches the Normie persona before any outreach or handoff."));
  steps.push(step("3", "Open activation lab", `node src/agent-tools/activation-lab.mjs --token ${tokenId}`, "Compares safe-first, account-first, and full dry-run routes."));
  steps.push(step("4", "Generate decision board", `node src/agent-tools/decision-board.mjs --token ${tokenId}`, "Ranks next safe verb with local data only."));
  if (!checks.tbaL1Deployed) steps.push(step("5", "Encode L1 TBA deployment", `node src/agent-tools/tba-deployer.mjs ${tokenId} --chain mainnet`, "Dry-run createAccount payload only. Owner submits separately if approved."));
  if (!checks.tbaBaseDeployed) steps.push(step("6", "Encode Base TBA deployment", `node src/agent-tools/tba-deployer.mjs ${tokenId} --chain base`, "Dry-run createAccount payload only. No local signing."));
  if (!checks.funded) steps.push(step("7", "Estimate activation funding", `node src/agent-tools/activation-planner.mjs ${tokenId}`, "Shows cost plan without swaps, sends, claims, or signer use."));
  if (!checks.toolPassBonded) steps.push(step("8", "Check Tool Pass bond", `node src/agent-tools/toolpass-bond.mjs ${tokenId}`, "Verifies entitlement path and prepares dry-run transfer data only."));
  steps.push(step("9", "Seed watchlist", `node src/agent-tools/watchlist.mjs add ${tokenId}`, "Starts future diffing before delegation."));
  steps.push(step("10", "Prepare agent handoff", `node src/agent-tools/agent-brief.mjs ${tokenId}`, "Builds prompts and safe boundaries for another agent."));
  return steps;
}

function step(id, title, command, purpose) {
  return { id, title, command, purpose, mode: "dry-run/local", liveAllowed: false };
}

function buildStopGates(tokenId, checks) {
  const gates = [
    { gate: "no-local-signing", status: "hard-stop", detail: "Do not use private keys, wallet.env, --send, --live, or NORMIES_*_ALLOW_LIVE." },
    { gate: "operator-approval", status: "required", detail: "Any broadcast, Tool Pass transfer, funding movement, or Net Protocol post requires explicit human approval." },
  ];
  if (!checks.identityCached) gates.push({ gate: "missing-card", status: "block-public-copy", detail: `Run profile.py ${tokenId} before writing persona-grounded outreach.` });
  if (!checks.tbaL1Deployed || !checks.tbaBaseDeployed) gates.push({ gate: "account-not-deployed", status: "block-funding", detail: "Do not fund an undeployed or unverified account path." });
  if (!checks.toolPassBonded) gates.push({ gate: "no-tool-pass", status: "deny-premium", detail: "Premium endpoint claims must deny until Tool Pass bond is verified." });
  return gates;
}

function buildOwnerQuestions(tokenId, checks, agent, card) {
  const qs = [
    `Do you control the current operator wallet ${short(agent.registeredBy || card?.registeredBy || "unknown")}?`,
    `Should Normie #${tokenId} be watched only, activation-planned, or prepared for agent handoff?`,
  ];
  if (!checks.tbaL1Deployed || !checks.tbaBaseDeployed) qs.push("Do you want to deploy token-bound accounts on both chains, or only rehearse calldata now?");
  if (!checks.funded) qs.push("What maximum funding budget should the activation planner assume before any owner action?");
  if (!checks.toolPassBonded) qs.push("Which Tool Pass, if any, is approved for irreversible bonding to this Normie TBA?");
  return qs;
}

function expectedArtifacts(tokenId) {
  return [
    `data/activation-labs/normie-${tokenId}/activation-lab.md`,
    `data/decision-boards/normie-${tokenId}/decision-board.md`,
    `data/agent-briefs/normie-${tokenId}/agent-brief.md`,
    `data/watchlist/watchlist.json`,
  ];
}

function short(v) {
  if (!v) return "unknown";
  return v.length > 12 ? `${v.slice(0, 6)}...${v.slice(-4)}` : v;
}

function slugFor(opts, agents) {
  if (opts.token !== null) return `normie-${opts.token}`;
  if (opts.operator) return `operator-${opts.operator.slice(0, 10)}`;
  if (opts.watchlist) return "watchlist";
  return `recent-${agents.length}`;
}

function buildSummary(scope, agents, censusFile, tbaFile) {
  const scoreAvg = agents.length ? agents.reduce((sum, a) => sum + a.rehearsalScore, 0) / agents.length : 0;
  const blockedCounts = agents.reduce((acc, a) => {
    for (const gate of a.stopGates) acc[gate.gate] = (acc[gate.gate] || 0) + 1;
    return acc;
  }, {});
  return {
    generatedAt: new Date().toISOString(),
    scope,
    count: agents.length,
    censusFile,
    tbaCensusFile: tbaFile,
    averageRehearsalScore: Number(scoreAvg.toFixed(2)),
    blockedCounts,
    topNextVerbs: agents.slice(0, 5).map(a => ({ tokenId: a.tokenId, name: a.name, verb: a.firstUseVerdict, firstCommand: a.rehearsedSteps[0]?.command })),
  };
}

function writePacket(outRoot, slug, summary, agents) {
  const outDir = path.join(outRoot, slug);
  fs.mkdirSync(outDir, { recursive: true });
  const packet = { summary, agents };
  fs.writeFileSync(path.join(outDir, "activation-rehearsal.json"), `${JSON.stringify(packet, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, "activation-rehearsal.md"), renderMarkdown(summary, agents));
  fs.writeFileSync(path.join(outDir, "index.html"), renderHtml(summary, agents));
  fs.writeFileSync(path.join(outDir, "operator-checklist.txt"), renderChecklist(agents));
  fs.writeFileSync(path.join(outDir, "dry-run-commands.sh"), renderCommands(agents), { mode: 0o644 });
  return outDir;
}

function renderMarkdown(summary, agents) {
  const lines = [];
  lines.push(`# Normies activation rehearsal: ${summary.scope}`);
  lines.push("");
  lines.push(`Generated: ${summary.generatedAt}`);
  lines.push(`Census: ${summary.censusFile}`);
  lines.push(`TBA census: ${summary.tbaCensusFile || "none"}`);
  lines.push(`Normies rehearsed: ${summary.count}`);
  lines.push(`Average rehearsal score: ${summary.averageRehearsalScore}/7`);
  lines.push("");
  lines.push("## What this gives you");
  lines.push("");
  lines.push("A dry-run room for deciding what to do before any on-chain action. Every command below is local, read-only, or encode-only. Broadcasts, token movement, Tool Pass transfers, and posts are intentionally excluded.");
  lines.push("");
  for (const agent of agents) {
    lines.push(`## ${agent.name} (#${agent.tokenId})`);
    lines.push("");
    lines.push(`- Agent ID: ${agent.agentId || "unknown"}`);
    lines.push(`- Type: ${agent.type}`);
    lines.push(`- Operator: ${agent.operator || "unknown"}`);
    lines.push(`- TBA: ${agent.tba}`);
    lines.push(`- First-use verdict: ${agent.firstUseVerdict}`);
    if (agent.tagline) lines.push(`- Tagline: ${agent.tagline}`);
    lines.push("");
    lines.push("### Checks");
    for (const [k, v] of Object.entries(agent.checks)) lines.push(`- ${v ? "[x]" : "[ ]"} ${k}`);
    lines.push("");
    lines.push("### Rehearsed dry-run sequence");
    for (const s of agent.rehearsedSteps) lines.push(`- ${s.id}. ${s.title}: ${s.command} (${s.purpose})`);
    lines.push("");
    lines.push("### Stop gates");
    for (const g of agent.stopGates) lines.push(`- ${g.gate}: ${g.status}. ${g.detail}`);
    lines.push("");
    lines.push("### Owner questions");
    for (const q of agent.ownerQuestions) lines.push(`- ${q}`);
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

function renderChecklist(agents) {
  const lines = ["Normies activation rehearsal checklist", "", "Before any owner action:", "[ ] Confirm no local signer, private key, wallet.env, --send, or --live path is used.", "[ ] Confirm the current owner/operator wallet with the human owner.", "[ ] Run the dry-run command packet and inspect outputs.", "[ ] Escalate any broadcast, transfer, funding, Tool Pass bond, or post for explicit approval.", ""];
  for (const agent of agents) {
    lines.push(`#${agent.tokenId} ${agent.name}`);
    for (const s of agent.rehearsedSteps) lines.push(`[ ] ${s.title}: ${s.command}`);
    for (const g of agent.stopGates) lines.push(`[ ] Gate ${g.gate}: ${g.detail}`);
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

function renderCommands(agents) {
  const seen = new Set();
  const lines = ["#!/usr/bin/env bash", "set -euo pipefail", "", "# Dry-run/local command packet generated by activation-rehearsal.mjs", "# Review every output before any owner action. No live flags are included.", ""];
  for (const agent of agents) {
    lines.push(`echo '## Normie #${agent.tokenId} ${agent.name.replace(/'/g, "")}';`);
    for (const s of agent.rehearsedSteps) {
      if (seen.has(s.command)) continue;
      seen.add(s.command);
      lines.push(s.command);
    }
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

function escapeHtml(s) {
  return String(s ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function renderHtml(summary, agents) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Normies activation rehearsal</title>
<style>
:root { color-scheme: dark; --bg:#0f1115; --panel:#171a21; --ink:#e6e1d8; --muted:#9b9488; --line:#2a2f3a; --ok:#8fbf9f; --warn:#d4b16a; }
body { margin:0; font:15px/1.5 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif; background:var(--bg); color:var(--ink); }
main { max-width:1120px; margin:0 auto; padding:32px 18px 64px; }
h1 { font-size:30px; margin:0 0 6px; letter-spacing:-.03em; }
.summary, .card { background:var(--panel); border:1px solid var(--line); border-radius:16px; padding:18px; margin:16px 0; }
.meta, .muted { color:var(--muted); }
.grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(260px,1fr)); gap:14px; }
code { background:#0b0d11; padding:2px 5px; border-radius:6px; }
li { margin:5px 0; }
.ok { color:var(--ok); } .warn { color:var(--warn); }
</style>
</head>
<body><main>
<h1>Normies activation rehearsal</h1>
<p class="meta">${escapeHtml(summary.scope)} · ${escapeHtml(summary.generatedAt)} · ${summary.count} Normies · avg ${summary.averageRehearsalScore}/7</p>
<section class="summary"><strong>Safe boundary:</strong> local, read-only, or encode-only rehearsal. No signing, broadcasts, transfers, swaps, claims, Tool Pass bonding, or public posting.</section>
<section class="grid">
${agents.map(agent => `<article class="card">
<h2>${escapeHtml(agent.name)} #${escapeHtml(agent.tokenId)}</h2>
<p class="muted">${escapeHtml(agent.type)} · operator ${escapeHtml(short(agent.operator))}</p>
<p><strong>Next verb:</strong> ${escapeHtml(agent.firstUseVerdict)}</p>
<p><strong>TBA:</strong> <code>${escapeHtml(agent.tba)}</code></p>
<h3>Checks</h3><ul>${Object.entries(agent.checks).map(([k,v]) => `<li class="${v ? "ok" : "warn"}">${v ? "pass" : "gap"}: ${escapeHtml(k)}</li>`).join("")}</ul>
<h3>First commands</h3><ol>${agent.rehearsedSteps.slice(0, 5).map(s => `<li><code>${escapeHtml(s.command)}</code><br><span class="muted">${escapeHtml(s.purpose)}</span></li>`).join("")}</ol>
<h3>Stop gates</h3><ul>${agent.stopGates.map(g => `<li><strong>${escapeHtml(g.gate)}</strong>: ${escapeHtml(g.detail)}</li>`).join("")}</ul>
</article>`).join("\n")}
</section>
</main></body></html>\n`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }
  const { file: censusFile, data: census } = loadLatestJson(CENSUS_DIR, "census", true);
  const allAgents = census?.agents || [];
  const selected = selectAgents(allAgents, opts);
  if (!selected.length) throw new Error("No agents matched the requested selector");
  const cards = loadCards();
  const tbaMap = loadTbaMap();
  const watchHistory = loadWatchHistory();
  const agents = selected.map(a => normalizeAgent(a, cards, tbaMap, watchHistory));
  const scope = opts.token !== null ? `token ${opts.token}` : opts.operator ? `operator ${opts.operator}` : opts.watchlist ? "watchlist" : `recent ${opts.recent}`;
  const summary = buildSummary(scope, agents, censusFile, tbaMap.file);
  const slug = slugFor(opts, agents);
  const outDir = writePacket(opts.out, slug, summary, agents);
  const result = { outDir: path.relative(ROOT, outDir), files: ["activation-rehearsal.md", "activation-rehearsal.json", "index.html", "operator-checklist.txt", "dry-run-commands.sh"], summary };
  if (opts.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(`Activation rehearsal written: ${result.outDir}`);
    console.log(`Normies: ${summary.count}`);
    console.log(`Average rehearsal score: ${summary.averageRehearsalScore}/7`);
    console.log(`Open: ${path.join(result.outDir, "index.html")}`);
  }
}

main().catch(err => {
  console.error(`ERROR: ${err.message}`);
  process.exit(1);
});
