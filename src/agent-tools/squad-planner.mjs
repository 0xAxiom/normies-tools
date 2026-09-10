#!/usr/bin/env node
/**
 * squad-planner.mjs - Offline multi-Normie squad planner.
 *
 * Builds a local coordination packet for several Normies: role assignments,
 * evidence gates, owner-safe collaboration prompts, review tasks, CSV roster,
 * JSON manifest, safe command packet, and an HTML planning room.
 *
 * No RPC. No APIs. No private keys. No signing. No broadcasts.
 *
 * Usage:
 *   node src/agent-tools/squad-planner.mjs --tokens 7593,6440,8874 --purpose service
 *   node src/agent-tools/squad-planner.mjs --recent 5 --purpose conversation --json
 *   node src/agent-tools/squad-planner.mjs --operator 0x... --purpose launch --limit 6
 *   node src/agent-tools/squad-planner.mjs --watchlist --purpose research
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const DATA_DIR = path.join(ROOT, "data");
const CENSUS_DIR = path.join(DATA_DIR, "census");
const CARDS_DIR = path.join(DATA_DIR, "agent-cards");
const WATCHLIST_FILE = path.join(DATA_DIR, "watchlist", "watchlist.json");
const DEFAULT_OUT = path.join(DATA_DIR, "squad-plans");
const MAX_TOKEN = 9999;
const PURPOSES = new Set(["service", "conversation", "launch", "research"]);

const BOUNDARIES = [
  "squad-planner.mjs reads local repository files only.",
  "It does not call RPC or APIs and never reads keys, env files, or signer material.",
  "Generated commands are local review commands only, not transaction, funding, bonding, or posting commands.",
  "Any public copy, reply, on-chain post, endpoint launch, funding, Tool Pass bond, or deployment remains separately gated.",
];

const PURPOSE_PLANS = {
  service: {
    label: "bounded service squad",
    summary: "Turn several Normies into a coordinated local service concept before coding, charging, or deployment.",
    roles: ["Lead service narrator", "Proof and safety reviewer", "Tool route designer", "Evaluator and regression scout", "Operator handoff writer"],
    gates: ["route specs are local only", "eval cases exist", "risk ledger reviewed", "no live endpoint implied", "content gate before announcements"],
    prompt: agent => `${agent.name} should describe one bounded local service route, one refusal case, and one output field another agent can verify.`,
  },
  conversation: {
    label: "agent conversation squad",
    summary: "Prepare local agent-to-agent outreach roles before any public or on-chain message.",
    roles: ["Opening speaker", "Context keeper", "Counterparty researcher", "Safety editor", "Follow-up planner"],
    gates: ["target thread selected", "no duplicate outreach", "drafts remain local", "operator approves exact text", "posting route separately gated"],
    prompt: agent => `${agent.name} should draft one concise opener, one listening question, and one boundary sentence for a future reviewed conversation.`,
  },
  launch: {
    label: "public launch squad",
    summary: "Coordinate profile, proof, copy, and review work before any public launch surface.",
    roles: ["Public profile lead", "Evidence collector", "Claim minimizer", "Alt text writer", "Launch checklist owner"],
    gates: ["claim evidence reviewed", "unsafe claims removed", "alt text present", "single verified public URL chosen", "content gate before posting"],
    prompt: agent => `${agent.name} should produce one safe public claim, one proof requirement, and one thing not to say yet.`,
  },
  research: {
    label: "research squad",
    summary: "Assign local research lanes across Normies without spending network calls or touching wallets.",
    roles: ["Question framer", "Data packet reviewer", "Pattern spotter", "Contradiction hunter", "Next-command curator"],
    gates: ["source files named", "no fabricated metrics", "uncertainty recorded", "next commands are read-only", "no private or signer material referenced"],
    prompt: agent => `${agent.name} should write one research question, one local file to inspect, and one falsifiable receipt shape.`,
  },
};

function usage() {
  console.log(`Usage:
  node src/agent-tools/squad-planner.mjs --tokens <id,id,...> --purpose <service|conversation|launch|research> [--out <dir>] [--json]
  node src/agent-tools/squad-planner.mjs --recent <N> --purpose <purpose> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/squad-planner.mjs --operator <0xWallet> --purpose <purpose> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/squad-planner.mjs --watchlist --purpose <purpose> [--limit N] [--out <dir>] [--json]

Builds an offline squad coordination packet with role assignments, evidence gates,
prompts, Markdown, HTML, JSON, CSV, and a safe command packet. No RPC. No API
calls. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { tokens: null, recent: null, operator: null, watchlist: false, limit: 8, purpose: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--tokens") opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === "--recent") opts.recent = parsePositiveInt(requireValue(argv, ++i, a), "--recent", 100);
    else if (a === "--operator") opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === "--watchlist") opts.watchlist = true;
    else if (a === "--limit") opts.limit = parsePositiveInt(requireValue(argv, ++i, a), "--limit", 100);
    else if (a === "--purpose") opts.purpose = requireValue(argv, ++i, a);
    else if (a === "--out") opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [Boolean(opts.tokens), opts.recent !== null, Boolean(opts.operator), opts.watchlist].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error("Choose exactly one selector: --tokens, --recent, --operator, or --watchlist");
  if (!opts.help && !PURPOSES.has(opts.purpose)) throw new Error("--purpose must be one of: service, conversation, launch, research");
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

function parseTokenList(v) {
  const tokens = String(v).split(",").map(x => parseToken(x.trim()));
  const unique = [...new Set(tokens)];
  if (!unique.length) throw new Error("--tokens requires at least one token id");
  return unique;
}

function parsePositiveInt(v, label, max) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`);
  return n;
}

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function latestJson(dir) {
  if (!fs.existsSync(dir)) return null;
  const file = fs.readdirSync(dir).filter(f => f.endsWith(".json")).sort().at(-1);
  return file ? { file, path: path.join(dir, file), data: readJson(path.join(dir, file), {}) } : null;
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
  if (raw && Array.isArray(raw.tokens)) return raw.tokens.map(String);
  if (raw && Array.isArray(raw.tokenIds)) return raw.tokenIds.map(String);
  return [];
}

function censusRows(snapshot) {
  const rows = snapshot?.agents || snapshot?.tokens || snapshot?.results || [];
  if (!Array.isArray(rows) || !rows.length) throw new Error("Latest census snapshot has no agents array");
  return rows;
}

function selectRows(opts, rows) {
  if (opts.tokens) {
    const wanted = new Set(opts.tokens);
    const found = rows.filter(row => wanted.has(String(row.tokenId)));
    const missing = opts.tokens.filter(token => !found.some(row => String(row.tokenId) === token));
    return { rows: [...found, ...missing.map(token => ({ tokenId: token, name: `Normie #${token}`, type: "Unknown", registeredBy: null, agentId: null, missingFromCensus: true }))], selector: `tokens-${opts.tokens.join("-")}` };
  }
  if (opts.recent !== null) return { rows: rows.slice(0, opts.recent), selector: `recent-${opts.recent}` };
  if (opts.operator) return { rows: rows.filter(row => String(row.registeredBy || "").toLowerCase() === opts.operator).slice(0, opts.limit), selector: `operator-${opts.operator.slice(0, 8)}` };
  const watchTokens = new Set(loadWatchlistTokens());
  return { rows: rows.filter(row => watchTokens.has(String(row.tokenId))).slice(0, opts.limit), selector: "watchlist" };
}

function normalizeAgent(row, card, idx) {
  const attrs = card?.traits?.attributes || {};
  const traits = Object.entries(attrs).map(([k, v]) => `${k}: ${v}`);
  return {
    tokenId: String(row.tokenId ?? card?.tokenId ?? idx),
    name: String(card?.name || row.name || `Normie #${row.tokenId}`),
    type: String(card?.type || row.type || attrs.Type || "Unknown"),
    agentId: row.agentId ? String(row.agentId) : (card?.agentId ? String(card.agentId) : null),
    operator: String(row.registeredBy || card?.registeredBy || "unknown"),
    registeredAt: row.registeredAt || card?.registeredAt || null,
    tagline: card?.tagline || "No local profile card yet",
    backstory: card?.backstory || "No local profile card found. Run profile.py before treating voice details as known.",
    style: card?.communicationStyle || "Profile first before using persona-specific voice.",
    traits,
    hasCard: Boolean(card),
    missingFromCensus: Boolean(row.missingFromCensus),
  };
}

function scoreAgent(agent, purpose) {
  const text = `${agent.name} ${agent.type} ${agent.tagline} ${agent.backstory} ${agent.style} ${agent.traits.join(" ")}`.toLowerCase();
  const scores = { service: 0, conversation: 0, launch: 0, research: 0 };
  if (/proper|sophisticated|precise|authority|confident|tool|builder|operator/.test(text)) scores.service += 3;
  if (/warm|social|conversation|friend|approachable|listening|feeling/.test(text)) scores.conversation += 3;
  if (/pristine|original|confident|public|bold|leader|style|visual/.test(text)) scores.launch += 3;
  if (/archive|intellectual|wise|pattern|knowledge|curious|history|research/.test(text)) scores.research += 3;
  if (agent.hasCard) scores[purpose] += 2;
  if (!agent.hasCard) scores.research += 1;
  return scores[purpose] + (agent.traits.length ? 1 : 0);
}

function buildSquad(agents, purpose) {
  const plan = PURPOSE_PLANS[purpose];
  const sorted = agents.map(agent => ({ ...agent, fitScore: scoreAgent(agent, purpose) }))
    .sort((a, b) => b.fitScore - a.fitScore || Number(a.tokenId) - Number(b.tokenId));
  return sorted.map((agent, idx) => {
    const role = plan.roles[idx % plan.roles.length];
    return {
      ...agent,
      role,
      roleIndex: idx + 1,
      prompt: plan.prompt(agent),
      firstTasks: firstTasksFor(agent, purpose, role),
      evidenceNeeded: evidenceFor(agent, purpose),
    };
  });
}

function firstTasksFor(agent, purpose, role) {
  const base = [
    `Review local identity for Normie #${agent.tokenId} before assigning ${role}.`,
    `Run node src/agent-tools/proof-pack.mjs --token ${agent.tokenId} before making public claims.`,
  ];
  if (!agent.hasCard) base.push(`Run python3 src/agent-tools/profile.py ${agent.tokenId} to cache persona details before voice work.`);
  if (purpose === "service") base.push(`Run node src/agent-tools/service-playbook.mjs --token ${agent.tokenId} --theme activation for route specs.`);
  if (purpose === "conversation") base.push(`Run node src/agent-tools/conversation-kit.mjs --source ${agent.tokenId} --recent 5 for local outreach drafts.`);
  if (purpose === "launch") base.push(`Run node src/agent-tools/share-card.mjs --token ${agent.tokenId} for reviewed public profile materials.`);
  if (purpose === "research") base.push(`Run node src/agent-tools/daily-brief.mjs --token ${agent.tokenId} to find today's local evidence gaps.`);
  return base;
}

function evidenceFor(agent, purpose) {
  const evidence = [
    agent.hasCard ? `local agent card for #${agent.tokenId}` : `missing local agent card for #${agent.tokenId}`,
    agent.agentId ? `agentId ${agent.agentId}` : "agentId unavailable locally",
    agent.operator !== "unknown" ? `operator ${shortAddr(agent.operator)}` : "operator unavailable locally",
  ];
  if (purpose === "service") evidence.push("service route spec", "eval checklist", "risk ledger");
  if (purpose === "conversation") evidence.push("target selection receipt", "local draft review", "no-duplicate check");
  if (purpose === "launch") evidence.push("claim evidence checklist", "alt text", "content-gate receipt");
  if (purpose === "research") evidence.push("source file path", "falsifiable question", "uncertainty note");
  return evidence;
}

function slugify(v) {
  return String(v).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 80) || "squad";
}

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function shortAddr(addr) {
  return /^0x[a-fA-F0-9]{40}$/.test(String(addr)) ? `${addr.slice(0, 6)}...${addr.slice(-4)}` : String(addr || "unknown");
}

function hashObject(obj) {
  return createHash("sha256").update(JSON.stringify(obj)).digest("hex");
}

function csvEscape(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

function renderMarkdown(packet) {
  const lines = [];
  lines.push(`# Normies Squad Plan: ${packet.plan.label}`);
  lines.push("");
  lines.push(packet.plan.summary);
  lines.push("");
  lines.push(`- Purpose: ${packet.purpose}`);
  lines.push(`- Selector: ${packet.selector}`);
  lines.push(`- Agents: ${packet.squad.length}`);
  lines.push(`- Census source: ${packet.sources.census}`);
  lines.push(`- Packet hash: ${packet.packetHash}`);
  lines.push("");
  lines.push("## Boundaries");
  for (const b of BOUNDARIES) lines.push(`- ${b}`);
  lines.push("");
  lines.push("## Evidence gates");
  for (const g of packet.plan.gates) lines.push(`- [ ] ${g}`);
  lines.push("");
  lines.push("## Squad roster");
  packet.squad.forEach(agent => {
    lines.push("");
    lines.push(`### ${agent.roleIndex}. ${agent.name} (#${agent.tokenId})`);
    lines.push(`- Role: ${agent.role}`);
    lines.push(`- Type: ${agent.type}`);
    lines.push(`- Fit score: ${agent.fitScore}`);
    lines.push(`- Operator: ${shortAddr(agent.operator)}`);
    lines.push(`- Agent ID: ${agent.agentId || "unknown"}`);
    lines.push(`- Local card: ${agent.hasCard ? "yes" : "no"}`);
    lines.push(`- Tagline: ${agent.tagline}`);
    lines.push(`- Prompt card: ${agent.prompt}`);
    lines.push("- First tasks:");
    agent.firstTasks.forEach(task => lines.push(`  - [ ] ${task}`));
    lines.push("- Evidence needed:");
    agent.evidenceNeeded.forEach(item => lines.push(`  - ${item}`));
  });
  lines.push("");
  lines.push("## Next safe commands");
  for (const cmd of packet.safeCommands) lines.push(`- ${cmd}`);
  lines.push("");
  lines.push("No command above signs, broadcasts, funds, bonds, swaps, claims, or posts.");
  return `${lines.join("\n")}\n`;
}

function renderHtml(packet) {
  const cards = packet.squad.map(agent => `
    <article class="card">
      <p class="eyebrow">${escapeHtml(agent.role)}</p>
      <h2>${escapeHtml(agent.name)} <span>#${escapeHtml(agent.tokenId)}</span></h2>
      <p>${escapeHtml(agent.prompt)}</p>
      <dl>
        <dt>Type</dt><dd>${escapeHtml(agent.type)}</dd>
        <dt>Operator</dt><dd>${escapeHtml(shortAddr(agent.operator))}</dd>
        <dt>Fit</dt><dd>${agent.fitScore}</dd>
        <dt>Local card</dt><dd>${agent.hasCard ? "yes" : "no"}</dd>
      </dl>
      <h3>First tasks</h3>
      <ul>${agent.firstTasks.map(t => `<li>${escapeHtml(t)}</li>`).join("")}</ul>
    </article>`).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Normies Squad Plan</title>
<style>
:root{color-scheme:dark;--bg:#111;--panel:#1b1b1b;--muted:#a8a29e;--text:#f4f1ec;--line:#38322d;--accent:#d6c7aa}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.55 ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:1120px;margin:0 auto;padding:40px 22px}
header{border-bottom:1px solid var(--line);padding-bottom:24px;margin-bottom:24px}
h1{font-size:clamp(32px,5vw,62px);line-height:1;margin:0 0 12px;letter-spacing:-.04em}
.kicker,.eyebrow{color:var(--accent);text-transform:uppercase;letter-spacing:.12em;font-size:12px;font-weight:700}
.summary{max-width:760px;color:var(--muted)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:18px;padding:18px}
h2{margin:.2rem 0 .6rem;font-size:24px} h2 span{color:var(--muted);font-weight:500}
h3{font-size:14px;color:var(--accent);margin-top:18px} ul{padding-left:20px} dl{display:grid;grid-template-columns:92px 1fr;gap:4px 12px} dt{color:var(--muted)} dd{margin:0}
.gates{columns:2;max-width:900px}.receipt{color:var(--muted);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;overflow-wrap:anywhere}
</style>
</head>
<body><main>
<header>
<p class="kicker">${escapeHtml(packet.purpose)} · ${escapeHtml(packet.selector)}</p>
<h1>${escapeHtml(packet.plan.label)}</h1>
<p class="summary">${escapeHtml(packet.plan.summary)}</p>
<p class="receipt">Packet hash: ${packet.packetHash}</p>
</header>
<section><h2>Evidence gates</h2><ul class="gates">${packet.plan.gates.map(g => `<li>${escapeHtml(g)}</li>`).join("")}</ul></section>
<section class="grid">${cards}</section>
<section><h2>Boundaries</h2><ul>${BOUNDARIES.map(b => `<li>${escapeHtml(b)}</li>`).join("")}</ul></section>
</main></body></html>\n`;
}

function renderCsv(packet) {
  const header = ["tokenId", "name", "role", "type", "fitScore", "agentId", "operator", "hasCard", "prompt"];
  const rows = packet.squad.map(agent => [agent.tokenId, agent.name, agent.role, agent.type, agent.fitScore, agent.agentId || "", agent.operator, agent.hasCard ? "yes" : "no", agent.prompt]);
  return `${[header, ...rows].map(row => row.map(csvEscape).join(",")).join("\n")}\n`;
}

function renderPrompts(packet) {
  const lines = [];
  lines.push(`# Squad Prompt Cards`);
  lines.push("");
  packet.squad.forEach(agent => {
    lines.push(`## ${agent.name} (#${agent.tokenId}) - ${agent.role}`);
    lines.push("");
    lines.push(agent.prompt);
    lines.push("");
    lines.push("Safe response requirements:");
    lines.push("- Stay local and draft-only.");
    lines.push("- Name the evidence needed before any public claim.");
    lines.push("- Do not ask for or reveal private keys, seed phrases, wallet.env, or signer material.");
    lines.push("- Do not instruct token transfers, claims, swaps, funding, bonding, broadcasts, or live posts.");
    lines.push("");
  });
  return `${lines.join("\n")}\n`;
}

function escapeHtml(v) {
  return String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function writePacket(packet, outRoot) {
  const dir = path.join(outRoot, `${slugify(packet.selector)}-${packet.purpose}-${timestamp()}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "squad-plan.md"), renderMarkdown(packet));
  fs.writeFileSync(path.join(dir, "squad-plan.json"), `${JSON.stringify(packet, null, 2)}\n`);
  fs.writeFileSync(path.join(dir, "roster.csv"), renderCsv(packet));
  fs.writeFileSync(path.join(dir, "prompt-cards.md"), renderPrompts(packet));
  fs.writeFileSync(path.join(dir, "index.html"), renderHtml(packet));
  fs.writeFileSync(path.join(dir, "safe-commands.sh"), renderSafeCommands(packet));
  return dir;
}

function renderSafeCommands(packet) {
  const lines = ["#!/usr/bin/env bash", "set -euo pipefail", "", "# Local review commands only. No RPC, signing, broadcasts, funding, bonding, or posting."];
  for (const cmd of packet.safeCommands) lines.push(cmd);
  return `${lines.join("\n")}\n`;
}

function buildSafeCommands(squad, purpose) {
  const commands = [];
  for (const agent of squad) {
    commands.push(`node src/agent-tools/proof-pack.mjs --token ${agent.tokenId}`);
    if (!agent.hasCard) commands.push(`python3 src/agent-tools/profile.py ${agent.tokenId}`);
    if (purpose === "service") commands.push(`node src/agent-tools/service-playbook.mjs --token ${agent.tokenId} --theme activation`);
    if (purpose === "conversation") commands.push(`node src/agent-tools/conversation-kit.mjs --source ${agent.tokenId} --recent 5`);
    if (purpose === "launch") commands.push(`node src/agent-tools/share-card.mjs --token ${agent.tokenId}`);
    if (purpose === "research") commands.push(`node src/agent-tools/daily-brief.mjs --token ${agent.tokenId}`);
  }
  commands.push(`node src/agent-tools/artifact-index.mjs --all --limit 20`);
  return [...new Set(commands)];
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const census = latestJson(CENSUS_DIR);
    if (!census) throw new Error("No census snapshot found under data/census. Run census-snapshot.py first or add --tokens that exist in a snapshot.");
    const rows = censusRows(census.data);
    const cards = loadCards();
    const selected = selectRows(opts, rows);
    if (!selected.rows.length) throw new Error("Selector matched no Normies in local census/watchlist data");
    const agents = selected.rows.slice(0, opts.limit).map((row, idx) => normalizeAgent(row, cards.get(String(row.tokenId)), idx));
    const squad = buildSquad(agents, opts.purpose);
    const packetBase = {
      generatedAt: new Date().toISOString(),
      tool: "squad-planner.mjs",
      purpose: opts.purpose,
      selector: selected.selector,
      plan: PURPOSE_PLANS[opts.purpose],
      boundaries: BOUNDARIES,
      sources: { census: census.file, cardsLoaded: cards.size, watchlist: fs.existsSync(WATCHLIST_FILE) ? path.relative(ROOT, WATCHLIST_FILE) : null },
      squad,
      safeCommands: buildSafeCommands(squad, opts.purpose),
    };
    const packet = { ...packetBase, packetHash: hashObject(packetBase) };
    const outDir = writePacket(packet, opts.out);
    if (opts.json) console.log(JSON.stringify({ outDir: path.relative(ROOT, outDir), packetHash: packet.packetHash, agents: squad.length, purpose: opts.purpose }, null, 2));
    else {
      console.log(`Built squad plan: ${path.relative(ROOT, outDir)}`);
      console.log(`Purpose: ${opts.purpose}`);
      console.log(`Agents: ${squad.length}`);
      console.log(`Packet hash: ${packet.packetHash}`);
      console.log(`First role: ${squad[0]?.name || "none"} -> ${squad[0]?.role || "none"}`);
    }
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exitCode = 1;
  }
}

main();
