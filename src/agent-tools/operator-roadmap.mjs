#!/usr/bin/env node
/**
 * operator-roadmap.mjs - Offline sprint planner for Normie operators.
 *
 * Turns local census snapshots, cached agent cards, TBA census state, and
 * optional watchlist state into a portable activation roadmap. No RPC, API
 * calls, signing, broadcasts, or live transaction flags.
 *
 * Usage:
 *   node src/agent-tools/operator-roadmap.mjs --operator 0x... --limit 12
 *   node src/agent-tools/operator-roadmap.mjs --recent 8 --json
 *   node src/agent-tools/operator-roadmap.mjs --watchlist --days 14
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
const DEFAULT_OUT = path.join(ROOT, "data", "operator-roadmaps");
const NORMIES_CONTRACT = "0x9Eb6E2025B64f340691e424b7fe7022fFDE12438";
const ACCOUNT_V3_IMPL = "0x55266d75D1a14E4572138116aF39863Ed6596E7F";

function usage() {
  console.log(`Usage:
  node src/agent-tools/operator-roadmap.mjs --operator <0xWallet> [--limit N] [--days N] [--out <dir>] [--json]
  node src/agent-tools/operator-roadmap.mjs --recent <N> [--days N] [--out <dir>] [--json]
  node src/agent-tools/operator-roadmap.mjs --watchlist [--limit N] [--days N] [--out <dir>] [--json]

Builds an offline activation roadmap with phased tickets, daily checklists,
CSV export, safe command packet, JSON manifest, and HTML board. No RPC. No API
calls. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { operator: null, recent: null, watchlist: false, limit: 12, days: 14, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--operator") opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === "--recent") opts.recent = parsePositiveInt(requireValue(argv, ++i, a), "--recent", 100);
    else if (a === "--watchlist") opts.watchlist = true;
    else if (a === "--limit") opts.limit = parsePositiveInt(requireValue(argv, ++i, a), "--limit", 100);
    else if (a === "--days") opts.days = parsePositiveInt(requireValue(argv, ++i, a), "--days", 60);
    else if (a === "--out") opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [Boolean(opts.operator), opts.recent !== null, opts.watchlist].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error("Choose exactly one selector: --operator, --recent, or --watchlist");
  if (opts.operator && !/^0x[a-f0-9]{40}$/.test(opts.operator)) throw new Error("--operator must be a full EVM address");
  return opts;
}

function requireValue(argv, idx, flag) {
  const v = argv[idx];
  if (!v || v.startsWith("--")) throw new Error(`${flag} requires a value`);
  return v;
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
    if (!card) continue;
    const tokenId = String(card.tokenId ?? file.replace(/\.json$/, ""));
    cards.set(tokenId, card);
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

function censusRows(snapshot) {
  const rows = snapshot?.agents || snapshot?.tokens || snapshot?.results || [];
  if (!Array.isArray(rows) || !rows.length) throw new Error("Latest census snapshot has no agents array");
  return rows;
}

function selectAgents(rows, opts) {
  const sorted = rows.filter(r => r.tokenId).sort((a, b) => Number(b.agentId || 0) - Number(a.agentId || 0));
  if (opts.operator) return sorted.filter(a => (a.registeredBy || "").toLowerCase() === opts.operator).slice(0, opts.limit);
  if (opts.watchlist) {
    const wanted = new Set(loadWatchlistTokens());
    return sorted.filter(a => wanted.has(String(a.tokenId))).slice(0, opts.limit);
  }
  return sorted.slice(0, opts.recent);
}

function selectorLabel(opts) {
  if (opts.operator) return `operator-${opts.operator.slice(2, 10)}`;
  if (opts.watchlist) return "watchlist";
  return `recent-${opts.recent}`;
}

function tbaFor(tokenId) {
  return computeTBA(ACCOUNT_V3_IMPL, 1, NORMIES_CONTRACT, BigInt(tokenId), 0n);
}

function normalizeAgent(row, cards, tbaMap) {
  const tokenId = String(row.tokenId);
  const card = cards.get(tokenId) || null;
  const tba = tbaMap.byToken.get(tokenId) || null;
  const traits = card?.traits?.attributes || card?.attributes || {};
  const checks = {
    awakened: Boolean(row.agentId || card?.agentId),
    personaCached: Boolean(card),
    tbaL1Deployed: Boolean(tba?.deployedL1 ?? tba?.tbaDeployedL1),
    tbaBaseDeployed: Boolean(tba?.deployedBase ?? tba?.tbaDeployedBase),
    funded: Number(tba?.l1Eth || 0) > 0 || Number(tba?.baseEth || 0) > 0,
    toolPassBonded: Number(tba?.toolPassCount || 0) > 0,
  };
  const missing = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
  const safeScore = Object.values(checks).filter(Boolean).length;
  const phase = roadmapPhase(checks);
  return {
    tokenId,
    agentId: String(row.agentId || card?.agentId || ""),
    name: row.name || card?.name || `Normie #${tokenId}`,
    type: row.type || card?.type || traits.Type || "unknown",
    operator: (row.registeredBy || card?.registeredBy || "").toLowerCase(),
    registeredAt: normalizeTime(row.registeredAt || card?.registeredAt),
    txHash: row.txHash || card?.txHash || null,
    tba: tba?.tba || tbaFor(tokenId),
    tagline: cleanText(card?.tagline || ""),
    traits,
    checks,
    missing,
    safeScore,
    phase,
    nextVerb: nextVerb(checks),
    risk: riskLabel(checks),
  };
}

function roadmapPhase(checks) {
  if (!checks.personaCached) return "profile-cache";
  if (!checks.tbaL1Deployed || !checks.tbaBaseDeployed) return "account-setup";
  if (!checks.funded) return "funding-plan";
  if (!checks.toolPassBonded) return "toolpass-review";
  return "conversation-ready";
}

function nextVerb(checks) {
  if (!checks.personaCached) return "cache persona card";
  if (!checks.tbaL1Deployed || !checks.tbaBaseDeployed) return "prepare TBA deployment dry run";
  if (!checks.funded) return "prepare funding gap review";
  if (!checks.toolPassBonded) return "review Tool Pass bond prerequisites";
  return "prepare conversation kit";
}

function riskLabel(checks) {
  if (!checks.awakened) return "not-awakened";
  if (!checks.personaCached) return "identity-thin";
  if (!checks.tbaL1Deployed || !checks.tbaBaseDeployed) return "account-missing";
  if (!checks.funded || !checks.toolPassBonded) return "owner-action-required";
  return "safe-to-coordinate";
}

function normalizeTime(v) {
  if (!v) return null;
  if (/^\d+$/.test(String(v))) return new Date(Number(v) * 1000).toISOString();
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
}

function cleanText(v) {
  return String(v || "").replace(/\s+/g, " ").trim();
}

function shortAddress(v) {
  return v ? `${v.slice(0, 6)}...${v.slice(-4)}` : "unknown";
}

function summarize(normies) {
  const phases = countBy(normies, n => n.phase);
  const risk = countBy(normies, n => n.risk);
  const operators = countBy(normies, n => n.operator || "unknown");
  const topOperator = Object.entries(operators).sort((a, b) => b[1] - a[1])[0] || ["unknown", 0];
  return {
    normies: normies.length,
    averageSafeScore: normies.length ? Number((normies.reduce((sum, n) => sum + n.safeScore, 0) / normies.length).toFixed(2)) : 0,
    phases,
    risk,
    topOperator: { address: topOperator[0], count: topOperator[1] },
  };
}

function countBy(rows, fn) {
  const out = {};
  for (const row of rows) out[fn(row)] = (out[fn(row)] || 0) + 1;
  return out;
}

function buildTickets(normies) {
  return normies.flatMap(n => ticketTemplates(n).map((ticket, idx) => ({
    id: `${n.tokenId}-${idx + 1}`,
    tokenId: n.tokenId,
    agent: n.name,
    phase: n.phase,
    risk: n.risk,
    priority: ticket.priority,
    title: ticket.title,
    command: ticket.command,
    doneWhen: ticket.doneWhen,
    safety: "offline or dry-run only; no signing, broadcasts, token movement, or live flags",
  })));
}

function ticketTemplates(n) {
  const base = [
    { priority: 1, title: `Open dossier for ${n.name}`, command: `node src/agent-tools/normie-dossier.mjs ${n.tokenId}`, doneWhen: "Dossier reviewed and missing prerequisites copied into owner notes." },
  ];
  if (!n.checks.personaCached) {
    base.push({ priority: 2, title: `Cache persona evidence for ${n.name}`, command: `python3 src/agent-tools/profile.py ${n.tokenId}`, doneWhen: "Local agent card exists before any voice or public-copy claim." });
  }
  if (!n.checks.tbaL1Deployed || !n.checks.tbaBaseDeployed) {
    base.push({ priority: 3, title: `Prepare account dry run for ${n.name}`, command: `node src/agent-tools/normie-activate.mjs ${n.tokenId} --step deploy-l1`, doneWhen: "Unsigned deployment calldata and owner signer boundary are reviewed." });
  }
  if (!n.checks.funded) {
    base.push({ priority: 4, title: `Estimate funding gap for ${n.name}`, command: `node src/agent-tools/activation-planner.mjs ${n.tokenId}`, doneWhen: "Owner knows required ETH and can decide outside this tool." });
  }
  if (!n.checks.toolPassBonded) {
    base.push({ priority: 5, title: `Review Tool Pass bond path for ${n.name}`, command: `node src/agent-tools/toolpass-bond.mjs ${n.tokenId}`, doneWhen: "Permanent bond warning and dry-run transfer payload are understood." });
  }
  base.push({ priority: 6, title: `Draft handoff material for ${n.name}`, command: `node src/agent-tools/agent-brief.mjs ${n.tokenId}`, doneWhen: "Agent context and safe first prompts are ready for a builder." });
  return base;
}

function buildCalendar(tickets, days) {
  const ordered = [...tickets].sort((a, b) => a.priority - b.priority || Number(a.tokenId) - Number(b.tokenId));
  const start = new Date();
  const calendar = Array.from({ length: days }, (_, i) => {
    const d = new Date(start);
    d.setUTCDate(start.getUTCDate() + i);
    return { day: i + 1, date: d.toISOString().slice(0, 10), tickets: [] };
  });
  ordered.forEach((ticket, idx) => calendar[idx % days].tickets.push(ticket.id));
  return calendar;
}

function buildRoadmap(normies, opts, sources) {
  const tickets = buildTickets(normies);
  const roadmap = {
    generatedAt: new Date().toISOString(),
    selector: selectorLabel(opts),
    mode: "offline-no-rpc-no-signing-no-broadcasts",
    summary: summarize(normies),
    sources,
    normies,
    tickets,
    calendar: buildCalendar(tickets, opts.days),
    safety: [
      "This roadmap never submits transactions or signs messages.",
      "Any funding, bonding, deployment, or posting step must stay dry-run until the Normie owner/operator signs elsewhere.",
      "Do not use legacy live flags, local private keys, wallet.env, or bypass environment variables.",
    ],
  };
  roadmap.receipt = sha256(JSON.stringify(roadmap, null, 2));
  return roadmap;
}

function writeOutputs(roadmap, opts) {
  const dir = path.join(path.resolve(opts.out), `${roadmap.selector}-${safeTimestamp(roadmap.generatedAt)}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "operator-roadmap.json"), JSON.stringify(roadmap, null, 2));
  fs.writeFileSync(path.join(dir, "operator-roadmap.md"), renderMarkdown(roadmap));
  fs.writeFileSync(path.join(dir, "tickets.csv"), renderCsv(roadmap.tickets));
  fs.writeFileSync(path.join(dir, "safe-commands.sh"), renderCommands(roadmap.tickets), { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "index.html"), renderHtml(roadmap));
  return dir;
}

function renderMarkdown(roadmap) {
  const lines = [];
  lines.push(`# Normie Operator Roadmap: ${roadmap.selector}`);
  lines.push("");
  lines.push(`Generated: ${roadmap.generatedAt}`);
  lines.push(`Mode: ${roadmap.mode}`);
  lines.push(`Receipt: ${roadmap.receipt}`);
  lines.push("");
  lines.push("## Summary");
  lines.push(`- Normies: ${roadmap.summary.normies}`);
  lines.push(`- Average safe score: ${roadmap.summary.averageSafeScore}/6`);
  lines.push(`- Top operator in selection: ${shortAddress(roadmap.summary.topOperator.address)} (${roadmap.summary.topOperator.count})`);
  lines.push(`- Phases: ${Object.entries(roadmap.summary.phases).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}`);
  lines.push("");
  lines.push("## Next safe verbs");
  for (const n of roadmap.normies) {
    lines.push(`- #${n.tokenId} ${n.name}: ${n.nextVerb} (${n.phase}, score ${n.safeScore}/6)`);
  }
  lines.push("");
  lines.push("## Tickets");
  for (const t of roadmap.tickets) {
    lines.push(`### ${t.id}: ${t.title}`);
    lines.push(`- Phase: ${t.phase}`);
    lines.push(`- Command: ${t.command}`);
    lines.push(`- Done when: ${t.doneWhen}`);
    lines.push(`- Safety: ${t.safety}`);
    lines.push("");
  }
  lines.push("## Calendar");
  for (const day of roadmap.calendar) {
    if (!day.tickets.length) continue;
    lines.push(`- Day ${day.day} (${day.date}): ${day.tickets.join(", ")}`);
  }
  lines.push("");
  lines.push("## Safety contract");
  for (const s of roadmap.safety) lines.push(`- ${s}`);
  return lines.join("\n") + "\n";
}

function renderCsv(tickets) {
  const header = ["id", "tokenId", "agent", "phase", "risk", "priority", "title", "command", "doneWhen"];
  const rows = tickets.map(t => header.map(k => csv(t[k])).join(","));
  return [header.join(","), ...rows].join("\n") + "\n";
}

function csv(v) {
  return `"${String(v ?? "").replace(/"/g, '""')}"`;
}

function renderCommands(tickets) {
  const lines = ["#!/usr/bin/env bash", "set -euo pipefail", "", "# Generated safe command packet. Review each line before running.", "# No live flags, no signing, no broadcasts.", ""];
  for (const t of tickets) lines.push(`# ${t.id}: ${t.title}`, t.command, "");
  return lines.join("\n");
}

function renderHtml(roadmap) {
  const cards = roadmap.normies.map(n => `<article><h2>#${escapeHtml(n.tokenId)} ${escapeHtml(n.name)}</h2><p>${escapeHtml(n.nextVerb)}</p><p>Phase: ${escapeHtml(n.phase)}. Score: ${n.safeScore}/6.</p><p>TBA: <code>${escapeHtml(n.tba)}</code></p></article>`).join("\n");
  const ticketRows = roadmap.tickets.map(t => `<tr><td>${escapeHtml(t.id)}</td><td>${escapeHtml(t.title)}</td><td>${escapeHtml(t.phase)}</td><td><code>${escapeHtml(t.command)}</code></td></tr>`).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Normie Operator Roadmap</title>
<style>
body{font-family:ui-sans-serif,system-ui,-apple-system,sans-serif;background:#101112;color:#e7e2d8;margin:0;padding:32px;line-height:1.5}main{max-width:1120px;margin:0 auto}.meta,.safety{color:#b7afa2}section{margin:28px 0}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px}article,table{background:#18191b;border:1px solid #33302a;border-radius:14px;padding:16px}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #33302a;padding:10px;text-align:left;vertical-align:top}code{color:#d8c99b;word-break:break-all}a{color:#d8c99b}
</style>
</head>
<body><main>
<h1>Normie Operator Roadmap</h1>
<p class="meta">${escapeHtml(roadmap.selector)} generated ${escapeHtml(roadmap.generatedAt)}. Receipt ${escapeHtml(roadmap.receipt)}.</p>
<section><h2>Summary</h2><p>${roadmap.summary.normies} Normies, average safe score ${roadmap.summary.averageSafeScore}/6.</p></section>
<section><h2>Normies</h2><div class="grid">${cards}</div></section>
<section><h2>Tickets</h2><table><thead><tr><th>ID</th><th>Title</th><th>Phase</th><th>Command</th></tr></thead><tbody>${ticketRows}</tbody></table></section>
<section class="safety"><h2>Safety</h2><ul>${roadmap.safety.map(s => `<li>${escapeHtml(s)}</li>`).join("")}</ul></section>
</main></body></html>\n`;
}

function escapeHtml(v) {
  return String(v ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function safeTimestamp(iso) {
  return iso.replace(/[:.]/g, "-");
}

function sha256(v) {
  return createHash("sha256").update(v).digest("hex");
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }
  const census = loadLatestJson(CENSUS_DIR, "census");
  const cards = loadCards();
  const tbaMap = loadTbaMap();
  const selected = selectAgents(censusRows(census.data), opts);
  if (!selected.length) throw new Error("Selector matched no Normies in the latest local census snapshot");
  const normies = selected.map(row => normalizeAgent(row, cards, tbaMap));
  const sources = { census: census.file, tbaCensus: tbaMap.file, agentCards: cards.size, watchlist: opts.watchlist ? WATCHLIST_FILE : null };
  const roadmap = buildRoadmap(normies, opts, sources);
  const outDir = writeOutputs(roadmap, opts);
  const result = { outDir: path.relative(ROOT, outDir), receipt: roadmap.receipt, selector: roadmap.selector, normies: roadmap.summary.normies, tickets: roadmap.tickets.length, firstSafeVerb: roadmap.normies[0]?.nextVerb };
  if (opts.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(`Operator roadmap written: ${result.outDir}`);
    console.log(`Normies: ${result.normies}`);
    console.log(`Tickets: ${result.tickets}`);
    console.log(`First safe verb: ${result.firstSafeVerb}`);
    console.log(`Receipt: ${result.receipt}`);
  }
}

main().catch(err => { console.error(`Error: ${err.message}`); process.exit(1); });
