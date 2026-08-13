#!/usr/bin/env node
/**
 * activation-lab.mjs - Offline what-if lab for Normies activation paths.
 *
 * Produces a local HTML/Markdown/JSON scenario packet that lets an owner or
 * agent builder compare safe activation routes before any on-chain action.
 * No RPC, no API calls, no signing, no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/activation-lab.mjs --token 7593
 *   node src/agent-tools/activation-lab.mjs --recent 5 --out data/activation-labs/run
 *   node src/agent-tools/activation-lab.mjs --operator 0x... --limit 10 --json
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
const DEFAULT_OUT = path.join(ROOT, "data", "activation-labs");
const NORMIES_CONTRACT = "0x9Eb6E2025B64f340691e424b7fe7022fFDE12438";
const ACCOUNT_V3_IMPL = "0x55266d75D1a14E4572138116aF39863Ed6596E7F";

function usage() {
  console.log(`Usage:
  node src/agent-tools/activation-lab.mjs --token <tokenId> [--out <dir>] [--json]
  node src/agent-tools/activation-lab.mjs --operator <0xWallet> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/activation-lab.mjs --recent <N> [--out <dir>] [--json]

Builds an offline what-if activation lab from local snapshots.
No RPC, no API calls, no signing, no on-chain writes.`);
}

function parseArgs(argv) {
  const opts = { token: null, operator: null, recent: null, limit: 10, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--token") opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === "--operator") opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === "--recent") opts.recent = parsePositiveInt(requireValue(argv, ++i, a), "--recent", 100);
    else if (a === "--limit") opts.limit = parsePositiveInt(requireValue(argv, ++i, a), "--limit", 100);
    else if (a === "--out") opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, Boolean(opts.operator), opts.recent !== null].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error("Choose exactly one selector: --token, --operator, or --recent");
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

function selectAgents(allAgents, opts) {
  const sorted = [...allAgents].sort((a, b) => Number(b.agentId || 0) - Number(a.agentId || 0));
  if (opts.token !== null) return sorted.filter(a => String(a.tokenId) === opts.token);
  if (opts.operator) return sorted.filter(a => (a.registeredBy || "").toLowerCase() === opts.operator).slice(0, opts.limit);
  return sorted.slice(0, opts.recent);
}

function tbaFor(tokenId) {
  return computeTBA(ACCOUNT_V3_IMPL, 1, NORMIES_CONTRACT, BigInt(tokenId), 0n);
}

function enrich(agent, cards, tbaMap) {
  const tokenId = String(agent.tokenId);
  const card = cards.get(tokenId) || null;
  const tbaSnapshot = tbaMap.byToken.get(tokenId) || null;
  const checks = {
    awakened: Boolean(agent.agentId),
    personaCached: Boolean(card),
    tbaL1: Boolean(tbaSnapshot?.deployedL1),
    tbaBase: Boolean(tbaSnapshot?.deployedBase),
    funded: Number(tbaSnapshot?.l1Eth || 0) > 0 || Number(tbaSnapshot?.baseEth || 0) > 0,
    toolPassBonded: Number(tbaSnapshot?.toolPassCount || 0) > 0,
  };
  const currentScore = Object.values(checks).filter(Boolean).length;
  const missing = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
  const rows = scenarioRows(tokenId, checks);
  const bestScenario = rows.toSorted((a, b) => b.scoreAfter - a.scoreAfter || a.steps.length - b.steps.length)[0];
  return {
    tokenId,
    agentId: String(agent.agentId || ""),
    name: agent.name || card?.name || `Normie #${tokenId}`,
    type: agent.type || card?.type || "unknown",
    operator: (agent.registeredBy || "").toLowerCase(),
    registeredAt: agent.registeredAt || null,
    tba: tbaSnapshot?.tba || tbaFor(tokenId),
    readiness: { score: currentScore, max: 6, missing, checks, tbaSnapshot: Boolean(tbaSnapshot) },
    persona: { cached: Boolean(card), tagline: card?.tagline || "", communicationStyle: card?.communicationStyle || "" },
    bestScenario,
    scenarios: rows,
  };
}

function scenarioRows(tokenId, checks) {
  const all = [
    step("cache-persona", "Cache persona", !checks.personaCached, `python3 src/agent-tools/profile.py ${tokenId}`, "Fetch and store the agent card before public conversation or handoff."),
    step("deploy-l1-tba", "Plan L1 TBA", !checks.tbaL1, `node src/agent-tools/tba-deployer.mjs ${tokenId} --chain mainnet`, "Produce unsigned createAccount calldata for owner review."),
    step("deploy-base-tba", "Plan Base TBA", !checks.tbaBase, `node src/agent-tools/tba-deployer.mjs ${tokenId} --chain base`, "Prepare Base account deployment before cross-chain execution."),
    step("estimate-funding", "Estimate funding", !checks.funded, `node src/agent-tools/activation-planner.mjs ${tokenId}`, "Estimate gas and funding gaps without submitting transactions."),
    step("verify-toolpass", "Verify Tool Pass", !checks.toolPassBonded, `node src/agent-tools/toolpass-bond.mjs ${tokenId}`, "Check permanent bond state and print dry-run transfer shape only."),
  ].filter(s => s.needed);
  const safeFirst = all.slice(0, 1);
  const accountFirst = all.filter(s => ["deploy-l1-tba", "deploy-base-tba", "estimate-funding"].includes(s.id));
  const agentReady = all.filter(s => ["cache-persona", "deploy-l1-tba", "deploy-base-tba", "estimate-funding", "verify-toolpass"].includes(s.id));
  return [
    scenario("safe-first", "Smallest safe next verb", safeFirst, checks, "Do only the next missing local or dry-run step, then reassess."),
    scenario("account-first", "Account infrastructure route", accountFirst, checks, "Prioritize deterministic account deployment and funding planning before agent handoff."),
    scenario("agent-ready", "Full dry-run activation route", agentReady, checks, "Prepare every missing non-broadcast step as reviewable local commands."),
  ];
}

function step(id, title, needed, command, why) {
  return { id, title, needed, command, why, boundary: "local, read-only, or dry-run; no signing; no broadcast" };
}

function scenario(id, title, steps, checks, why) {
  const simulated = { ...checks };
  for (const s of steps) {
    if (s.id === "cache-persona") simulated.personaCached = true;
    if (s.id === "deploy-l1-tba") simulated.tbaL1 = true;
    if (s.id === "deploy-base-tba") simulated.tbaBase = true;
    if (s.id === "estimate-funding") simulated.funded = true;
    if (s.id === "verify-toolpass") simulated.toolPassBonded = true;
  }
  return {
    id,
    title,
    why,
    steps,
    commandCount: steps.length,
    scoreAfter: Object.values(simulated).filter(Boolean).length,
    missingAfter: Object.entries(simulated).filter(([, ok]) => !ok).map(([k]) => k),
  };
}

function selectorLabel(opts) {
  if (opts.token !== null) return `token:${opts.token}`;
  if (opts.operator) return `operator:${opts.operator}`;
  return `recent:${opts.recent}`;
}

function slugFor(opts, rows) {
  if (opts.token !== null) return `normie-${opts.token}`;
  if (opts.operator) return `operator-${opts.operator.slice(0, 8)}-${opts.operator.slice(-4)}`;
  return `recent-${rows.length}`;
}

function short(s) {
  if (!s || s.length < 12) return s || "unknown";
  return `${s.slice(0, 6)}...${s.slice(-4)}`;
}

function mdEscape(s) {
  return String(s ?? "").replace(/[<>]/g, "");
}

function htmlEscape(s) {
  return String(s ?? "").replace(/[&<>\"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]));
}

function buildMeta(opts, censusFile, tbaFile, rows) {
  return {
    generatedAt: new Date().toISOString(),
    selector: selectorLabel(opts),
    censusFile,
    tbaCensusFile: tbaFile,
    count: rows.length,
    averageCurrentScore: rows.length ? Number((rows.reduce((a, r) => a + r.readiness.score, 0) / rows.length).toFixed(2)) : 0,
    averageBestScore: rows.length ? Number((rows.reduce((a, r) => a + r.bestScenario.scoreAfter, 0) / rows.length).toFixed(2)) : 0,
    boundary: "offline scenario planner; no RPC; no API calls; no signing; no broadcast",
  };
}

function renderMarkdown(meta, rows) {
  const lines = [];
  lines.push("# Normies Activation Lab");
  lines.push("");
  lines.push(`Generated: ${meta.generatedAt}`);
  lines.push(`Selector: ${meta.selector}`);
  lines.push(`Census: ${meta.censusFile}`);
  lines.push(`TBA census: ${meta.tbaCensusFile || "not available"}`);
  lines.push(`Boundary: ${meta.boundary}`);
  lines.push("");
  lines.push("## Summary");
  lines.push("");
  lines.push(`- Normies: ${meta.count}`);
  lines.push(`- Average current readiness: ${meta.averageCurrentScore}/6`);
  lines.push(`- Average best dry-run score: ${meta.averageBestScore}/6`);
  lines.push("");
  for (const row of rows) {
    lines.push(`## ${mdEscape(row.name)} (#${row.tokenId})`);
    lines.push("");
    lines.push(`- Agent ID: ${row.agentId || "unknown"}`);
    lines.push(`- Type: ${mdEscape(row.type)}`);
    lines.push(`- Operator: ${short(row.operator)}`);
    lines.push(`- TBA: ${row.tba}`);
    lines.push(`- Current readiness: ${row.readiness.score}/6`);
    lines.push(`- Missing now: ${row.readiness.missing.join(", ") || "none"}`);
    lines.push(`- Recommended route: ${row.bestScenario.title} -> ${row.bestScenario.scoreAfter}/6`);
    if (row.persona.tagline) lines.push(`- Tagline: ${mdEscape(row.persona.tagline)}`);
    lines.push("");
    lines.push("### Scenario matrix");
    lines.push("");
    lines.push("| Scenario | Steps | Score after | Missing after | Why |");
    lines.push("|---|---:|---:|---|---|");
    for (const sc of row.scenarios) {
      lines.push(`| ${sc.title} | ${sc.commandCount} | ${sc.scoreAfter}/6 | ${sc.missingAfter.join(", ") || "none"} | ${mdEscape(sc.why)} |`);
    }
    lines.push("");
    lines.push("### Recommended commands");
    lines.push("");
    if (!row.bestScenario.steps.length) {
      lines.push("Already locally complete under available snapshots. Re-run readiness before acting.");
    } else {
      for (const s of row.bestScenario.steps) {
        lines.push(`1. ${s.title}`);
        lines.push(`   - Command: ${s.command}`);
        lines.push(`   - Why: ${s.why}`);
        lines.push(`   - Boundary: ${s.boundary}`);
      }
    }
    lines.push("");
  }
  return lines.join("\n");
}

function renderHtml(meta, rows) {
  const cards = rows.map(row => `
    <section class="card">
      <h2>${htmlEscape(row.name)} <span>#${row.tokenId}</span></h2>
      <p class="muted">${htmlEscape(row.type)} · operator ${htmlEscape(short(row.operator))} · readiness ${row.readiness.score}/6</p>
      <p><strong>Recommended:</strong> ${htmlEscape(row.bestScenario.title)} -> ${row.bestScenario.scoreAfter}/6</p>
      <p><strong>Missing:</strong> ${htmlEscape(row.readiness.missing.join(", ") || "none")}</p>
      <table><thead><tr><th>Scenario</th><th>Steps</th><th>Score after</th><th>Missing after</th></tr></thead><tbody>
        ${row.scenarios.map(sc => `<tr><td>${htmlEscape(sc.title)}</td><td>${sc.commandCount}</td><td>${sc.scoreAfter}/6</td><td>${htmlEscape(sc.missingAfter.join(", ") || "none")}</td></tr>`).join("")}
      </tbody></table>
      <h3>Recommended commands</h3>
      <ol>${row.bestScenario.steps.map(s => `<li><code>${htmlEscape(s.command)}</code><br><span>${htmlEscape(s.why)}</span></li>`).join("") || "<li>Already locally complete. Re-run readiness before acting.</li>"}</ol>
    </section>`).join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Normies Activation Lab</title>
<style>
body{margin:0;background:#111;color:#e8e3d8;font:15px/1.5 ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}main{max-width:1060px;margin:0 auto;padding:42px 22px}h1,h2,h3{line-height:1.1}h1{font-size:38px;margin-bottom:8px}h2 span,.muted{color:#9d978c}.summary,.card{border:1px solid #34302a;background:#181612;border-radius:14px;padding:20px;margin:18px 0}table{width:100%;border-collapse:collapse;margin:14px 0}th,td{border-bottom:1px solid #312d28;text-align:left;padding:8px;vertical-align:top}code{background:#24211d;border:1px solid #3a342d;border-radius:6px;padding:2px 5px;color:#f0dfbd}a{color:#f0dfbd}
</style></head><body><main>
<h1>Normies Activation Lab</h1>
<p class="muted">${htmlEscape(meta.generatedAt)} · ${htmlEscape(meta.selector)} · ${htmlEscape(meta.boundary)}</p>
<section class="summary"><strong>${meta.count}</strong> Normies · current average ${meta.averageCurrentScore}/6 · best dry-run average ${meta.averageBestScore}/6<br>Census: ${htmlEscape(meta.censusFile)} · TBA census: ${htmlEscape(meta.tbaCensusFile || "not available")}</section>
${cards}
</main></body></html>`;
}

function writeOutputs(meta, rows, opts) {
  const slug = slugFor(opts, rows);
  const dir = path.join(opts.out, slug);
  fs.mkdirSync(dir, { recursive: true });
  const packet = { meta, rows };
  const jsonPath = path.join(dir, "activation-lab.json");
  const mdPath = path.join(dir, "activation-lab.md");
  const htmlPath = path.join(dir, "index.html");
  fs.writeFileSync(jsonPath, `${JSON.stringify(packet, null, 2)}\n`);
  fs.writeFileSync(mdPath, `${renderMarkdown(meta, rows)}\n`);
  fs.writeFileSync(htmlPath, renderHtml(meta, rows));
  return { dir, jsonPath, mdPath, htmlPath };
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const { file: censusFile, data: census } = loadLatestJson(CENSUS_DIR, "census");
    const { file: tbaFile, byToken } = loadTbaMap();
    const cards = loadCards();
    const allAgents = census.agents || [];
    const selected = selectAgents(allAgents, opts);
    if (!selected.length) throw new Error(`No agents matched ${selectorLabel(opts)}`);
    const rows = selected.map(agent => enrich(agent, cards, { file: tbaFile, byToken }));
    const meta = buildMeta(opts, censusFile, tbaFile, rows);
    const files = writeOutputs(meta, rows, opts);
    const result = { ok: true, generatedAt: meta.generatedAt, selector: meta.selector, count: rows.length, averageCurrentScore: meta.averageCurrentScore, averageBestScore: meta.averageBestScore, files };
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(`Activation lab written: ${files.dir}`);
      console.log(`Normies: ${rows.length}`);
      console.log(`Current average: ${meta.averageCurrentScore}/6`);
      console.log(`Best dry-run average: ${meta.averageBestScore}/6`);
      console.log(`Open: ${files.htmlPath}`);
    }
  } catch (err) {
    console.error(`Error: ${err.message}`);
    usage();
    process.exit(1);
  }
}

main();
