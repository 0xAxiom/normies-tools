#!/usr/bin/env node
/**
 * operator-inbox.mjs - Build an offline Normies action inbox.
 *
 * A no-network, no-signing task generator that turns local census snapshots,
 * cached agent cards, TBA census state, and watchlist history into a portable
 * inbox of safe next actions. It gives a Normie owner, agent builder, or operator
 * a fresh-clone verb: produce reviewable tickets before touching wallets,
 * signer flows, Tool Pass bonds, funding, or public posts.
 *
 * Usage:
 *   node src/agent-tools/operator-inbox.mjs --token 7593
 *   node src/agent-tools/operator-inbox.mjs --operator 0x... --limit 10
 *   node src/agent-tools/operator-inbox.mjs --recent 5 --json
 *   node src/agent-tools/operator-inbox.mjs --watchlist --out data/operator-inboxes/run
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
const DEFAULT_OUT = path.join(ROOT, "data", "operator-inboxes");
const NORMIES_CONTRACT = "0x9Eb6E2025B64f340691e424b7fe7022fFDE12438";
const ACCOUNT_V3_IMPL = "0x55266d75D1a14E4572138116aF39863Ed6596E7F";

function usage() {
  console.log(`Usage:
  node src/agent-tools/operator-inbox.mjs --token <tokenId> [--out <dir>] [--json]
  node src/agent-tools/operator-inbox.mjs --operator <0xWallet> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/operator-inbox.mjs --recent <N> [--out <dir>] [--json]
  node src/agent-tools/operator-inbox.mjs --watchlist [--out <dir>] [--json]

Builds an offline action inbox with JSON, Markdown, HTML, CSV, and a safe command
packet. No RPC. No API calls. No signing. No broadcasts.`);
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

function buildInbox(agents, cards, tbaMap, watchHistory, sources, selectorLabel) {
  const items = agents.map(agent => buildItem(agent, cards, tbaMap, watchHistory));
  const tickets = items.flatMap(item => item.tickets).sort(ticketSort);
  const summary = {
    selector: selectorLabel,
    agents: items.length,
    tickets: tickets.length,
    critical: tickets.filter(t => t.priority === "critical").length,
    high: tickets.filter(t => t.priority === "high").length,
    medium: tickets.filter(t => t.priority === "medium").length,
    low: tickets.filter(t => t.priority === "low").length,
    generatedAt: new Date().toISOString(),
    mode: "offline-no-rpc-no-signing",
  };
  return { summary, sources, agents: items, tickets, safety: safetyContract() };
}

function buildItem(agent, cards, tbaMap, watchHistory) {
  const tokenId = String(agent.tokenId);
  const card = cards.get(tokenId) || null;
  const tbaSnapshot = tbaMap.byToken.get(tokenId) || null;
  const history = watchHistory.get(tokenId) || [];
  const checks = {
    awakened: Boolean(agent.agentId || card?.agentId),
    personaCached: Boolean(card),
    watched: history.length > 0,
    stableOwner: ownerChange(history) === null,
    tbaL1Deployed: Boolean(tbaSnapshot?.deployedL1 ?? tbaSnapshot?.tbaDeployedL1),
    tbaBaseDeployed: Boolean(tbaSnapshot?.deployedBase ?? tbaSnapshot?.tbaDeployedBase),
    funded: Number(tbaSnapshot?.l1Eth || 0) > 0 || Number(tbaSnapshot?.baseEth || 0) > 0,
    toolPassBonded: Number(tbaSnapshot?.toolPassCount || 0) > 0,
  };
  const base = {
    tokenId,
    agentId: String(agent.agentId || card?.agentId || ""),
    name: agent.name || card?.name || `Normie #${tokenId}`,
    type: agent.type || card?.type || "unknown",
    operator: (agent.registeredBy || card?.registeredBy || "").toLowerCase(),
    registeredAt: agent.registeredAt || card?.registeredAt || null,
    tba: tbaSnapshot?.tba || tbaFor(tokenId),
    tagline: card?.tagline || "",
    checks,
    watchHistory: history.slice(-5),
    ownerChange: ownerChange(history),
  };
  return { ...base, tickets: ticketsFor(base) };
}

function ownerChange(history) {
  if (history.length < 2) return null;
  const last = history.at(-1);
  const prev = [...history].reverse().find(row => row.owner && row.owner !== last.owner);
  if (!prev || !last?.owner) return null;
  return { from: prev.owner, to: last.owner, previousSnapshot: prev.file, latestSnapshot: last.file };
}

function ticketsFor(agent) {
  const tickets = [];
  const add = (kind, priority, title, why, command, evidence, blocked = []) => tickets.push({
    id: `${agent.tokenId}-${kind}`,
    tokenId: agent.tokenId,
    name: agent.name,
    priority,
    kind,
    title,
    why,
    command,
    evidence,
    blockedActions: blocked,
    mode: "local-or-dry-run",
  });

  if (agent.ownerChange) {
    add("owner-review", "critical", "Review changed owner before delegation", "Watch history shows the owner changed. Do not delegate or fund from stale assumptions.", `node src/agent-tools/watchlist.mjs check --json`, `owner ${short(agent.ownerChange.from)} to ${short(agent.ownerChange.to)} between ${agent.ownerChange.previousSnapshot} and ${agent.ownerChange.latestSnapshot}`, ["funding", "Tool Pass bonding", "public posting"]);
  }
  if (!agent.checks.personaCached) {
    add("cache-persona", "high", "Cache official agent card", "Persona, system prompt, and handoff copy are missing from local files.", `python3 src/agent-tools/profile.py ${agent.tokenId}`, "missing data/agent-cards entry", ["persona outreach", "agent handoff"]);
  }
  if (!agent.checks.watched) {
    add("start-watch", "high", "Add Normie to watchlist", "Future operator actions need a baseline before changes can be detected.", `node src/agent-tools/watchlist.mjs add ${agent.tokenId}`, "no local watch snapshots for token", []);
  }
  if (!agent.checks.tbaL1Deployed) {
    add("plan-l1-tba", "medium", "Plan L1 token-bound account deployment", "The L1 account path is not deployed in the latest local TBA census.", `node src/agent-tools/tba-deployer.mjs ${agent.tokenId} --chain mainnet`, "latest TBA census reports deployedL1=false or missing", ["funding undeployed account", "live deployment"]);
  }
  if (!agent.checks.tbaBaseDeployed) {
    add("plan-base-tba", "medium", "Plan Base token-bound account deployment", "The Base account path is not deployed in the latest local TBA census.", `node src/agent-tools/tba-deployer.mjs ${agent.tokenId} --chain base`, "latest TBA census reports deployedBase=false or missing", ["Base post", "Base funding", "live deployment"]);
  }
  if (!agent.checks.funded) {
    add("estimate-funding", "medium", "Estimate activation funding gaps", "The latest local TBA census shows no ETH on either account path.", `node src/agent-tools/activation-planner.mjs ${agent.tokenId}`, "l1Eth=0 and baseEth=0 or no TBA census row", ["transfers", "swaps", "claims"]);
  }
  if (!agent.checks.toolPassBonded) {
    add("check-toolpass", "medium", "Check Tool Pass entitlement path", "Premium endpoint access must deny until a Tool Pass bond is verified.", `node src/agent-tools/toolpass-endpoint-authorizer.mjs --selftest`, "toolPassCount=0 or no TBA census row", ["premium endpoint allow", "irreversible bond"]);
  }
  add("handoff-packet", "low", "Generate agent handoff packet", "The owner can give another agent bounded context after the safety baseline is prepared.", `node src/agent-tools/agent-brief.mjs ${agent.tokenId}`, `identity ${agent.agentId || "unknown"}, TBA ${short(agent.tba)}`, ["autonomous live actions"]);
  return tickets;
}

function ticketSort(a, b) {
  const rank = { critical: 0, high: 1, medium: 2, low: 3 };
  return (rank[a.priority] - rank[b.priority]) || Number(a.tokenId) - Number(b.tokenId) || a.id.localeCompare(b.id);
}

function safetyContract() {
  return [
    "No private keys, wallet.env, local signing, live flags, broadcasts, token transfers, swaps, or claims.",
    "Every command in this inbox is local, read-only, or dry-run planning unless a human operator separately approves execution.",
    "A missing local snapshot is a warning, not permission to infer live state.",
    "Premium endpoint access must deny until Tool Pass bonding is verified from current state.",
  ];
}

function selectorLabel(opts) {
  if (opts.token !== null) return `token-${opts.token}`;
  if (opts.operator) return `operator-${opts.operator}`;
  if (opts.watchlist) return "watchlist";
  return `recent-${opts.recent}`;
}

function slugFor(label) {
  return label.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase();
}

function renderMarkdown(inbox) {
  const lines = [];
  lines.push(`# Normies Operator Inbox`);
  lines.push("");
  lines.push(`Generated: ${inbox.summary.generatedAt}`);
  lines.push(`Selector: ${inbox.summary.selector}`);
  lines.push(`Mode: ${inbox.summary.mode}`);
  lines.push(`Sources: census=${inbox.sources.censusFile || "missing"}, tba=${inbox.sources.tbaFile || "missing"}, cards=${inbox.sources.cardCount}, watchSnapshots=${inbox.sources.watchSnapshotCount}`);
  lines.push("");
  lines.push(`## Summary`);
  lines.push("");
  lines.push(`- Agents reviewed: ${inbox.summary.agents}`);
  lines.push(`- Tickets: ${inbox.summary.tickets}`);
  lines.push(`- Critical: ${inbox.summary.critical}`);
  lines.push(`- High: ${inbox.summary.high}`);
  lines.push(`- Medium: ${inbox.summary.medium}`);
  lines.push(`- Low: ${inbox.summary.low}`);
  lines.push("");
  lines.push(`## Safety contract`);
  lines.push("");
  for (const rule of inbox.safety) lines.push(`- ${rule}`);
  lines.push("");
  lines.push(`## Tickets`);
  lines.push("");
  for (const ticket of inbox.tickets) {
    lines.push(`### ${ticket.priority.toUpperCase()} ${ticket.title} for #${ticket.tokenId}`);
    lines.push("");
    lines.push(`- Ticket: ${ticket.id}`);
    lines.push(`- Why: ${ticket.why}`);
    lines.push(`- Evidence: ${ticket.evidence}`);
    lines.push(`- Safe command: ${ticket.command}`);
    if (ticket.blockedActions.length) lines.push(`- Blocked actions: ${ticket.blockedActions.join(", ")}`);
    lines.push("");
  }
  lines.push(`## Agents reviewed`);
  lines.push("");
  for (const agent of inbox.agents) {
    lines.push(`- #${agent.tokenId} ${agent.name} (${agent.type}) agentId=${agent.agentId || "unknown"} operator=${short(agent.operator)} tba=${short(agent.tba)} tickets=${agent.tickets.length}`);
  }
  lines.push("");
  return lines.join("\n");
}

function renderCommands(inbox) {
  const commands = ["# Safe command packet generated by operator-inbox.mjs", "# Review before running. Commands are local, read-only, or dry-run by design.", "set -euo pipefail", ""];
  const seen = new Set();
  for (const ticket of inbox.tickets) {
    if (seen.has(ticket.command)) continue;
    seen.add(ticket.command);
    commands.push(`# ${ticket.priority} ${ticket.id}: ${ticket.title}`);
    commands.push(ticket.command);
    commands.push("");
  }
  return commands.join("\n");
}

function renderCsv(inbox) {
  const header = ["ticket_id", "priority", "token_id", "name", "kind", "title", "command", "evidence"];
  const rows = inbox.tickets.map(t => [t.id, t.priority, t.tokenId, t.name, t.kind, t.title, t.command, t.evidence]);
  return [header, ...rows].map(row => row.map(csvCell).join(",")).join("\n") + "\n";
}

function csvCell(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

function renderHtml(inbox) {
  const ticketRows = inbox.tickets.map(t => `<tr><td><span class="pill ${t.priority}">${escapeHtml(t.priority)}</span></td><td>#${escapeHtml(t.tokenId)}</td><td>${escapeHtml(t.title)}</td><td>${escapeHtml(t.command)}</td><td>${escapeHtml(t.evidence)}</td></tr>`).join("\n");
  const agentRows = inbox.agents.map(a => `<tr><td>#${escapeHtml(a.tokenId)}</td><td>${escapeHtml(a.name)}</td><td>${escapeHtml(a.type)}</td><td>${escapeHtml(short(a.operator))}</td><td>${escapeHtml(short(a.tba))}</td><td>${a.tickets.length}</td></tr>`).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Normies Operator Inbox</title>
<style>
:root { color-scheme: dark; --bg:#111; --panel:#1b1b1b; --text:#e8e3d8; --muted:#a9a094; --line:#333; --critical:#d36b6b; --high:#d79b55; --medium:#c8bd62; --low:#7ea384; }
body { margin:0; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; background:var(--bg); color:var(--text); }
main { max-width:1180px; margin:0 auto; padding:32px 20px 48px; }
h1 { font-size:28px; margin:0 0 8px; }
.meta, .safety { color:var(--muted); line-height:1.55; }
.grid { display:grid; grid-template-columns: repeat(4, minmax(0,1fr)); gap:12px; margin:24px 0; }
.card { background:var(--panel); border:1px solid var(--line); padding:16px; border-radius:10px; }
.card strong { display:block; font-size:26px; }
table { width:100%; border-collapse: collapse; margin:16px 0 32px; background:var(--panel); }
th, td { text-align:left; vertical-align:top; border-bottom:1px solid var(--line); padding:10px; font-size:13px; }
th { color:var(--muted); }
.pill { border:1px solid currentColor; border-radius:999px; padding:2px 8px; }
.critical { color:var(--critical); } .high { color:var(--high); } .medium { color:var(--medium); } .low { color:var(--low); }
code { color:#ddd; }
@media (max-width: 800px) { .grid { grid-template-columns:1fr 1fr; } table { display:block; overflow:auto; } }
</style>
</head>
<body><main>
<h1>Normies Operator Inbox</h1>
<div class="meta">Generated ${escapeHtml(inbox.summary.generatedAt)} for ${escapeHtml(inbox.summary.selector)}. Offline only. No RPC, no signing, no broadcasts.</div>
<div class="grid">
<div class="card"><strong>${inbox.summary.agents}</strong><span>agents</span></div>
<div class="card"><strong>${inbox.summary.tickets}</strong><span>tickets</span></div>
<div class="card"><strong>${inbox.summary.critical + inbox.summary.high}</strong><span>urgent</span></div>
<div class="card"><strong>${inbox.summary.medium}</strong><span>planning</span></div>
</div>
<section class="safety"><h2>Safety contract</h2><ul>${inbox.safety.map(rule => `<li>${escapeHtml(rule)}</li>`).join("")}</ul></section>
<h2>Tickets</h2>
<table><thead><tr><th>Priority</th><th>Token</th><th>Title</th><th>Safe command</th><th>Evidence</th></tr></thead><tbody>${ticketRows}</tbody></table>
<h2>Agents reviewed</h2>
<table><thead><tr><th>Token</th><th>Name</th><th>Type</th><th>Operator</th><th>TBA</th><th>Tickets</th></tr></thead><tbody>${agentRows}</tbody></table>
</main></body></html>
`;
}

function escapeHtml(v) {
  return String(v ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function short(v) {
  const s = String(v || "");
  if (!s || s === "unknown") return "unknown";
  return s.length > 14 ? `${s.slice(0, 6)}...${s.slice(-4)}` : s;
}

function writeOutputs(inbox, outRoot) {
  const dir = path.join(outRoot, slugFor(inbox.summary.selector));
  fs.mkdirSync(dir, { recursive: true });
  const files = {
    json: path.join(dir, "operator-inbox.json"),
    markdown: path.join(dir, "operator-inbox.md"),
    html: path.join(dir, "index.html"),
    csv: path.join(dir, "tickets.csv"),
    commands: path.join(dir, "safe-commands.sh"),
  };
  fs.writeFileSync(files.json, JSON.stringify(inbox, null, 2) + "\n");
  fs.writeFileSync(files.markdown, renderMarkdown(inbox));
  fs.writeFileSync(files.html, renderHtml(inbox));
  fs.writeFileSync(files.csv, renderCsv(inbox));
  fs.writeFileSync(files.commands, renderCommands(inbox));
  fs.chmodSync(files.commands, 0o755);
  return { dir, files };
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }

    const census = loadLatestJson(CENSUS_DIR, "census");
    const allAgents = census.data?.agents || [];
    const selected = selectAgents(allAgents, opts);
    if (!selected.length) throw new Error(`No agents matched selector ${selectorLabel(opts)}`);

    const cards = loadCards();
    const tbaMap = loadTbaMap();
    const watchHistory = loadWatchHistory();
    const watchSnapshotCount = fs.existsSync(WATCHLIST_SNAPSHOT_DIR) ? fs.readdirSync(WATCHLIST_SNAPSHOT_DIR).filter(f => f.endsWith(".json")).length : 0;
    const sources = { censusFile: census.file, tbaFile: tbaMap.file, cardCount: cards.size, watchSnapshotCount };
    const inbox = buildInbox(selected, cards, tbaMap, watchHistory, sources, selectorLabel(opts));
    const written = writeOutputs(inbox, opts.out);
    inbox.output = { dir: written.dir, files: written.files };
    fs.writeFileSync(written.files.json, JSON.stringify(inbox, null, 2) + "\n");

    if (opts.json) {
      console.log(JSON.stringify({ ok: true, outputDir: written.dir, summary: inbox.summary, topTickets: inbox.tickets.slice(0, 5) }, null, 2));
    } else {
      console.log(`Operator inbox written: ${written.dir}`);
      console.log(`Agents reviewed: ${inbox.summary.agents}`);
      console.log(`Tickets: ${inbox.summary.tickets} critical=${inbox.summary.critical} high=${inbox.summary.high} medium=${inbox.summary.medium} low=${inbox.summary.low}`);
      for (const ticket of inbox.tickets.slice(0, 5)) {
        console.log(`- [${ticket.priority}] #${ticket.tokenId} ${ticket.title}: ${ticket.command}`);
      }
    }
  } catch (err) {
    console.error(`operator-inbox: ${err.message}`);
    process.exitCode = 1;
  }
}

main();
