#!/usr/bin/env node
/**
 * decision-board.mjs - Build an offline Normies activation decision board.
 *
 * This is a no-network, no-signing product surface for owners and operators.
 * It turns local census, cached agent cards, TBA census snapshots, and watchlist
 * history into an HTML/Markdown/JSON board that answers: which Normie should I
 * inspect, profile, deploy, fund, bond, or watch next?
 *
 * Usage:
 *   node src/agent-tools/decision-board.mjs --operator 0x...
 *   node src/agent-tools/decision-board.mjs --token 7593
 *   node src/agent-tools/decision-board.mjs --recent 10 --out data/decision-boards/run
 *   node src/agent-tools/decision-board.mjs --watchlist --json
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
const DEFAULT_OUT = path.join(ROOT, "data", "decision-boards");
const NORMIES_CONTRACT = "0x9Eb6E2025B64f340691e424b7fe7022fFDE12438";
const ACCOUNT_V3_IMPL = "0x55266d75D1a14E4572138116aF39863Ed6596E7F";

function usage() {
  console.log(`Usage:
  node src/agent-tools/decision-board.mjs --operator <0xWallet> [--out <dir>] [--json]
  node src/agent-tools/decision-board.mjs --token <tokenId> [--out <dir>] [--json]
  node src/agent-tools/decision-board.mjs --recent <N> [--out <dir>] [--json]
  node src/agent-tools/decision-board.mjs --watchlist [--out <dir>] [--json]

Builds an offline activation decision board from local snapshots.
No RPC, no API calls, no signing, no on-chain writes.`);
}

function parseArgs(argv) {
  const opts = { operator: null, token: null, recent: null, watchlist: false, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--operator") opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === "--token") opts.token = String(parseInt(requireValue(argv, ++i, a), 10));
    else if (a === "--recent") opts.recent = parseInt(requireValue(argv, ++i, a), 10);
    else if (a === "--watchlist") opts.watchlist = true;
    else if (a === "--out") opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.operator, opts.token, Number.isFinite(opts.recent) ? opts.recent : null, opts.watchlist ? true : null].filter(v => v !== null);
  if (!opts.help && selectors.length !== 1) throw new Error("Choose exactly one selector: --operator, --token, --recent, or --watchlist");
  if (opts.operator && !/^0x[a-f0-9]{40}$/.test(opts.operator)) throw new Error("--operator must be a full EVM address");
  if (opts.token && (!/^\d+$/.test(opts.token) || Number(opts.token) < 0 || Number(opts.token) > 9999)) throw new Error("--token must be a Normies token id between 0 and 9999");
  if (opts.recent !== null && (!Number.isInteger(opts.recent) || opts.recent < 1 || opts.recent > 100)) throw new Error("--recent must be an integer from 1 to 100");
  return opts;
}

function requireValue(argv, idx, flag) {
  const v = argv[idx];
  if (!v || v.startsWith("--")) throw new Error(`${flag} requires a value`);
  return v;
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
  const file = files[files.length - 1];
  return { file, data: readJson(path.join(dir, file), {}) };
}

function loadCards() {
  const cards = new Map();
  if (!fs.existsSync(CARDS_DIR)) return cards;
  for (const file of fs.readdirSync(CARDS_DIR).filter(f => f.endsWith(".json"))) {
    const tokenId = file.replace(/\.json$/, "");
    const card = readJson(path.join(CARDS_DIR, file));
    if (card) cards.set(tokenId, card);
  }
  return cards;
}

function loadTbaMap() {
  const { file, data } = loadLatestJson(TBA_CENSUS_DIR, "TBA census", false);
  const byToken = new Map((data?.agents || []).map(a => [String(a.tokenId), a]));
  return { file, byToken };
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
      byToken.get(tokenId).push({ file, row });
    }
  }
  return byToken;
}

function selectAgents(allAgents, opts) {
  const sorted = [...allAgents].sort((a, b) => Number(b.agentId || 0) - Number(a.agentId || 0));
  if (opts.operator) return sorted.filter(a => (a.registeredBy || "").toLowerCase() === opts.operator);
  if (opts.token) return sorted.filter(a => String(a.tokenId) === opts.token);
  if (opts.watchlist) {
    const wanted = new Set(loadWatchlistTokens());
    return sorted.filter(a => wanted.has(String(a.tokenId)));
  }
  return sorted.slice(0, opts.recent);
}

function tbaFor(tokenId) {
  return computeTBA(ACCOUNT_V3_IMPL, 1, NORMIES_CONTRACT, BigInt(tokenId), 0n);
}

function enrich(agent, cards, tbaMap, watchHistory) {
  const tokenId = String(agent.tokenId);
  const card = cards.get(tokenId) || null;
  const tbaSnapshot = tbaMap.byToken.get(tokenId) || null;
  const tba = tbaSnapshot?.tba || tbaFor(tokenId);
  const deployedL1 = Boolean(tbaSnapshot?.deployedL1);
  const deployedBase = Boolean(tbaSnapshot?.deployedBase);
  const funded = Number(tbaSnapshot?.l1Eth || 0) > 0 || Number(tbaSnapshot?.baseEth || 0) > 0;
  const toolPassCount = Number(tbaSnapshot?.toolPassCount || 0);
  const cardCached = Boolean(card);
  const readinessChecks = {
    awakened: Boolean(agent.agentId),
    personaCached: cardCached,
    tbaL1: deployedL1,
    tbaBase: deployedBase,
    funded,
    toolPassBonded: toolPassCount > 0,
  };
  const score = Object.values(readinessChecks).filter(Boolean).length;
  const watchEntries = watchHistory.get(tokenId) || [];
  const actions = actionPlan({ tokenId, score, readinessChecks, cardCached, tba, watchEntries });
  return {
    tokenId,
    agentId: String(agent.agentId || ""),
    name: agent.name || card?.name || `Normie #${tokenId}`,
    type: agent.type || card?.type || "unknown",
    operator: (agent.registeredBy || "").toLowerCase(),
    registeredAt: agent.registeredAt || null,
    registeredDate: formatDate(agent.registeredAt),
    txHash: agent.txHash || null,
    tba,
    tagline: card?.tagline || null,
    traits: card?.personalityTraits || [],
    communicationStyle: card?.communicationStyle || null,
    readiness: { score, max: 6, checks: readinessChecks, tbaSnapshot: Boolean(tbaSnapshot) },
    watch: { snapshots: watchEntries.length, latestFile: watchEntries.at(-1)?.file || null },
    priority: priority(score, actions, watchEntries),
    nextAction: actions[0],
    actions,
  };
}

function actionPlan(ctx) {
  const actions = [];
  if (!ctx.readinessChecks.personaCached) actions.push({ verb: "profile", command: `python3 src/agent-tools/profile.py ${ctx.tokenId}`, reason: "cache the full persona card before outreach or identity work" });
  if (!ctx.readinessChecks.tbaL1) actions.push({ verb: "plan L1 TBA deploy", command: `node src/agent-tools/tba-deployer.mjs ${ctx.tokenId} --chain mainnet`, reason: "prepare unsigned createAccount calldata for owner review" });
  if (!ctx.readinessChecks.tbaBase) actions.push({ verb: "plan Base TBA deploy", command: `node src/agent-tools/tba-deployer.mjs ${ctx.tokenId} --chain base`, reason: "prepare unsigned Base account deployment before cross-chain execution" });
  if (!ctx.readinessChecks.funded) actions.push({ verb: "estimate activation funding", command: `node src/agent-tools/activation-planner.mjs ${ctx.tokenId}`, reason: "show cost and ordered dry-run steps before any owner action" });
  if (!ctx.readinessChecks.toolPassBonded) actions.push({ verb: "verify Tool Pass bond", command: `node src/agent-tools/toolpass-bond.mjs ${ctx.tokenId}`, reason: "check permanent bond state and dry-run transfer shape" });
  if (!ctx.watchEntries.length) actions.push({ verb: "add to watchlist", command: `node src/agent-tools/watchlist.mjs add ${ctx.tokenId}`, reason: "start local change tracking for ownership, funding, and persona state" });
  actions.push({ verb: "open dossier", command: `node src/agent-tools/normie-dossier.mjs ${ctx.tokenId}`, reason: "inspect the full identity and autonomy state" });
  return actions;
}

function priority(score, actions, watchEntries) {
  let value = (6 - score) * 10;
  if (actions[0]?.verb === "profile") value += 8;
  if (!watchEntries.length) value += 3;
  return value;
}

function summarize(rows, censusFile, tbaFile, opts) {
  const operators = new Set(rows.map(r => r.operator).filter(Boolean));
  const readyScores = rows.map(r => r.readiness.score);
  return {
    generatedAt: new Date().toISOString(),
    selector: selectorLabel(opts),
    censusFile,
    tbaCensusFile: tbaFile,
    count: rows.length,
    operators: operators.size,
    avgReadiness: rows.length ? Number((readyScores.reduce((a, b) => a + b, 0) / rows.length).toFixed(2)) : 0,
    needsProfile: rows.filter(r => !r.readiness.checks.personaCached).length,
    needsTba: rows.filter(r => !r.readiness.checks.tbaL1 || !r.readiness.checks.tbaBase).length,
    needsFunding: rows.filter(r => !r.readiness.checks.funded).length,
    needsToolPass: rows.filter(r => !r.readiness.checks.toolPassBonded).length,
    unwatched: rows.filter(r => !r.watch.snapshots).length,
  };
}

function selectorLabel(opts) {
  if (opts.operator) return `operator ${opts.operator}`;
  if (opts.token) return `token ${opts.token}`;
  if (opts.watchlist) return "watchlist";
  return `recent ${opts.recent}`;
}

function slugFor(opts, rows) {
  if (opts.operator) return `operator-${opts.operator.slice(0, 8)}-${opts.operator.slice(-4)}`;
  if (opts.token) return `normie-${opts.token}`;
  if (opts.watchlist) return "watchlist";
  return `recent-${rows.length}`;
}

function formatDate(ts) {
  if (!ts) return "unknown";
  const n = Number(ts);
  if (!Number.isFinite(n)) return "unknown";
  return new Date(n * 1000).toISOString().slice(0, 10);
}

function short(s) {
  if (!s || s.length < 12) return s || "unknown";
  return `${s.slice(0, 6)}...${s.slice(-4)}`;
}

function renderMarkdown(summary, rows) {
  const lines = [];
  lines.push("# Normies Decision Board");
  lines.push("");
  lines.push(`Generated: ${summary.generatedAt}`);
  lines.push(`Selector: ${summary.selector}`);
  lines.push(`Census: ${summary.censusFile}`);
  lines.push(`TBA census: ${summary.tbaCensusFile || "not available"}`);
  lines.push("");
  lines.push("## Board summary");
  lines.push("");
  lines.push(`- Normies: ${summary.count}`);
  lines.push(`- Operators: ${summary.operators}`);
  lines.push(`- Average readiness: ${summary.avgReadiness}/6`);
  lines.push(`- Need persona profile: ${summary.needsProfile}`);
  lines.push(`- Need TBA deployment: ${summary.needsTba}`);
  lines.push(`- Need funding plan: ${summary.needsFunding}`);
  lines.push(`- Need Tool Pass check: ${summary.needsToolPass}`);
  lines.push(`- Not yet watched locally: ${summary.unwatched}`);
  lines.push("");
  lines.push("## Ranked decisions");
  lines.push("");
  lines.push("| Rank | Token | Name | Operator | Ready | Watch snaps | Next verb | Command |");
  lines.push("|---:|---:|---|---|---:|---:|---|---|");
  rows.forEach((r, i) => {
    lines.push(`| ${i + 1} | #${r.tokenId} | ${escapeMd(r.name)} | ${short(r.operator)} | ${r.readiness.score}/${r.readiness.max} | ${r.watch.snapshots} | ${escapeMd(r.nextAction.verb)} | \`${escapeMd(r.nextAction.command)}\` |`);
  });
  lines.push("");
  lines.push("## Per-Normie action plans");
  for (const r of rows) {
    lines.push("");
    lines.push(`### #${r.tokenId} ${r.name}`);
    lines.push("");
    lines.push(`- Agent ID: ${r.agentId || "unknown"}`);
    lines.push(`- Type: ${r.type}`);
    lines.push(`- TBA: ${r.tba}`);
    lines.push(`- Readiness: ${r.readiness.score}/${r.readiness.max}`);
    if (r.tagline) lines.push(`- Tagline: ${r.tagline}`);
    lines.push("- Safe boundary: this board only recommends dry-run/read-only commands. It does not sign, transfer, awaken, bond, post, or submit.");
    lines.push("");
    r.actions.slice(0, 6).forEach((a, i) => {
      lines.push(`${i + 1}. **${a.verb}**: \`${a.command}\`  `);
      lines.push(`   - Why: ${a.reason}`);
    });
  }
  lines.push("");
  return lines.join("\n");
}

function renderHtml(summary, rows) {
  const cards = rows.map(r => `
    <article class="card">
      <div class="card-head">
        <div><span class="token">#${esc(r.tokenId)}</span><h2>${esc(r.name)}</h2></div>
        <span class="score">${r.readiness.score}/${r.readiness.max}</span>
      </div>
      <p class="muted">${esc(r.type)} · agent ${esc(r.agentId || "unknown")} · operator ${esc(short(r.operator))}</p>
      ${r.tagline ? `<p class="tagline">${esc(r.tagline)}</p>` : ""}
      <dl>
        <dt>TBA</dt><dd>${esc(r.tba)}</dd>
        <dt>Watch snapshots</dt><dd>${r.watch.snapshots}${r.watch.latestFile ? `, latest ${esc(r.watch.latestFile)}` : ""}</dd>
        <dt>Registered</dt><dd>${esc(r.registeredDate)}</dd>
      </dl>
      <h3>Next verb</h3>
      <p><strong>${esc(r.nextAction.verb)}</strong>: ${esc(r.nextAction.reason)}</p>
      <pre>${esc(r.nextAction.command)}</pre>
      <details><summary>Full action plan</summary><ol>${r.actions.map(a => `<li><strong>${esc(a.verb)}</strong><br><code>${esc(a.command)}</code><br><span>${esc(a.reason)}</span></li>`).join("")}</ol></details>
    </article>`).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Normies Decision Board</title>
<style>
:root { color-scheme: dark; --bg:#111; --panel:#1a1a1a; --panel2:#222; --fg:#e8e4dc; --muted:#a9a39a; --line:#333; --accent:#c9b896; }
* { box-sizing: border-box; }
body { margin: 0; font: 15px/1.45 ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif; background: var(--bg); color: var(--fg); }
main { max-width: 1180px; margin: 0 auto; padding: 32px 20px 56px; }
header { border-bottom: 1px solid var(--line); padding-bottom: 24px; margin-bottom: 24px; }
h1 { margin: 0 0 8px; font-size: clamp(32px, 5vw, 64px); letter-spacing: -0.05em; }
h2 { margin: 0; font-size: 24px; letter-spacing: -0.03em; }
h3 { margin: 18px 0 6px; color: var(--accent); font-size: 13px; text-transform: uppercase; letter-spacing: .08em; }
.summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin: 20px 0 0; }
.metric { background: var(--panel); border: 1px solid var(--line); padding: 14px; }
.metric strong { display: block; font-size: 24px; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 16px; }
.card { background: var(--panel); border: 1px solid var(--line); padding: 18px; }
.card-head { display: flex; align-items: start; justify-content: space-between; gap: 12px; }
.token, .score { color: var(--accent); font-weight: 700; }
.score { background: var(--panel2); border: 1px solid var(--line); padding: 6px 9px; }
.muted, dt { color: var(--muted); }
.tagline { font-size: 18px; }
dl { display: grid; grid-template-columns: 120px 1fr; gap: 6px 10px; }
dd { margin: 0; overflow-wrap: anywhere; }
pre, code { background: #0c0c0c; color: var(--fg); border: 1px solid var(--line); }
pre { padding: 10px; overflow-x: auto; }
code { padding: 2px 4px; }
summary { cursor: pointer; color: var(--accent); }
li { margin: 10px 0; }
</style>
</head>
<body><main>
<header>
  <h1>Normies Decision Board</h1>
  <p class="muted">Offline activation decisions from local snapshots. No RPC. No API calls. No signing.</p>
  <p class="muted">Generated ${esc(summary.generatedAt)} · selector ${esc(summary.selector)} · census ${esc(summary.censusFile)} · TBA census ${esc(summary.tbaCensusFile || "not available")}</p>
  <section class="summary">
    ${metric("Normies", summary.count)}
    ${metric("Operators", summary.operators)}
    ${metric("Avg ready", `${summary.avgReadiness}/6`)}
    ${metric("Need profile", summary.needsProfile)}
    ${metric("Need TBA", summary.needsTba)}
    ${metric("Need funding", summary.needsFunding)}
    ${metric("Need Tool Pass", summary.needsToolPass)}
    ${metric("Unwatched", summary.unwatched)}
  </section>
</header>
<section class="grid">${cards}</section>
</main></body></html>`;
}

function metric(label, value) {
  return `<div class="metric"><strong>${esc(value)}</strong><span>${esc(label)}</span></div>`;
}

function esc(v) {
  return String(v ?? "").replace(/[&<>\"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
}

function escapeMd(v) {
  return String(v ?? "").replace(/\|/g, "\\|").replace(/`/g, "'");
}

function writeBoard(opts, payload) {
  const slug = slugFor(opts, payload.rows);
  const dir = path.join(opts.out, slug);
  fs.mkdirSync(dir, { recursive: true });
  const jsonPath = path.join(dir, "decision-board.json");
  const mdPath = path.join(dir, "decision-board.md");
  const htmlPath = path.join(dir, "index.html");
  fs.writeFileSync(jsonPath, JSON.stringify(payload, null, 2));
  fs.writeFileSync(mdPath, renderMarkdown(payload.summary, payload.rows));
  fs.writeFileSync(htmlPath, renderHtml(payload.summary, payload.rows));
  return { dir, jsonPath, mdPath, htmlPath };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }

  const { file: censusFile, data: census } = loadLatestJson(CENSUS_DIR, "census");
  const cards = loadCards();
  const tbaMap = loadTbaMap();
  const watchHistory = loadWatchHistory();
  const selected = selectAgents(census.agents || [], opts);
  if (!selected.length) throw new Error(`No Normies matched selector: ${selectorLabel(opts)}`);

  const rows = selected
    .map(agent => enrich(agent, cards, tbaMap, watchHistory))
    .sort((a, b) => b.priority - a.priority || Number(b.agentId || 0) - Number(a.agentId || 0));
  const summary = summarize(rows, censusFile, tbaMap.file, opts);
  const payload = { summary, rows };
  const paths = writeBoard(opts, payload);

  if (opts.json) {
    console.log(JSON.stringify({ ...payload, paths }, null, 2));
  } else {
    console.log(`Normies decision board written: ${paths.htmlPath}`);
    console.log(`Selector: ${summary.selector}`);
    console.log(`Normies: ${summary.count}, avg readiness: ${summary.avgReadiness}/6`);
    console.log(`Top next verb: ${rows[0].nextAction.verb} for #${rows[0].tokenId}`);
    console.log(`Command: ${rows[0].nextAction.command}`);
  }
}

main().catch(err => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
