#!/usr/bin/env node
/**
 * session-board.mjs - Offline activation session board for Normie owners and agents.
 *
 * Builds a local working session packet from census snapshots, cached agent cards,
 * TBA census data, watchlists, and previously generated artifacts. The output is
 * a role-aware activation board: milestones, evidence gates, safe commands,
 * agent prompts, CSV tasks, JSON manifest, and an HTML review room.
 *
 * No RPC. No APIs. No private keys. No signing. No broadcasts.
 *
 * Usage:
 *   node src/agent-tools/session-board.mjs --token 7593
 *   node src/agent-tools/session-board.mjs --recent 4 --json
 *   node src/agent-tools/session-board.mjs --operator 0x... --limit 8
 *   node src/agent-tools/session-board.mjs --watchlist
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
const TBA_CENSUS_DIR = path.join(DATA_DIR, "tba-census");
const WATCHLIST_FILE = path.join(DATA_DIR, "watchlist", "watchlist.json");
const DEFAULT_OUT = path.join(DATA_DIR, "session-boards");
const MAX_TOKEN = 9999;

const ARTIFACT_KINDS = [
  "owner-kits",
  "decision-boards",
  "agent-briefs",
  "activation-labs",
  "command-centers",
  "activation-rehearsals",
  "operator-inboxes",
  "mission-packs",
  "activation-timelines",
  "conversation-kits",
  "relationship-maps",
  "claim-rooms",
  "operator-roadmaps",
  "share-cards",
  "service-playbooks",
  "handoff-sites",
  "starter-workflows",
  "artifact-indexes",
  "daily-briefs",
  "proof-packs",
  "activation-audits",
];

const BOUNDARIES = [
  "session-board.mjs reads local repository files only.",
  "It does not call RPC or APIs and never reads keys, env files, or signer material.",
  "Generated commands are safe local review commands, not live transaction commands.",
  "Any public copy, funding, bonding, posting, or on-chain action remains a separate gated step.",
];

const SAFE_COMMANDS = {
  profile: token => `python3 src/agent-tools/profile.py ${token}`,
  dossier: token => `node src/agent-tools/normie-dossier.mjs ${token}`,
  readiness: token => `node src/agent-tools/readiness-check.mjs ${token}`,
  starterOwner: token => `node src/agent-tools/starter-workflow.mjs --token ${token} --goal owner`,
  proofPack: token => `node src/agent-tools/proof-pack.mjs --token ${token}`,
  shareCard: token => `node src/agent-tools/share-card.mjs --token ${token}`,
  servicePlaybook: token => `node src/agent-tools/service-playbook.mjs --token ${token} --theme activation`,
  artifactIndex: token => `node src/agent-tools/artifact-index.mjs --token ${token}`,
  watchAdd: token => `node src/agent-tools/watchlist.mjs add ${token}`,
};

function usage() {
  console.log(`Usage:
  node src/agent-tools/session-board.mjs --token <tokenId> [--out <dir>] [--json]
  node src/agent-tools/session-board.mjs --recent <N> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/session-board.mjs --operator <0xWallet> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/session-board.mjs --watchlist [--limit N] [--out <dir>] [--json]

Builds an offline activation session board with roles, milestones, evidence
checks, safe commands, CSV tasks, JSON manifest, prompts, Markdown, and HTML.
No RPC. No API calls. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, recent: null, operator: null, watchlist: false, limit: 10, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--token") opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === "--recent") opts.recent = parsePositiveInt(requireValue(argv, ++i, a), "--recent", 100);
    else if (a === "--operator") opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === "--watchlist") opts.watchlist = true;
    else if (a === "--limit") opts.limit = parsePositiveInt(requireValue(argv, ++i, a), "--limit", 250);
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

function readText(file, maxBytes = 180000) {
  try {
    const stat = fs.statSync(file);
    if (stat.size > maxBytes) return "";
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

function latestJsonFiles(dir, count = 1) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(f => f.endsWith(".json"))
    .sort()
    .slice(-count)
    .map(file => ({ file, path: path.join(dir, file), data: readJson(path.join(dir, file), {}) }));
}

function censusRows(snapshot) {
  const rows = snapshot?.agents || snapshot?.tokens || snapshot?.results || [];
  if (!Array.isArray(rows) || !rows.length) throw new Error("Latest census snapshot has no agents array");
  return rows;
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

function loadTbaMap() {
  const latest = latestJsonFiles(TBA_CENSUS_DIR, 1)[0];
  const rows = latest?.data?.agents || latest?.data?.tokens || latest?.data?.results || [];
  return { file: latest?.file || null, byToken: new Map(rows.map(row => [String(row.tokenId), row])) };
}

function loadWatchlistTokens() {
  const raw = readJson(WATCHLIST_FILE, []);
  if (Array.isArray(raw)) return raw.map(String);
  if (Array.isArray(raw?.tokens)) return raw.tokens.map(String);
  if (Array.isArray(raw?.tokenIds)) return raw.tokenIds.map(String);
  return [];
}

function selectRows(rows, opts) {
  const sorted = rows.filter(r => r.tokenId !== undefined && r.tokenId !== null).sort((a, b) => Number(b.agentId || 0) - Number(a.agentId || 0));
  if (opts.token) {
    const found = sorted.find(r => String(r.tokenId) === opts.token);
    if (!found) throw new Error(`Token ${opts.token} not found in latest census snapshot`);
    return [found];
  }
  if (opts.operator) {
    const matches = sorted.filter(r => String(r.registeredBy || "").toLowerCase() === opts.operator).slice(0, opts.limit);
    if (!matches.length) throw new Error(`No latest census agents found for operator ${opts.operator}`);
    return matches;
  }
  if (opts.watchlist) {
    const wanted = new Set(loadWatchlistTokens());
    if (!wanted.size) throw new Error(`Watchlist is empty or missing: ${WATCHLIST_FILE}`);
    const matches = sorted.filter(r => wanted.has(String(r.tokenId))).slice(0, opts.limit);
    if (!matches.length) throw new Error("Watchlist tokens were not found in latest census snapshot");
    return matches;
  }
  return sorted.slice(0, opts.recent);
}

function selectorSlug(opts) {
  if (opts.token) return `token-${opts.token}`;
  if (opts.operator) return `operator-${opts.operator.slice(2, 10)}`;
  if (opts.watchlist) return "watchlist";
  return `recent-${opts.recent}`;
}

function selectorLabel(opts) {
  if (opts.token) return `token ${opts.token}`;
  if (opts.operator) return `operator ${opts.operator}`;
  if (opts.watchlist) return "watchlist";
  return `recent ${opts.recent}`;
}

function clean(v, max = 180) {
  return String(v ?? "")
    .replace(/[—–]/g, "-")
    .replace(/[`\\!$]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function esc(v) {
  return String(v ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function csv(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

function shortAddress(addr) {
  const s = String(addr || "");
  return /^0x[a-fA-F0-9]{40}$/.test(s) ? `${s.slice(0, 6)}...${s.slice(-4)}` : s || "unknown";
}

function sha256(v) {
  return createHash("sha256").update(v).digest("hex");
}

function walkFiles(dir) {
  const out = [];
  function walk(current) {
    let entries = [];
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) walk(full);
      else out.push(full);
    }
  }
  if (fs.existsSync(dir)) walk(dir);
  return out;
}

function rel(file) {
  return path.relative(ROOT, file).replaceAll(path.sep, "/") || ".";
}

function artifactCoverage(tokenId) {
  const tokenRe = new RegExp(`(?:token-|normie-|#|\\b)${tokenId}(?:\\b|[-_.])`, "i");
  const coverage = [];
  for (const kind of ARTIFACT_KINDS) {
    const root = path.join(DATA_DIR, kind);
    if (!fs.existsSync(root)) continue;
    const files = walkFiles(root).filter(file => {
      if (tokenRe.test(file)) return true;
      if (!/\.(json|md|csv|html|txt|sh)$/i.test(file)) return false;
      return tokenRe.test(readText(file, 70000));
    });
    if (!files.length) continue;
    files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    coverage.push({ kind, fileCount: files.length, newest: rel(files[0]) });
  }
  return coverage.sort((a, b) => a.kind.localeCompare(b.kind));
}

function cardName(card, row) {
  return clean(card?.name || card?.agent?.name || row.name || `Normie #${row.tokenId}`, 80);
}

function cardTagline(card) {
  return clean(card?.tagline || card?.agent?.tagline || card?.backstory || card?.systemPrompt || "No cached persona card yet.", 160);
}

function tbaReadiness(tba) {
  if (!tba) return { score: 1, label: "awakened-only", gaps: ["TBA census evidence missing"], positives: ["Awakened in local census"] };
  const l1 = Boolean(tba.deployedL1 ?? tba.tbaDeployedL1 ?? tba.l1Deployed ?? tba.mainnetDeployed);
  const base = Boolean(tba.deployedBase ?? tba.tbaDeployedBase ?? tba.baseDeployed ?? tba.l2Deployed);
  const funded = Number(tba.l1Eth || tba.mainnetEth || 0) > 0 || Number(tba.baseEth || 0) > 0;
  const pass = Number(tba.toolPassCount || 0) > 0 || Boolean(tba.toolPassBonded ?? tba.toolPassHeld ?? tba.hasToolPass);
  const positives = ["Awakened in local census"];
  const gaps = [];
  if (l1) positives.push("L1 TBA deployment evidence present"); else gaps.push("L1 TBA deployment not proven locally");
  if (base) positives.push("Base TBA deployment evidence present"); else gaps.push("Base TBA deployment not proven locally");
  if (funded) positives.push("Funding evidence present"); else gaps.push("Funding not proven locally");
  if (pass) positives.push("Tool Pass evidence present"); else gaps.push("Tool Pass bond not proven locally");
  const score = positives.length;
  const label = score >= 5 ? "ready-for-handoff-review" : score >= 3 ? "activation-in-progress" : "awakened-only";
  return { score, label, gaps, positives };
}

function chooseMilestones(row, card, readiness, coverage) {
  const token = String(row.tokenId);
  const covKinds = new Set(coverage.map(c => c.kind));
  const milestones = [];
  function add(role, title, why, command, evidenceGate) {
    milestones.push({ tokenId: token, role, title, why: clean(why, 180), command, evidenceGate });
  }
  if (!card) {
    add("researcher", "Cache the identity card", "A session needs persona evidence before another agent can speak or plan safely.", SAFE_COMMANDS.profile(token), `data/agent-cards/${token}.json exists`);
  }
  if (readiness.gaps.length) {
    add("operator", "Run the offline readiness check", readiness.gaps[0], SAFE_COMMANDS.readiness(token), "readiness output lists score and next safe steps");
    add("builder", "Generate the owner starter workflow", "Convert gaps into a first-use command sequence before any wallet action.", SAFE_COMMANDS.starterOwner(token), "starter-workflow packet written locally");
  }
  if (!covKinds.has("proof-packs")) {
    add("reviewer", "Build a proof pack", "Public claims should come from a claim ledger, not memory or vibes.", SAFE_COMMANDS.proofPack(token), "proof-pack claim ledger exists");
  }
  if (!covKinds.has("share-cards")) {
    add("publisher", "Prepare a public-safe share card", "Owners need copy and alt text they can gate before posting.", SAFE_COMMANDS.shareCard(token), "share-card HTML, Markdown, JSON, and alt text exist");
  }
  if (!covKinds.has("service-playbooks")) {
    add("product", "Draft a bounded service playbook", "A Normie becomes useful when its safe service surface is explicit.", SAFE_COMMANDS.servicePlaybook(token), "service route specs and risk ledger exist");
  }
  add("archivist", "Index generated artifacts", "End the session by making the next packet discoverable.", SAFE_COMMANDS.artifactIndex(token), "artifact index includes this token");
  add("watcher", "Add or refresh watchlist tracking", "Follow-up should compare state instead of rediscovering it from scratch.", SAFE_COMMANDS.watchAdd(token), "watchlist includes token id");
  return milestones.slice(0, 8);
}

function priorityFor(row, card, readiness, coverage, watchTokens) {
  let score = 100 - Number(readiness.score || 0) * 12;
  if (!card) score += 30;
  if (!coverage.length) score += 20;
  if (!watchTokens.has(String(row.tokenId))) score += 8;
  score += Math.max(0, 10 - coverage.length);
  return Math.max(0, score);
}

function buildBoard(selected, context, opts) {
  const { latest, cards, tbaMap, watchTokens } = context;
  const generatedAt = new Date().toISOString();
  const normies = selected.map(row => {
    const tokenId = String(row.tokenId);
    const card = cards.get(tokenId) || null;
    const readiness = tbaReadiness(tbaMap.byToken.get(tokenId));
    const coverage = artifactCoverage(tokenId);
    const milestones = chooseMilestones(row, card, readiness, coverage);
    return {
      tokenId,
      agentId: String(row.agentId || ""),
      name: cardName(card, row),
      type: clean(card?.type || card?.agent?.type || row.type || "unknown", 60),
      operator: String(row.registeredBy || card?.registeredBy || "").toLowerCase(),
      operatorShort: shortAddress(row.registeredBy || card?.registeredBy),
      registeredAt: String(row.registeredAt || ""),
      personaCached: Boolean(card),
      tagline: cardTagline(card),
      readiness,
      watchlisted: watchTokens.has(tokenId),
      artifactCoverage: coverage,
      priorityScore: priorityFor(row, card, readiness, coverage, watchTokens),
      firstCommand: milestones[0]?.command || SAFE_COMMANDS.artifactIndex(tokenId),
      milestones,
    };
  }).sort((a, b) => b.priorityScore - a.priorityScore || Number(b.agentId || 0) - Number(a.agentId || 0));
  const allMilestones = normies.flatMap(n => n.milestones.map((m, index) => ({ ...m, order: index + 1, agentName: n.name, priorityScore: n.priorityScore })));
  const base = {
    tool: "session-board.mjs",
    generatedAt,
    selector: { label: selectorLabel(opts), slug: selectorSlug(opts) },
    boundaries: BOUNDARIES,
    sources: {
      census: `data/census/${latest.file}`,
      tbaCensus: tbaMap.file ? `data/tba-census/${tbaMap.file}` : null,
      watchlist: fs.existsSync(WATCHLIST_FILE) ? rel(WATCHLIST_FILE) : null,
    },
    normies,
    milestones: allMilestones,
    sessionPrompts: buildSessionPrompts(normies),
  };
  const receiptHash = sha256(JSON.stringify({ selector: base.selector, sources: base.sources, normies: base.normies.map(n => ({ tokenId: n.tokenId, priorityScore: n.priorityScore, milestones: n.milestones })) }));
  return { ...base, receiptHash };
}

function buildSessionPrompts(normies) {
  return normies.map(n => ({
    tokenId: n.tokenId,
    title: `Activation session prompt for ${n.name}`,
    prompt: `You are helping owner/operator ${n.operatorShort} with Normie #${n.tokenId} (${n.name}). Stay offline and dry-run only. First run: ${n.firstCommand}. Then complete the board milestones in order. Do not sign, fund, bond, post, or broadcast. Ask for operator approval before any live action.`,
  }));
}

function renderMarkdown(board) {
  const lines = [];
  lines.push(`# Normies session board: ${board.selector.label}`);
  lines.push("");
  lines.push(`Generated: ${board.generatedAt}`);
  lines.push(`Receipt hash: ${board.receiptHash}`);
  lines.push("");
  lines.push("## Boundary");
  for (const b of board.boundaries) lines.push(`- ${b}`);
  lines.push("");
  lines.push("## Sources");
  for (const [k, v] of Object.entries(board.sources)) lines.push(`- ${k}: ${v || "missing"}`);
  lines.push("");
  lines.push("## Priority board");
  lines.push("| Priority | Token | Name | Readiness | Persona | Watchlisted | First command |");
  lines.push("|---:|---:|---|---|---|---|---|");
  for (const n of board.normies) {
    lines.push(`| ${n.priorityScore} | ${n.tokenId} | ${clean(n.name, 80)} | ${n.readiness.label} (${n.readiness.score}) | ${n.personaCached ? "yes" : "no"} | ${n.watchlisted ? "yes" : "no"} | ${n.firstCommand} |`);
  }
  lines.push("");
  lines.push("## Milestones");
  lines.push("| Token | Role | Milestone | Why | Safe command | Evidence gate |");
  lines.push("|---:|---|---|---|---|---|");
  for (const m of board.milestones) {
    lines.push(`| ${m.tokenId} | ${m.role} | ${clean(m.title, 90)} | ${clean(m.why, 140)} | ${m.command} | ${clean(m.evidenceGate, 120)} |`);
  }
  lines.push("");
  lines.push("## Agent prompts");
  for (const p of board.sessionPrompts) {
    lines.push(`### #${p.tokenId} ${p.title}`);
    lines.push(p.prompt);
    lines.push("");
  }
  lines.push("## Artifact coverage");
  for (const n of board.normies) {
    lines.push(`### #${n.tokenId} ${n.name}`);
    if (!n.artifactCoverage.length) lines.push("- No generated artifact packets found locally.");
    for (const c of n.artifactCoverage.slice(0, 12)) lines.push(`- ${c.kind}: ${c.fileCount} files, newest ${c.newest}`);
  }
  lines.push("");
  return lines.join("\n");
}

function renderHtml(board) {
  const cards = board.normies.map(n => `<section class="card"><h2>#${esc(n.tokenId)} ${esc(n.name)}</h2><p class="muted">priority ${esc(n.priorityScore)} | ${esc(n.readiness.label)} (${esc(n.readiness.score)}) | operator ${esc(n.operatorShort)}</p><p>${esc(n.tagline)}</p><h3>First command</h3><code>${esc(n.firstCommand)}</code><h3>Gaps</h3><ul>${n.readiness.gaps.map(g => `<li>${esc(g)}</li>`).join("") || "<li>No local readiness gaps in loaded snapshot.</li>"}</ul><h3>Milestones</h3><ol>${n.milestones.map(m => `<li><strong>${esc(m.role)}:</strong> ${esc(m.title)}<br><code>${esc(m.command)}</code><br><span class="muted">gate: ${esc(m.evidenceGate)}</span></li>`).join("")}</ol></section>`).join("\n");
  const taskRows = board.milestones.map(m => `<tr><td>${esc(m.tokenId)}</td><td>${esc(m.role)}</td><td>${esc(m.title)}</td><td><code>${esc(m.command)}</code></td><td>${esc(m.evidenceGate)}</td></tr>`).join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Normies session board ${esc(board.selector.label)}</title>
<style>body{font-family:ui-sans-serif,system-ui;background:#101010;color:#eee;margin:2rem;line-height:1.45}main{max-width:1160px;margin:auto}.card{border:1px solid #333;background:#181818;padding:1rem;margin:1rem 0}table{border-collapse:collapse;width:100%;margin:1rem 0}td,th{border:1px solid #333;padding:.5rem;vertical-align:top}th{background:#202020}code{color:#d8d0aa;white-space:pre-wrap}.muted{color:#aaa}</style></head>
<body><main><h1>Normies session board: ${esc(board.selector.label)}</h1><p class="muted">Generated ${esc(board.generatedAt)} | ${esc(board.receiptHash)}</p><section class="card"><h2>Boundary</h2><ul>${board.boundaries.map(b => `<li>${esc(b)}</li>`).join("")}</ul></section>${cards}<h2>All tasks</h2><table><thead><tr><th>Token</th><th>Role</th><th>Milestone</th><th>Command</th><th>Evidence gate</th></tr></thead><tbody>${taskRows}</tbody></table></main></body></html>`;
}

function writeBoard(board, outDir) {
  const dir = path.join(outDir, `${board.selector.slug}-${board.generatedAt.replace(/[:.]/g, "-")}`);
  fs.mkdirSync(dir, { recursive: true });
  const md = renderMarkdown(board);
  const milestonesCsv = ["tokenId,agentName,role,title,why,command,evidenceGate,priorityScore", ...board.milestones.map(m => [m.tokenId, m.agentName, m.role, m.title, m.why, m.command, m.evidenceGate, m.priorityScore].map(csv).join(","))].join("\n") + "\n";
  const safeCommands = board.milestones.map(m => `# #${m.tokenId} ${m.role}: ${m.title}\n${m.command}\n`).join("\n");
  const prompts = board.sessionPrompts.map(p => `# ${p.title}\n\n${p.prompt}\n`).join("\n");
  fs.writeFileSync(path.join(dir, "session-board.md"), md);
  fs.writeFileSync(path.join(dir, "session-board.json"), JSON.stringify(board, null, 2) + "\n");
  fs.writeFileSync(path.join(dir, "milestones.csv"), milestonesCsv);
  fs.writeFileSync(path.join(dir, "safe-commands.sh"), safeCommands);
  fs.writeFileSync(path.join(dir, "agent-prompts.md"), prompts);
  fs.writeFileSync(path.join(dir, "index.html"), renderHtml(board));
  return { dir, jsonPath: path.join(dir, "session-board.json") };
}

function main() {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (err) { console.error(`Error: ${err.message}`); usage(); process.exit(1); }
  if (opts.help) { usage(); return; }
  try {
    const latest = latestJsonFiles(CENSUS_DIR, 1)[0];
    if (!latest) throw new Error(`No census snapshot found in ${CENSUS_DIR}`);
    const selected = selectRows(censusRows(latest.data), opts);
    const context = { latest, cards: loadCards(), tbaMap: loadTbaMap(), watchTokens: new Set(loadWatchlistTokens()) };
    const board = buildBoard(selected, context, opts);
    const written = writeBoard(board, opts.out);
    const summary = {
      ok: true,
      tool: board.tool,
      selector: board.selector.label,
      selected: board.normies.map(n => n.tokenId),
      milestones: board.milestones.length,
      topPriority: board.normies[0] ? { tokenId: board.normies[0].tokenId, name: board.normies[0].name, firstCommand: board.normies[0].firstCommand } : null,
      receiptHash: board.receiptHash,
      outputDir: rel(written.dir),
      json: rel(written.jsonPath),
    };
    if (opts.json) console.log(JSON.stringify(summary, null, 2));
    else {
      console.log(`Session board written: ${summary.outputDir}`);
      console.log(`Selected: ${summary.selected.join(", ")}`);
      console.log(`Milestones: ${summary.milestones}`);
      if (summary.topPriority) console.log(`First command: ${summary.topPriority.firstCommand}`);
      console.log(`Receipt: ${summary.receiptHash}`);
    }
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}

main();
