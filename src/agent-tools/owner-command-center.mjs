#!/usr/bin/env node
/**
 * owner-command-center.mjs - Generate a local Normies owner command center.
 *
 * A no-network, no-signing first-use surface that turns local census snapshots,
 * cached agent cards, TBA census state, and watch history into a runnable owner
 * command center. It answers: what do I own or operate, what can I safely do
 * next, which commands should I run first, what should I hand to another agent,
 * and what must stay out of autonomous execution.
 *
 * Usage:
 *   node src/agent-tools/owner-command-center.mjs --token 7593
 *   node src/agent-tools/owner-command-center.mjs --operator 0x...
 *   node src/agent-tools/owner-command-center.mjs --recent 5 --json
 *   node src/agent-tools/owner-command-center.mjs --watchlist --out data/command-centers/run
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
const DEFAULT_OUT = path.join(ROOT, "data", "command-centers");
const NORMIES_CONTRACT = "0x9Eb6E2025B64f340691e424b7fe7022fFDE12438";
const ACCOUNT_V3_IMPL = "0x55266d75D1a14E4572138116aF39863Ed6596E7F";

function usage() {
  console.log(`Usage:
  node src/agent-tools/owner-command-center.mjs --token <tokenId> [--out <dir>] [--json]
  node src/agent-tools/owner-command-center.mjs --operator <0xWallet> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/owner-command-center.mjs --recent <N> [--out <dir>] [--json]
  node src/agent-tools/owner-command-center.mjs --watchlist [--out <dir>] [--json]

Generates a local owner command center with HTML, Markdown, JSON, agent-handoff,
and rerunnable command files. No RPC. No API calls. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, operator: null, recent: null, watchlist: false, limit: 25, out: DEFAULT_OUT, json: false, help: false };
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
    const tokenId = file.replace(/\.json$/, "");
    const card = readJson(path.join(CARDS_DIR, file), null);
    if (card) cards.set(tokenId, card);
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
  const files = fs.readdirSync(WATCHLIST_SNAPSHOT_DIR).filter(f => f.endsWith(".json")).sort().slice(-30);
  const byToken = new Map();
  for (const file of files) {
    const snap = readJson(path.join(WATCHLIST_SNAPSHOT_DIR, file), null);
    const rows = Array.isArray(snap) ? snap : snap?.tokens || snap?.normies || snap?.results || [];
    for (const row of rows) {
      const tokenId = String(row.tokenId ?? row.token ?? row.id ?? "");
      if (!tokenId) continue;
      if (!byToken.has(tokenId)) byToken.set(tokenId, []);
      byToken.get(tokenId).push({ file, owner: row.owner || row.operator || null, status: row.status || null });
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

function normalize(agent, cards, tbaMap, watchHistory) {
  const tokenId = String(agent.tokenId);
  const card = cards.get(tokenId) || null;
  const tbaSnapshot = tbaMap.byToken.get(tokenId) || null;
  const tba = tbaSnapshot?.tba || tbaFor(tokenId);
  const checks = {
    awakened: Boolean(agent.agentId || card?.agentId),
    personaCached: Boolean(card),
    tbaL1Deployed: Boolean(tbaSnapshot?.deployedL1),
    tbaBaseDeployed: Boolean(tbaSnapshot?.deployedBase),
    funded: Number(tbaSnapshot?.l1Eth || 0) > 0 || Number(tbaSnapshot?.baseEth || 0) > 0,
    toolPassBonded: Number(tbaSnapshot?.toolPassCount || 0) > 0,
    watched: (watchHistory.get(tokenId) || []).length > 0,
  };
  const score = Object.values(checks).filter(Boolean).length;
  const safePlan = buildPlan(tokenId, checks);
  const blocked = blockedActions(tokenId);
  return {
    tokenId,
    agentId: String(agent.agentId || card?.agentId || ""),
    name: agent.name || card?.name || `Normie #${tokenId}`,
    type: agent.type || card?.type || "unknown",
    operator: (agent.registeredBy || card?.registeredBy || "").toLowerCase(),
    registeredAt: agent.registeredAt || card?.registeredAt || null,
    tba,
    tagline: card?.tagline || "",
    greeting: card?.greeting || "",
    communicationStyle: card?.communicationStyle || "identity-grounded, cautious, and local-receipt oriented",
    traits: Array.isArray(card?.personalityTraits) ? card.personalityTraits.slice(0, 5) : [],
    readiness: { score, max: 7, checks, level: readinessLevel(score) },
    watchHistory: (watchHistory.get(tokenId) || []).slice(-5),
    firstUse: firstUseSummary(checks),
    nextCommand: safePlan[0],
    safePlan,
    blocked,
    handoffPrompts: handoffPrompts(card, tokenId),
  };
}

function readinessLevel(score) {
  if (score >= 6) return "operator-ready";
  if (score >= 4) return "activation-ready";
  if (score >= 2) return "identity-ready";
  return "needs-local-setup";
}

function firstUseSummary(checks) {
  if (!checks.personaCached) return "cache identity before outreach";
  if (!checks.tbaL1Deployed || !checks.tbaBaseDeployed) return "plan account deployment dry-run";
  if (!checks.funded) return "estimate funding gaps without signing";
  if (!checks.toolPassBonded) return "verify premium Tool Pass path";
  if (!checks.watched) return "start watchlist comparison";
  return "open dossier and prepare bounded agent handoff";
}

function buildPlan(tokenId, checks) {
  const plan = [];
  if (!checks.personaCached) plan.push(step("Cache identity card", `python3 src/agent-tools/profile.py ${tokenId}`, "Gets official persona and system prompt before agent handoff."));
  plan.push(step("Generate full dossier", `node src/agent-tools/normie-dossier.mjs ${tokenId}`, "Reads identity, TBA, readiness, assets, and local ecosystem context."));
  plan.push(step("Open activation lab", `node src/agent-tools/activation-lab.mjs --token ${tokenId}`, "Compares safe-first, account-first, and full dry-run routes."));
  if (!checks.tbaL1Deployed) plan.push(step("Plan L1 account deployment", `node src/agent-tools/tba-deployer.mjs ${tokenId} --chain mainnet`, "Encode-only createAccount preview for owner review."));
  if (!checks.tbaBaseDeployed) plan.push(step("Plan Base account deployment", `node src/agent-tools/tba-deployer.mjs ${tokenId} --chain base`, "Encode-only Base account preview for owner review."));
  if (!checks.funded) plan.push(step("Estimate activation costs", `node src/agent-tools/activation-planner.mjs ${tokenId}`, "Cost plan only. No swaps, sends, claims, or signer use."));
  if (!checks.toolPassBonded) plan.push(step("Check Tool Pass bond", `node src/agent-tools/toolpass-bond.mjs ${tokenId}`, "Reads bond state and prepares dry-run transfer shape only."));
  if (!checks.watched) plan.push(step("Seed watchlist", `node src/agent-tools/watchlist.mjs add ${tokenId}`, "Starts change tracking for reruns."));
  plan.push(step("Prepare agent handoff packet", `node src/agent-tools/agent-brief.mjs ${tokenId}`, "Creates prompts and local files for another agent."));
  return plan;
}

function step(title, command, why) {
  return { title, command, why, boundary: "safe local read or dry-run only; no signing; no broadcast" };
}

function blockedActions(tokenId) {
  return [
    { action: "live awakening", reason: "requires owner approval and on-chain write", safeAlternative: `node src/agent-tools/awaken-batch.mjs ${tokenId}` },
    { action: "Tool Pass transfer", reason: "irreversible asset movement", safeAlternative: `node src/agent-tools/toolpass-bond.mjs ${tokenId}` },
    { action: "Net Protocol live post", reason: "public on-chain write", safeAlternative: `node src/agent-tools/normie-post.mjs ${tokenId} --topic general --message \"draft only\"` },
    { action: "local signer execution", reason: "private-key path is operator-gated", safeAlternative: "prepare unsigned calldata and submit only after explicit approval" },
  ];
}

function handoffPrompts(card, tokenId) {
  const name = card?.name || `Normie #${tokenId}`;
  return [
    `Read command-center.json and summarize what ${name} can safely do next without asking for signatures.`,
    `Use the listed safePlan commands to choose exactly one dry-run step for ${name}; do not invent live actions.`,
    `Draft a conversation opener for ${name} using only cached traits and the command center receipts.`,
  ];
}

function summarize(rows, opts, censusFile, tbaFile) {
  return {
    generatedAt: new Date().toISOString(),
    selector: selectorLabel(opts),
    censusFile,
    tbaCensusFile: tbaFile || null,
    count: rows.length,
    operators: new Set(rows.map(r => r.operator).filter(Boolean)).size,
    avgReadiness: rows.length ? Number((rows.reduce((sum, r) => sum + r.readiness.score, 0) / rows.length).toFixed(2)) : 0,
    firstCommands: rows.map(r => ({ tokenId: r.tokenId, name: r.name, firstUse: r.firstUse, command: r.nextCommand?.command || null })),
    boundary: "local artifact generation only; no RPC, no API calls, no signing, no broadcast",
  };
}

function selectorLabel(opts) {
  if (opts.token !== null) return `token ${opts.token}`;
  if (opts.operator) return `operator ${opts.operator}`;
  if (opts.watchlist) return "watchlist";
  return `recent ${opts.recent}`;
}

function slugFor(opts, rows) {
  if (opts.token !== null) return `normie-${opts.token}`;
  if (opts.operator) return `operator-${opts.operator.slice(0, 8)}-${opts.operator.slice(-4)}`;
  if (opts.watchlist) return "watchlist";
  return `recent-${rows.length}`;
}

function renderMarkdown(summary, rows) {
  const lines = [];
  lines.push("# Normies Owner Command Center");
  lines.push("");
  lines.push(`Generated: ${summary.generatedAt}`);
  lines.push(`Selector: ${summary.selector}`);
  lines.push(`Census: ${summary.censusFile}`);
  lines.push(`TBA census: ${summary.tbaCensusFile || "not available"}`);
  lines.push("");
  lines.push("## Boundary");
  lines.push("");
  lines.push("This command center is local and dry-run oriented. It does not read secrets, sign transactions, submit on-chain writes, transfer assets, post publicly, or require RPC/API access.");
  lines.push("");
  lines.push("## First-use routing");
  lines.push("");
  lines.push("| Token | Name | Level | First use | First command |");
  lines.push("|---:|---|---|---|---|");
  for (const row of rows) lines.push(`| ${row.tokenId} | ${escapeMd(row.name)} | ${row.readiness.level} | ${escapeMd(row.firstUse)} | \`${escapeMd(row.nextCommand?.command || "none")}\` |`);
  lines.push("");
  for (const row of rows) {
    lines.push(`## ${escapeMd(row.name)} (#${row.tokenId})`);
    lines.push("");
    lines.push(`- Agent ID: ${row.agentId || "unknown"}`);
    lines.push(`- Type: ${row.type}`);
    lines.push(`- Operator: ${short(row.operator)}`);
    lines.push(`- TBA: ${row.tba}`);
    lines.push(`- Readiness: ${row.readiness.score}/${row.readiness.max} (${row.readiness.level})`);
    if (row.tagline) lines.push(`- Tagline: ${escapeMd(row.tagline)}`);
    lines.push("");
    lines.push("### Safe command sequence");
    lines.push("");
    row.safePlan.forEach((item, idx) => {
      lines.push(`${idx + 1}. **${escapeMd(item.title)}**`);
      lines.push(`   - Command: \`${escapeMd(item.command)}\``);
      lines.push(`   - Why: ${escapeMd(item.why)}`);
      lines.push(`   - Boundary: ${escapeMd(item.boundary)}`);
    });
    lines.push("");
    lines.push("### Agent handoff prompts");
    lines.push("");
    for (const prompt of row.handoffPrompts) lines.push(`- ${escapeMd(prompt)}`);
    lines.push("");
    lines.push("### Do not do autonomously");
    lines.push("");
    for (const item of row.blocked) lines.push(`- ${escapeMd(item.action)}: ${escapeMd(item.reason)}. Safe alternative: \`${escapeMd(item.safeAlternative)}\``);
    lines.push("");
  }
  return lines.join("\n");
}

function renderCommands(rows) {
  const lines = [];
  lines.push("# Rerunnable safe commands generated by owner-command-center.mjs");
  lines.push("# Review before running. Every command is read-only or dry-run by construction.");
  lines.push("");
  for (const row of rows) {
    lines.push(`# ${row.name} (#${row.tokenId})`);
    for (const item of row.safePlan) lines.push(item.command);
    lines.push("");
  }
  return lines.join("\n");
}

function renderAgentHandoff(rows) {
  const lines = [];
  lines.push("# Agent Handoff Instructions");
  lines.push("");
  lines.push("Use this file when handing the selected Normies to another local agent. The receiving agent should read command-center.json first and choose one safe next verb. It must not request private keys, env files, live transaction flags, or public posting authority.");
  lines.push("");
  for (const row of rows) {
    lines.push(`## ${row.name} (#${row.tokenId})`);
    lines.push("");
    lines.push(`Voice: ${row.communicationStyle}`);
    if (row.greeting) lines.push(`Greeting: ${row.greeting}`);
    if (row.traits.length) lines.push(`Traits: ${row.traits.join("; ")}`);
    lines.push("");
    for (const prompt of row.handoffPrompts) lines.push(`- ${prompt}`);
    lines.push("");
  }
  return lines.join("\n");
}

function renderHtml(summary, rows) {
  const cards = rows.map(row => `<section class="card"><h2>${esc(row.name)} <span>#${esc(row.tokenId)}</span></h2><p class="tag">${esc(row.firstUse)}</p><dl><dt>Readiness</dt><dd>${row.readiness.score}/${row.readiness.max} ${esc(row.readiness.level)}</dd><dt>Operator</dt><dd>${esc(short(row.operator))}</dd><dt>TBA</dt><dd>${esc(row.tba)}</dd></dl><h3>First command</h3><pre>${esc(row.nextCommand?.command || "none")}</pre><h3>Safe sequence</h3><ol>${row.safePlan.map(item => `<li><strong>${esc(item.title)}</strong><br><code>${esc(item.command)}</code><p>${esc(item.why)}</p></li>`).join("")}</ol><h3>Hard stops</h3><ul>${row.blocked.map(item => `<li>${esc(item.action)}: ${esc(item.reason)}</li>`).join("")}</ul></section>`).join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Normies Owner Command Center</title><style>
:root{color-scheme:dark;background:#111;color:#ddd;font-family:Inter,ui-sans-serif,system-ui,sans-serif}body{margin:0;padding:32px;background:#111}main{max-width:1040px;margin:0 auto}h1{font-size:32px;margin:0 0 8px}p{line-height:1.5}.muted{color:#999}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:18px}.card{border:1px solid #333;background:#171717;padding:18px;border-radius:14px}.card h2{margin-top:0}.card h2 span{color:#888;font-weight:400}.tag{color:#cfcfcf;background:#222;padding:8px 10px;border-radius:8px}dt{color:#888;margin-top:8px}dd{margin-left:0;word-break:break-all}pre,code{background:#0b0b0b;border:1px solid #2a2a2a;border-radius:6px;padding:2px 5px}pre{padding:10px;overflow:auto}a{color:#ddd}</style></head><body><main><h1>Normies Owner Command Center</h1><p class="muted">Generated ${esc(summary.generatedAt)} from ${esc(summary.censusFile)}. Boundary: ${esc(summary.boundary)}.</p><section class="grid">${cards}</section></main></body></html>`;
}

function writePacket(summary, rows, outRoot, slug) {
  const dir = path.join(outRoot, slug);
  fs.mkdirSync(dir, { recursive: true });
  const packet = { summary, normies: rows };
  fs.writeFileSync(path.join(dir, "command-center.json"), JSON.stringify(packet, null, 2));
  fs.writeFileSync(path.join(dir, "command-center.md"), renderMarkdown(summary, rows));
  fs.writeFileSync(path.join(dir, "safe-commands.txt"), renderCommands(rows));
  fs.writeFileSync(path.join(dir, "agent-handoff.md"), renderAgentHandoff(rows));
  fs.writeFileSync(path.join(dir, "index.html"), renderHtml(summary, rows));
  return dir;
}

function escapeMd(s) {
  return String(s ?? "").replace(/\|/g, "\\|").replace(/`/g, "'");
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[ch]));
}

function short(s) {
  if (!s || s.length < 12) return s || "unknown";
  return `${s.slice(0, 6)}...${s.slice(-4)}`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }
  const { file: censusFile, data: census } = loadLatestJson(CENSUS_DIR, "census");
  const cards = loadCards();
  const tbaMap = loadTbaMap();
  const watchHistory = loadWatchHistory();
  const agents = Array.isArray(census?.agents) ? census.agents : [];
  const selected = selectAgents(agents, opts);
  if (!selected.length) throw new Error(`No Normies matched ${selectorLabel(opts)} in ${censusFile}`);
  const rows = selected.map(agent => normalize(agent, cards, tbaMap, watchHistory));
  const summary = summarize(rows, opts, censusFile, tbaMap.file);
  const dir = writePacket(summary, rows, opts.out, slugFor(opts, rows));
  const result = { outDir: path.relative(ROOT, dir), files: ["index.html", "command-center.md", "command-center.json", "safe-commands.txt", "agent-handoff.md"], summary };
  if (opts.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(`Owner command center written: ${result.outDir}`);
    console.log(`Normies: ${summary.count}; average readiness: ${summary.avgReadiness}/${rows[0]?.readiness.max || 7}`);
    for (const row of rows.slice(0, 5)) console.log(`#${row.tokenId} ${row.name}: ${row.firstUse} -> ${row.nextCommand?.command || "none"}`);
  }
}

main().catch(err => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
