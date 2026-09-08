#!/usr/bin/env node
/**
 * daily-brief.mjs - Offline daily operations brief for Normie owners and agents.
 *
 * Builds a local, rerunnable briefing packet for a token, operator, watchlist, or
 * recent awakened Normies. It combines the latest local census, prior census,
 * cached agent cards, TBA census snapshots, watchlist membership, and generated
 * artifact coverage into a day-plan: what changed, what is known, what is still
 * unsafe or missing, and which exact local commands to run next.
 *
 * It never uses RPC, APIs, private keys, signing, broadcasts, token transfers, or
 * live social actions. Generated commands are local read/report commands only.
 *
 * Usage:
 *   node src/agent-tools/daily-brief.mjs --token 8511
 *   node src/agent-tools/daily-brief.mjs --recent 5 --json
 *   node src/agent-tools/daily-brief.mjs --operator 0x... --limit 12
 *   node src/agent-tools/daily-brief.mjs --watchlist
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
const DEFAULT_OUT = path.join(DATA_DIR, "daily-briefs");
const MAX_TOKEN = 9999;

const GENERATED_PACKET_KINDS = [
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
  "activation-audits",
];

const LOCAL_TOOL_COMMANDS = {
  dossier: token => `node src/agent-tools/normie-dossier.mjs ${token}`,
  readiness: token => `node src/agent-tools/readiness-check.mjs ${token}`,
  ownerKit: token => `node src/agent-tools/owner-kit.mjs --token ${token}`,
  shareCard: token => `node src/agent-tools/share-card.mjs --token ${token}`,
  missionPack: token => `node src/agent-tools/mission-pack.mjs --token ${token}`,
  starter: token => `node src/agent-tools/starter-workflow.mjs --token ${token} --goal owner`,
  auditLatest: () => `node src/agent-tools/activation-audit.mjs --latest`,
  artifactIndex: token => `node src/agent-tools/artifact-index.mjs --token ${token}`,
};

const HARD_BOUNDARIES = [
  "No RPC or API calls are performed by daily-brief.mjs.",
  "No secret material, signer files, local signing, swaps, transfers, claims, or broadcasts.",
  "Generated commands are local review/report commands only; live action remains operator-gated.",
  "Public copy needs the external content gate before posting anywhere.",
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/daily-brief.mjs --token <tokenId> [--out <dir>] [--json]
  node src/agent-tools/daily-brief.mjs --recent <N> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/daily-brief.mjs --operator <0xWallet> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/daily-brief.mjs --watchlist [--limit N] [--out <dir>] [--json]

Builds an offline daily operations brief with changes, evidence coverage, safe
next commands, CSV tasks, JSON state, Markdown, and HTML. No RPC. No API calls.
No signing. No broadcasts.`);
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

function readText(file, maxBytes = 250000) {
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
    const matches = sorted.filter(r => (r.registeredBy || "").toLowerCase() === opts.operator).slice(0, opts.limit);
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

function isoFromMaybeUnix(v) {
  const n = Number(v);
  if (Number.isFinite(n) && n > 0) {
    const ms = n < 10_000_000_000 ? n * 1000 : n;
    return new Date(ms).toISOString();
  }
  return null;
}

function shortAddress(addr) {
  const s = String(addr || "");
  return /^0x[a-fA-F0-9]{40}$/.test(s) ? `${s.slice(0, 6)}...${s.slice(-4)}` : s || "unknown";
}

function slugify(v) {
  return String(v || "brief").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120) || "brief";
}

function clean(v, max = 160) {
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
  walk(dir);
  return out;
}

function rel(file) {
  return path.relative(ROOT, file).replaceAll(path.sep, "/") || ".";
}

function artifactCoverageForToken(tokenId) {
  const coverage = [];
  const tokenRe = new RegExp(`(?:token-|normie-|#|\\b)${tokenId}(?:\\b|[-_.])`, "i");
  for (const kind of GENERATED_PACKET_KINDS) {
    const root = path.join(DATA_DIR, kind);
    if (!fs.existsSync(root)) continue;
    const files = walkFiles(root).filter(file => {
      if (tokenRe.test(path.basename(file)) || tokenRe.test(path.dirname(file))) return true;
      if (!/\.(json|md|csv|html|txt|sh)$/i.test(file)) return false;
      return tokenRe.test(readText(file, 50000));
    });
    if (!files.length) continue;
    files.sort();
    const newest = files.map(file => ({ file, mtime: fs.statSync(file).mtimeMs })).sort((a, b) => b.mtime - a.mtime)[0];
    coverage.push({ kind, fileCount: files.length, newest: rel(newest.file) });
  }
  return coverage.sort((a, b) => a.kind.localeCompare(b.kind));
}

function priorByToken(priorRows) {
  return new Map((priorRows || []).map(row => [String(row.tokenId), row]));
}

function movementFor(row, prior) {
  if (!prior) return { status: "new-in-latest-census", details: "not present in previous local census snapshot" };
  const changes = [];
  if (String(row.registeredBy || "").toLowerCase() !== String(prior.registeredBy || "").toLowerCase()) changes.push("operator changed");
  if (String(row.agentId || "") !== String(prior.agentId || "")) changes.push("agent id changed");
  if (String(row.type || "") !== String(prior.type || "")) changes.push("type changed");
  if (!changes.length) return { status: "unchanged", details: "same token, operator, agent id, and type in previous local census" };
  return { status: "changed", details: changes.join("; ") };
}

function readinessFromTba(tba) {
  if (!tba) return { score: 1, label: "awakened-only", gaps: ["scan TBA deployment/funding snapshot"] };
  const deployedL1 = Boolean(tba.deployedL1 ?? tba.tbaDeployedL1);
  const deployedBase = Boolean(tba.deployedBase ?? tba.tbaDeployedBase);
  const funded = Number(tba.l1Eth || 0) > 0 || Number(tba.baseEth || 0) > 0;
  const toolPass = Number(tba.toolPassCount || 0) > 0;
  const score = 1 + Number(deployedL1) + Number(deployedBase) + Number(funded) + Number(toolPass);
  const gaps = [];
  if (!deployedL1) gaps.push("L1 TBA deployment not proven locally");
  if (!deployedBase) gaps.push("Base TBA deployment not proven locally");
  if (!funded) gaps.push("funding not proven locally");
  if (!toolPass) gaps.push("Tool Pass bond not proven locally");
  const label = score >= 5 ? "handoff-ready-local" : score >= 3 ? "activation-in-progress" : "awakened-only";
  return { score, label, gaps };
}

function primaryNextVerb(row, card, readiness, coverage) {
  if (!card) return { verb: "prepare identity-safe workflow", command: `node src/agent-tools/starter-workflow.mjs --token ${row.tokenId} --goal builder`, reason: "persona card is not cached locally, so keep the next step offline and neutral" };
  if (readiness.gaps.length) return { verb: "rehearse activation", command: LOCAL_TOOL_COMMANDS.starter(row.tokenId), reason: readiness.gaps[0] };
  if (!coverage.some(c => c.kind === "share-cards")) return { verb: "prepare public-safe card", command: LOCAL_TOOL_COMMANDS.shareCard(row.tokenId), reason: "no local share-card packet found" };
  if (!coverage.some(c => c.kind === "mission-packs")) return { verb: "package agent mission", command: LOCAL_TOOL_COMMANDS.missionPack(row.tokenId), reason: "no mission-pack packet found" };
  return { verb: "audit handoff evidence", command: LOCAL_TOOL_COMMANDS.artifactIndex(row.tokenId), reason: "local packets exist and need a chooser" };
}

function buildBrief(selected, context, opts) {
  const { latest, previous, cards, tbaMap, watchTokens } = context;
  const previousMap = priorByToken(previous?.rows || []);
  const generatedAt = new Date().toISOString();
  const rows = selected.map(row => {
    const tokenId = String(row.tokenId);
    const card = cards.get(tokenId) || null;
    const readiness = readinessFromTba(tbaMap.byToken.get(tokenId));
    const coverage = artifactCoverageForToken(tokenId);
    const movement = movementFor(row, previousMap.get(tokenId));
    const next = primaryNextVerb(row, card, readiness, coverage);
    return {
      tokenId,
      agentId: String(row.agentId || ""),
      name: clean(row.name || card?.name || `Normie #${tokenId}`, 80),
      type: clean(row.type || card?.type || "unknown", 60),
      operator: String(row.registeredBy || card?.registeredBy || "").toLowerCase(),
      registeredAt: isoFromMaybeUnix(row.registeredAt),
      txHash: row.txHash || null,
      personaCached: Boolean(card),
      watchlisted: watchTokens.has(tokenId),
      readiness,
      movement,
      artifactCoverage: coverage,
      next,
      briefLine: `${row.name || `Normie #${tokenId}`} needs ${next.verb}: ${next.reason}.`,
    };
  });
  const summary = {
    selector: selectorLabel(opts),
    generatedAt,
    agents: rows.length,
    personaCached: rows.filter(r => r.personaCached).length,
    watchlisted: rows.filter(r => r.watchlisted).length,
    changedSincePreviousCensus: rows.filter(r => r.movement.status !== "unchanged").length,
    localPacketsFound: rows.reduce((sum, r) => sum + r.artifactCoverage.length, 0),
    sources: {
      latestCensus: latest.file,
      previousCensus: previous?.file || null,
      tbaCensus: tbaMap.file,
      watchlist: fs.existsSync(WATCHLIST_FILE) ? rel(WATCHLIST_FILE) : null,
    },
    boundaries: HARD_BOUNDARIES,
  };
  const tasks = rows.flatMap(r => taskRowsFor(r));
  const brief = { summary, agents: rows, tasks };
  brief.receipt = sha256(JSON.stringify(brief, null, 2));
  return brief;
}

function taskRowsFor(agent) {
  const base = [
    { tokenId: agent.tokenId, priority: "P0", task: agent.next.verb, command: agent.next.command, reason: agent.next.reason, boundary: "local-only" },
    { tokenId: agent.tokenId, priority: "P1", task: "open dossier", command: LOCAL_TOOL_COMMANDS.dossier(agent.tokenId), reason: "single-token context before owner action", boundary: "local-read" },
    { tokenId: agent.tokenId, priority: "P1", task: "check readiness", command: LOCAL_TOOL_COMMANDS.readiness(agent.tokenId), reason: "explicit gaps before funding or bonding", boundary: "read-only or dry-run" },
  ];
  if (agent.artifactCoverage.length) {
    base.push({ tokenId: agent.tokenId, priority: "P2", task: "catalog artifacts", command: LOCAL_TOOL_COMMANDS.artifactIndex(agent.tokenId), reason: `${agent.artifactCoverage.length} local packet kinds already exist`, boundary: "local-only" });
  } else {
    base.push({ tokenId: agent.tokenId, priority: "P2", task: "create owner kit", command: LOCAL_TOOL_COMMANDS.ownerKit(agent.tokenId), reason: "no local packet coverage detected", boundary: "local-only" });
  }
  return base;
}

function writeOutputs(brief, opts) {
  const slug = `${selectorSlug(opts)}-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  const outDir = path.join(opts.out, slug);
  fs.mkdirSync(outDir, { recursive: true });
  const jsonPath = path.join(outDir, "daily-brief.json");
  fs.writeFileSync(jsonPath, JSON.stringify(brief, null, 2));
  fs.writeFileSync(path.join(outDir, "daily-brief.md"), renderMarkdown(brief));
  fs.writeFileSync(path.join(outDir, "tasks.csv"), renderCsv(brief));
  fs.writeFileSync(path.join(outDir, "safe-commands.sh"), renderCommands(brief), { mode: 0o644 });
  fs.writeFileSync(path.join(outDir, "index.html"), renderHtml(brief));
  fs.writeFileSync(path.join(outDir, "state.json"), JSON.stringify({ generatedAt: brief.summary.generatedAt, selector: brief.summary.selector, receipt: brief.receipt, agents: brief.agents.map(a => ({ tokenId: a.tokenId, next: a.next, movement: a.movement })) }, null, 2));
  return { outDir, jsonPath };
}

function renderMarkdown(brief) {
  const lines = [];
  lines.push(`# Normies Daily Brief`);
  lines.push("");
  lines.push(`Generated: ${brief.summary.generatedAt}`);
  lines.push(`Selector: ${brief.summary.selector}`);
  lines.push(`Receipt: ${brief.receipt}`);
  lines.push("");
  lines.push(`## Summary`);
  lines.push("");
  lines.push(`- Agents: ${brief.summary.agents}`);
  lines.push(`- Persona cards cached: ${brief.summary.personaCached}`);
  lines.push(`- Watchlisted locally: ${brief.summary.watchlisted}`);
  lines.push(`- Changed since previous local census: ${brief.summary.changedSincePreviousCensus}`);
  lines.push(`- Local packet kinds found: ${brief.summary.localPacketsFound}`);
  lines.push(`- Latest census: ${brief.summary.sources.latestCensus}`);
  if (brief.summary.sources.previousCensus) lines.push(`- Previous census: ${brief.summary.sources.previousCensus}`);
  if (brief.summary.sources.tbaCensus) lines.push(`- TBA census: ${brief.summary.sources.tbaCensus}`);
  lines.push("");
  lines.push(`## Hard boundaries`);
  lines.push("");
  for (const boundary of brief.summary.boundaries) lines.push(`- ${boundary}`);
  lines.push("");
  lines.push(`## Agents`);
  lines.push("");
  for (const agent of brief.agents) {
    lines.push(`### ${agent.name} (#${agent.tokenId})`);
    lines.push("");
    lines.push(`- Type: ${agent.type}`);
    lines.push(`- Agent ID: ${agent.agentId || "unknown"}`);
    lines.push(`- Operator: ${shortAddress(agent.operator)}`);
    lines.push(`- Movement: ${agent.movement.status} (${agent.movement.details})`);
    lines.push(`- Readiness: ${agent.readiness.label} (${agent.readiness.score}/5 local checks)`);
    lines.push(`- Persona cached: ${agent.personaCached ? "yes" : "no"}`);
    lines.push(`- Watchlisted: ${agent.watchlisted ? "yes" : "no"}`);
    lines.push(`- Next verb: ${agent.next.verb}`);
    lines.push(`- Why: ${agent.next.reason}`);
    lines.push(`- Command: ${agent.next.command}`);
    if (agent.readiness.gaps.length) {
      lines.push(`- Readiness gaps:`);
      for (const gap of agent.readiness.gaps) lines.push(`  - ${gap}`);
    }
    if (agent.artifactCoverage.length) {
      lines.push(`- Local artifact coverage:`);
      for (const cov of agent.artifactCoverage) lines.push(`  - ${cov.kind}: ${cov.fileCount} files, newest ${cov.newest}`);
    }
    lines.push("");
  }
  lines.push(`## Task queue`);
  lines.push("");
  for (const task of brief.tasks) lines.push(`- ${task.priority} #${task.tokenId}: ${task.task} - ${task.command}`);
  lines.push("");
  return lines.join("\n");
}

function renderCsv(brief) {
  const rows = [["priority", "tokenId", "task", "command", "reason", "boundary"]];
  for (const task of brief.tasks) rows.push([task.priority, task.tokenId, task.task, task.command, task.reason, task.boundary]);
  return rows.map(row => row.map(csv).join(",")).join("\n") + "\n";
}

function renderCommands(brief) {
  const lines = ["#!/usr/bin/env bash", "set -euo pipefail", "", "# Generated by daily-brief.mjs. Local review commands only."];
  for (const task of brief.tasks.filter(t => t.priority === "P0")) lines.push(task.command);
  lines.push("");
  return lines.join("\n");
}

function renderHtml(brief) {
  const cards = brief.agents.map(agent => `
    <article class="card">
      <h2>${esc(agent.name)} <span>#${esc(agent.tokenId)}</span></h2>
      <p class="muted">${esc(agent.type)} agent ${esc(agent.agentId)} operated by ${esc(shortAddress(agent.operator))}</p>
      <div class="grid">
        <div><strong>Movement</strong><br>${esc(agent.movement.status)}</div>
        <div><strong>Readiness</strong><br>${esc(agent.readiness.label)} ${agent.readiness.score}/5</div>
        <div><strong>Persona</strong><br>${agent.personaCached ? "cached" : "missing"}</div>
        <div><strong>Packets</strong><br>${agent.artifactCoverage.length}</div>
      </div>
      <h3>Next safe verb</h3>
      <p>${esc(agent.next.verb)}: ${esc(agent.next.reason)}</p>
      <code>${esc(agent.next.command)}</code>
      <h3>Gaps</h3>
      <ul>${agent.readiness.gaps.map(g => `<li>${esc(g)}</li>`).join("") || "<li>No local readiness gap from TBA snapshot.</li>"}</ul>
    </article>`).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Normies Daily Brief</title>
  <style>
    :root { color-scheme: dark; font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #111; color: #eee; }
    body { margin: 0; padding: 32px; background: #111; }
    main { max-width: 1120px; margin: 0 auto; }
    header, .card { border: 1px solid #333; background: #181818; border-radius: 14px; padding: 20px; margin-bottom: 18px; }
    h1, h2, h3 { margin-top: 0; letter-spacing: -0.02em; }
    h2 span { color: #999; font-weight: 500; }
    .muted { color: #aaa; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; margin: 14px 0; }
    .grid div { background: #202020; border: 1px solid #333; border-radius: 10px; padding: 12px; }
    code { display: block; white-space: pre-wrap; padding: 10px; background: #0d0d0d; border: 1px solid #2a2a2a; border-radius: 8px; color: #ddd; }
  </style>
</head>
<body>
<main>
  <header>
    <h1>Normies Daily Brief</h1>
    <p class="muted">${esc(brief.summary.selector)} | ${esc(brief.summary.generatedAt)}</p>
    <p>${brief.summary.agents} agents, ${brief.summary.personaCached} persona cards, ${brief.summary.changedSincePreviousCensus} changed since previous local census.</p>
    <code>receipt ${esc(brief.receipt)}</code>
  </header>
  ${cards}
</main>
</body>
</html>`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }
  const censusFiles = latestJsonFiles(CENSUS_DIR, 2);
  if (!censusFiles.length) throw new Error(`Missing census snapshots in ${CENSUS_DIR}`);
  const latest = censusFiles.at(-1);
  const previous = censusFiles.length > 1 ? censusFiles.at(-2) : null;
  const latestRows = censusRows(latest.data);
  const previousRows = previous ? censusRows(previous.data) : [];
  const cards = loadCards();
  const tbaMap = loadTbaMap();
  const watchTokens = new Set(loadWatchlistTokens());
  const selected = selectRows(latestRows, opts);
  const brief = buildBrief(selected, { latest: { ...latest, rows: latestRows }, previous: previous ? { ...previous, rows: previousRows } : null, cards, tbaMap, watchTokens }, opts);
  const receipt = writeOutputs(brief, opts);
  const output = { ok: true, outDir: rel(receipt.outDir), agents: brief.summary.agents, personaCached: brief.summary.personaCached, changedSincePreviousCensus: brief.summary.changedSincePreviousCensus, receipt: brief.receipt };
  if (opts.json) console.log(JSON.stringify(output, null, 2));
  else {
    console.log(`Daily brief written: ${output.outDir}`);
    console.log(`Agents: ${output.agents}`);
    console.log(`Persona cached: ${output.personaCached}`);
    console.log(`Changed since previous local census: ${output.changedSincePreviousCensus}`);
    console.log(`Receipt: ${output.receipt}`);
  }
}

try {
  main();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
