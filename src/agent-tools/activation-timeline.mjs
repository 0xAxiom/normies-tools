#!/usr/bin/env node
/**
 * activation-timeline.mjs - Generate a no-network Normies activation timeline.
 *
 * Turns local census snapshots, cached persona cards, TBA census rows, and
 * watchlist history into a dated owner plan: what to inspect now, what to cache,
 * what to rehearse, what approvals are needed, and which live actions remain
 * blocked. It creates Markdown, HTML, JSON, CSV, and per-day checklist files.
 *
 * Usage:
 *   node src/agent-tools/activation-timeline.mjs --token 7593
 *   node src/agent-tools/activation-timeline.mjs --operator 0x... --limit 5
 *   node src/agent-tools/activation-timeline.mjs --recent 3 --days 10 --json
 *   node src/agent-tools/activation-timeline.mjs --watchlist --out data/activation-timelines/run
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
const TBA_CENSUS_DIR = path.join(ROOT, "data", "tba-census");
const WATCHLIST_FILE = path.join(ROOT, "data", "watchlist", "watchlist.json");
const WATCHLIST_SNAPSHOT_DIR = path.join(ROOT, "data", "watchlist", "snapshots");
const DEFAULT_OUT = path.join(ROOT, "data", "activation-timelines");
const NORMIES_CONTRACT = "0x9Eb6E2025B64f340691e424b7fe7022fFDE12438";
const ACCOUNT_V3_IMPL = "0x55266d75D1a14E4572138116aF39863Ed6596E7F";

function usage() {
  console.log(`Usage:
  node src/agent-tools/activation-timeline.mjs --token <tokenId> [--days N] [--out <dir>] [--json]
  node src/agent-tools/activation-timeline.mjs --operator <0xWallet> [--limit N] [--days N] [--out <dir>] [--json]
  node src/agent-tools/activation-timeline.mjs --recent <N> [--days N] [--out <dir>] [--json]
  node src/agent-tools/activation-timeline.mjs --watchlist [--days N] [--out <dir>] [--json]

Generates a dated offline activation timeline with Markdown, HTML, JSON, CSV,
and daily checklist files. No RPC. No API calls. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, operator: null, recent: null, watchlist: false, limit: 10, days: 7, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--token") opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === "--operator") opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === "--recent") opts.recent = parsePositiveInt(requireValue(argv, ++i, a), "--recent", 100);
    else if (a === "--watchlist") opts.watchlist = true;
    else if (a === "--limit") opts.limit = parsePositiveInt(requireValue(argv, ++i, a), "--limit", 100);
    else if (a === "--days") opts.days = parsePositiveInt(requireValue(argv, ++i, a), "--days", 30);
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
  const rows = data?.agents || data?.tokens || [];
  return { file, byToken: new Map(rows.map(a => [String(a.tokenId), a])) };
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
    const rows = Array.isArray(snap) ? snap : snap?.agents || snap?.tokens || snap?.normies || snap?.results || [];
    for (const row of rows) {
      const tokenId = String(row.tokenId ?? row.token ?? row.id ?? "");
      if (!tokenId) continue;
      if (!byToken.has(tokenId)) byToken.set(tokenId, []);
      byToken.get(tokenId).push({
        file,
        owner: row.owner || row.operator || null,
        awakened: row.awakened ?? null,
        tbaDeployedL1: row.tbaDeployedL1 ?? row.deployedL1 ?? null,
        tbaDeployedBase: row.tbaDeployedBase ?? row.deployedBase ?? null,
        toolPassCount: Number(row.toolPassCount || 0),
      });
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

function buildTimeline(agents, cards, tbaMap, watchHistory, sources, opts) {
  const normies = agents.map(agent => normalizeNormie(agent, cards, tbaMap, watchHistory));
  const days = Array.from({ length: opts.days }, (_, idx) => buildDay(idx + 1, normies, opts.days));
  const allTasks = days.flatMap(day => day.tasks);
  const summary = {
    selector: selectorLabel(opts),
    normies: normies.length,
    days: opts.days,
    tasks: allTasks.length,
    ownerApprovals: allTasks.filter(t => t.ownerApprovalRequired).length,
    localOnlyTasks: allTasks.filter(t => t.mode === "local-only").length,
    readOnlyTasks: allTasks.filter(t => t.mode === "read-only").length,
    generatedAt: new Date().toISOString(),
    mode: "offline-no-rpc-no-signing",
  };
  const timeline = { summary, sources, normies, days, safety: safetyContract() };
  timeline.receipt = sha256(JSON.stringify(timeline, null, 2));
  return timeline;
}

function normalizeNormie(agent, cards, tbaMap, watchHistory) {
  const tokenId = String(agent.tokenId);
  const card = cards.get(tokenId) || null;
  const tbaSnapshot = tbaMap.byToken.get(tokenId) || null;
  const history = watchHistory.get(tokenId) || [];
  const checks = {
    awakened: Boolean(agent.agentId || card?.agentId),
    personaCached: Boolean(card),
    watched: history.length > 0,
    tbaL1Deployed: Boolean(tbaSnapshot?.deployedL1 ?? tbaSnapshot?.tbaDeployedL1),
    tbaBaseDeployed: Boolean(tbaSnapshot?.deployedBase ?? tbaSnapshot?.tbaDeployedBase),
    funded: Number(tbaSnapshot?.l1Eth || 0) > 0 || Number(tbaSnapshot?.baseEth || 0) > 0,
    toolPassBonded: Number(tbaSnapshot?.toolPassCount || 0) > 0,
  };
  const gaps = gapList(checks);
  return {
    tokenId,
    agentId: String(agent.agentId || card?.agentId || ""),
    name: agent.name || card?.name || `Normie #${tokenId}`,
    type: agent.type || card?.type || "unknown",
    operator: (agent.registeredBy || card?.registeredBy || "").toLowerCase(),
    registeredAt: agent.registeredAt || card?.registeredAt || null,
    tba: tbaSnapshot?.tba || tbaFor(tokenId),
    checks,
    readiness: `${7 - gaps.length}/7`,
    firstSafeVerb: firstSafeVerb(checks),
    gaps,
    persona: personaSummary(card),
    watchHistory: history.slice(-5),
  };
}

function gapList(checks) {
  const gaps = [];
  if (!checks.awakened) gaps.push("awaken ERC-8004 identity");
  if (!checks.personaCached) gaps.push("cache official persona card");
  if (!checks.watched) gaps.push("start watchlist baseline");
  if (!checks.tbaL1Deployed) gaps.push("deploy L1 token-bound account");
  if (!checks.tbaBaseDeployed) gaps.push("deploy Base token-bound account");
  if (!checks.funded) gaps.push("fund activation gas");
  if (!checks.toolPassBonded) gaps.push("bond Tool Pass entitlement");
  return gaps;
}

function firstSafeVerb(checks) {
  if (!checks.personaCached) return "profile";
  if (!checks.watched) return "watch";
  if (!checks.tbaL1Deployed || !checks.tbaBaseDeployed) return "rehearse accounts";
  if (!checks.funded) return "estimate funding";
  if (!checks.toolPassBonded) return "check entitlement";
  return "prepare bounded agent handoff";
}

function personaSummary(card) {
  if (!card) return { status: "uncached", note: "Do not improvise personality. Run profile.py first." };
  return {
    status: "cached",
    tagline: card.tagline || "",
    traits: Array.isArray(card.personalityTraits) ? card.personalityTraits.slice(0, 5) : [],
    communicationStyle: card.communicationStyle || "",
  };
}

function buildDay(day, normies, totalDays) {
  const phase = phaseFor(day, totalDays);
  const tasks = [];
  for (const n of normies) tasks.push(...tasksForPhase(phase, n, day));
  return {
    day,
    phase: phase.label,
    objective: phase.objective,
    tasks,
  };
}

function phaseFor(day, totalDays) {
  const finalDay = Math.max(totalDays, 1);
  if (day === 1) return { id: "receipt-baseline", label: "Receipt baseline", objective: "Open the dossier, snapshot current assumptions, and choose the first safe verb." };
  if (day === 2) return { id: "identity-cache", label: "Identity cache", objective: "Cache persona and handoff context without inventing missing facts." };
  if (day === 3) return { id: "account-rehearsal", label: "Account rehearsal", objective: "Produce unsigned account and activation packets before wallets are touched." };
  if (day === 4) return { id: "entitlement-boundary", label: "Entitlement boundary", objective: "Verify premium access still denies until Tool Pass state is proven." };
  if (day === 5) return { id: "operator-handoff", label: "Operator handoff", objective: "Generate prompts and review tickets an owner can hand to another agent." };
  if (day === finalDay) return { id: "go-no-go", label: "Go or no-go review", objective: "Summarize completed local receipts and list only owner-approved live candidates." };
  return { id: "watch-and-compare", label: "Watch and compare", objective: "Re-run local snapshots and compare changes before escalating any approval." };
}

function tasksForPhase(phase, n, day) {
  const common = {
    tokenId: n.tokenId,
    name: n.name,
    tba: n.tba,
    phase: phase.id,
  };
  if (phase.id === "receipt-baseline") {
    return [task(common, "dossier", "Read full local dossier", `node src/agent-tools/normie-dossier.mjs ${n.tokenId}`, "read-only", false, `Current readiness ${n.readiness}; first safe verb: ${n.firstSafeVerb}.`)];
  }
  if (phase.id === "identity-cache") {
    const tasks = [];
    if (!n.checks.personaCached) tasks.push(task(common, "profile", "Cache official persona card", `python3 src/agent-tools/profile.py ${n.tokenId}`, "read-only", false, "Use only official API data; do not invent voice."));
    tasks.push(task(common, "agent-brief", "Generate bounded agent handoff brief", `node src/agent-tools/agent-brief.mjs ${n.tokenId}`, "local-only", false, "Creates local prompts and voice guardrails."));
    return tasks;
  }
  if (phase.id === "account-rehearsal") {
    return [
      task(common, "activation-rehearsal", "Build activation rehearsal packet", `node src/agent-tools/activation-rehearsal.mjs --token ${n.tokenId}`, "local-only", false, "Produces checklists before any wallet action."),
      task(common, "activate-plan", "Inspect dry-run activation plan", `node src/agent-tools/normie-activate.mjs ${n.tokenId}`, "dry-run", true, "Owner approval is required before any generated transaction is submitted."),
    ];
  }
  if (phase.id === "entitlement-boundary") {
    return [
      task(common, "endpoint-authorizer", "Check premium endpoint authorization boundary", `node src/agent-tools/toolpass-endpoint-authorizer.mjs --latest --owner ${n.operator || "0xOwnerAddress"} --endpoint axiom.premium.mcp`, "local-only", false, "Expected deny unless Tool Pass state proves entitlement."),
      task(common, "toolpass-bond-plan", "Prepare Tool Pass bond inspection only", `node src/agent-tools/toolpass-bond.mjs ${n.tokenId}`, "dry-run", true, "Irreversible bond remains owner-gated."),
    ];
  }
  if (phase.id === "operator-handoff") {
    return [
      task(common, "mission-pack", "Generate mission pack for another agent", `node src/agent-tools/mission-pack.mjs --token ${n.tokenId}`, "local-only", false, "Creates owner-reviewable context and prompts."),
      task(common, "operator-inbox", "Generate operator action tickets", `node src/agent-tools/operator-inbox.mjs --token ${n.tokenId}`, "local-only", false, "Turns gaps into reviewable tickets."),
    ];
  }
  if (phase.id === "go-no-go") {
    return [task(common, "go-no-go", "Write owner approval boundary", `node src/agent-tools/activation-timeline.mjs --token ${n.tokenId} --days ${day}`, "local-only", true, `Escalate only these unresolved owner approvals: ${n.gaps.join(", ") || "none"}.`)];
  }
  return [
    task(common, "watch-check", "Refresh watchlist snapshot", `node src/agent-tools/watchlist.mjs check --json`, "read-only", false, "Detect owner, binding, deployment, funding, and persona changes."),
    task(common, "decision-board", "Re-rank next safe verb", `node src/agent-tools/decision-board.mjs --token ${n.tokenId}`, "local-only", false, "Compare current gaps against the prior day's receipts."),
  ];
}

function task(base, id, title, command, mode, ownerApprovalRequired, evidence) {
  return {
    id: `${base.tokenId}-${base.phase}-${id}`,
    tokenId: base.tokenId,
    name: base.name,
    title,
    command,
    mode,
    ownerApprovalRequired,
    evidence,
    blockedActions: blockedActions(ownerApprovalRequired),
  };
}

function blockedActions(ownerApprovalRequired) {
  const blocked = ["No private keys", "No signer files", "No live broadcasts", "No token transfers", "No swaps", "No public posts"];
  if (ownerApprovalRequired) blocked.push("Do not submit generated calldata without explicit owner approval");
  return blocked;
}

function safetyContract() {
  return {
    noNetworkRequiredForTimeline: true,
    noSigning: true,
    noBroadcasts: true,
    liveActionsAlwaysOwnerGated: ["TBA deployment", "funding", "Tool Pass bonding", "on-chain messages", "public posts"],
  };
}

function writeOutputs(timeline, outRoot) {
  fs.mkdirSync(outRoot, { recursive: true });
  const files = {
    "activation-timeline.md": renderMarkdown(timeline),
    "activation-timeline.json": JSON.stringify(timeline, null, 2) + "\n",
    "activation-timeline.csv": renderCsv(timeline),
    "index.html": renderHtml(timeline),
  };
  for (const [file, content] of Object.entries(files)) fs.writeFileSync(path.join(outRoot, file), content);
  const checkDir = path.join(outRoot, "daily-checklists");
  fs.mkdirSync(checkDir, { recursive: true });
  for (const day of timeline.days) fs.writeFileSync(path.join(checkDir, `day-${String(day.day).padStart(2, "0")}.md`), renderDayChecklist(day, timeline));
  return { outRoot, manifest: path.join(outRoot, "activation-timeline.json"), markdown: path.join(outRoot, "activation-timeline.md"), html: path.join(outRoot, "index.html"), checklistDir: checkDir };
}

function renderMarkdown(t) {
  const lines = [];
  lines.push("# Normies Activation Timeline", "");
  lines.push(`Generated: ${t.summary.generatedAt}`);
  lines.push(`Selector: ${t.summary.selector}`);
  lines.push(`Mode: ${t.summary.mode}`);
  lines.push(`Receipt: ${t.receipt}`, "");
  lines.push("## Safety boundary", "");
  lines.push("This timeline is local planning only. It does not sign, send, broadcast, bond, fund, swap, or post.", "");
  lines.push("## Normies", "");
  for (const n of t.normies) {
    lines.push(`- #${n.tokenId} ${n.name} (${n.type}) readiness ${n.readiness}; first safe verb: ${n.firstSafeVerb}; TBA ${n.tba}`);
  }
  lines.push("", "## Timeline", "");
  for (const day of t.days) {
    lines.push(`### Day ${day.day}: ${day.phase}`, "", day.objective, "");
    for (const item of day.tasks) {
      lines.push(`- [ ] **${item.name} #${item.tokenId}: ${item.title}**`);
      lines.push(`  - Command: ${item.command}`);
      lines.push(`  - Mode: ${item.mode}`);
      lines.push(`  - Owner approval required: ${item.ownerApprovalRequired ? "yes" : "no"}`);
      lines.push(`  - Evidence: ${item.evidence}`);
    }
    lines.push("");
  }
  lines.push("## Sources", "");
  for (const [k, v] of Object.entries(t.sources)) lines.push(`- ${k}: ${v || "not available"}`);
  return lines.join("\n") + "\n";
}

function renderDayChecklist(day, timeline) {
  const lines = [`# Day ${day.day}: ${day.phase}`, "", day.objective, "", `Timeline receipt: ${timeline.receipt}`, ""];
  for (const item of day.tasks) {
    lines.push(`- [ ] ${item.name} #${item.tokenId}: ${item.title}`);
    lines.push(`  - Run: ${item.command}`);
    lines.push(`  - Write receipt path or output hash here: ____________________`);
    if (item.ownerApprovalRequired) lines.push("  - Stop before live action. Owner approval required.");
  }
  return lines.join("\n") + "\n";
}

function renderCsv(t) {
  const rows = [["day", "tokenId", "name", "title", "mode", "ownerApprovalRequired", "command", "evidence"]];
  for (const day of t.days) {
    for (const item of day.tasks) rows.push([day.day, item.tokenId, item.name, item.title, item.mode, item.ownerApprovalRequired, item.command, item.evidence]);
  }
  return rows.map(row => row.map(csvCell).join(",")).join("\n") + "\n";
}

function csvCell(value) {
  const s = String(value ?? "");
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

function renderHtml(t) {
  const dayCards = t.days.map(day => `<section class="day"><h2>Day ${day.day}: ${escapeHtml(day.phase)}</h2><p>${escapeHtml(day.objective)}</p><ul>${day.tasks.map(item => `<li><strong>${escapeHtml(item.name)} #${escapeHtml(item.tokenId)}: ${escapeHtml(item.title)}</strong><br><code>${escapeHtml(item.command)}</code><br><span>${escapeHtml(item.mode)}${item.ownerApprovalRequired ? " · owner approval required" : ""}</span></li>`).join("")}</ul></section>`).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Normies Activation Timeline</title>
<style>
:root { color-scheme: dark; --bg:#0d0f0f; --panel:#171a1a; --text:#e6e0d3; --muted:#9c9384; --line:#34302a; --accent:#c9ad7a; }
body { margin:0; font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background:var(--bg); color:var(--text); }
main { max-width: 980px; margin: 0 auto; padding: 40px 20px; }
header, .day { background:var(--panel); border:1px solid var(--line); border-radius:18px; padding:22px; margin-bottom:18px; }
h1 { margin:0 0 10px; font-size: clamp(28px, 4vw, 44px); }
h2 { margin-top:0; color:var(--accent); }
code { display:inline-block; margin:8px 0; padding:5px 7px; border:1px solid var(--line); border-radius:8px; color:#f4dec0; background:#0b0c0c; }
li { margin: 14px 0; }
.muted { color:var(--muted); }
</style>
</head>
<body><main>
<header><h1>Normies Activation Timeline</h1><p class="muted">${escapeHtml(t.summary.selector)} · ${t.summary.days} days · ${t.summary.tasks} tasks · ${escapeHtml(t.summary.mode)}</p><p>Receipt: <code>${escapeHtml(t.receipt)}</code></p></header>
${dayCards}
</main></body></html>
`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function selectorLabel(opts) {
  if (opts.token !== null) return `token ${opts.token}`;
  if (opts.operator) return `operator ${opts.operator} limit ${opts.limit}`;
  if (opts.watchlist) return "watchlist";
  return `recent ${opts.recent}`;
}

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const { file: censusFile, data: census } = loadLatestJson(CENSUS_DIR, "census", true);
    const agents = census.agents || census.items || census.results || [];
    const selected = selectAgents(agents, opts);
    if (!selected.length) throw new Error(`No Normies matched selector: ${selectorLabel(opts)}`);
    const cards = loadCards();
    const tba = loadTbaMap();
    const watchHistory = loadWatchHistory();
    const sources = { census: censusFile, tbaCensus: tba.file, cardsDir: path.relative(ROOT, CARDS_DIR), watchlist: fs.existsSync(WATCHLIST_FILE) ? path.relative(ROOT, WATCHLIST_FILE) : null };
    const timeline = buildTimeline(selected, cards, tba, watchHistory, sources, opts);
    const receipt = writeOutputs(timeline, opts.out);
    const output = { ok: true, ...timeline.summary, receipt: timeline.receipt, files: Object.fromEntries(Object.entries(receipt).map(([k, v]) => [k, path.relative(ROOT, v)])) };
    if (opts.json) console.log(JSON.stringify(output, null, 2));
    else {
      console.log(`Normies activation timeline generated for ${timeline.summary.selector}`);
      console.log(`Normies: ${timeline.summary.normies}; days: ${timeline.summary.days}; tasks: ${timeline.summary.tasks}`);
      console.log(`Manifest: ${path.relative(ROOT, receipt.manifest)}`);
      console.log(`Markdown: ${path.relative(ROOT, receipt.markdown)}`);
      console.log(`HTML: ${path.relative(ROOT, receipt.html)}`);
      console.log(`Receipt: ${timeline.receipt}`);
    }
  } catch (err) {
    console.error(`activation-timeline failed: ${err.message}`);
    process.exit(1);
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) main();
