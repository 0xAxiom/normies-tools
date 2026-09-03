#!/usr/bin/env node
/**
 * starter-workflow.mjs - Offline first-use workflow builder for Normies tools.
 *
 * Given a Normie token, operator wallet, watchlist, or recent awakened agents,
 * this CLI generates a runnable local workflow packet: ordered safe commands,
 * goal-specific checklists, owner/agent prompts, risk register, JSON manifest,
 * CSV task queue, and an HTML review room. It never uses RPC, APIs, signing,
 * broadcasts, private keys, or live social/onchain actions.
 *
 * Usage:
 *   node src/agent-tools/starter-workflow.mjs --token 7593 --goal owner
 *   node src/agent-tools/starter-workflow.mjs --recent 3 --goal builder --json
 *   node src/agent-tools/starter-workflow.mjs --operator 0xYourWallet --limit 5
 *   node src/agent-tools/starter-workflow.mjs --watchlist --goal public
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const CENSUS_DIR = path.join(ROOT, "data", "census");
const CARDS_DIR = path.join(ROOT, "data", "agent-cards");
const WATCHLIST_FILE = path.join(ROOT, "data", "watchlist", "watchlist.json");
const DEFAULT_OUT = path.join(ROOT, "data", "starter-workflows");
const MAX_TOKEN = 9999;

const GOALS = new Map([
  ["owner", {
    label: "Normie owner first-use path",
    userVerb: "decide the next safe ownership action from local evidence",
    audience: "Normie owners and operators",
    primaryOutcome: "a local action ladder before wallet, Tool Pass, funding, or public posts",
    orderedTools: ["normie-dossier", "readiness-check", "owner-kit", "activation-rehearsal", "watchlist"],
    prompts: [
      "What can I safely prove about this Normie from local files?",
      "Which activation step is dry-run only, and which step needs operator approval?",
      "What should I watch before touching funding, Tool Pass, or posting?",
    ],
  }],
  ["builder", {
    label: "agent builder onboarding path",
    userVerb: "hand a Normie to another agent with prompts and safety boundaries",
    audience: "agent builders",
    primaryOutcome: "a handoff packet with identity, prompt cards, service plan, and audit commands",
    orderedTools: ["agent-brief", "mission-pack", "service-playbook", "activation-audit", "relationship-map"],
    prompts: [
      "Build from these local identity facts only and ask for a fresh receipt when evidence is missing.",
      "Name which commands are dry-run and which outputs are handoff artifacts.",
      "Do not request private keys, signatures, token transfers, or live posting authority.",
    ],
  }],
  ["public", {
    label: "public-safe profile preparation path",
    userVerb: "prepare profile copy and claims before anything is posted",
    audience: "owners preparing public copy",
    primaryOutcome: "share cards, claim checks, alt text, and review gates before a live post",
    orderedTools: ["share-card", "claim-room", "conversation-kit", "activation-audit", "watchlist"],
    prompts: [
      "Which claims are safe from local evidence, and which need a live receipt first?",
      "Draft public copy without financial advice, price language, or wallet instructions.",
      "Keep all outreach and posting as review-only until the owner chooses a live channel.",
    ],
  }],
  ["activation", {
    label: "activation rehearsal path",
    userVerb: "rehearse every activation step before any onchain action",
    audience: "activation operators",
    primaryOutcome: "ordered dry-run commands, approval gates, blockers, and verification receipts",
    orderedTools: ["readiness-check", "normie-activate", "activation-planner", "activation-rehearsal", "activation-audit"],
    prompts: [
      "List dry-run outputs and required approval gates before any signer or wallet step.",
      "Separate reversible local preparation from irreversible Tool Pass bonding.",
      "Stop at unsigned or encode-only receipts when the next action is onchain.",
    ],
  }],
]);

const TOOL_COMMANDS = {
  "normie-dossier": token => `node src/agent-tools/normie-dossier.mjs ${token}`,
  "readiness-check": token => `node src/agent-tools/readiness-check.mjs ${token}`,
  "owner-kit": token => `node src/agent-tools/owner-kit.mjs --token ${token}`,
  "activation-rehearsal": token => `node src/agent-tools/activation-rehearsal.mjs --token ${token}`,
  "watchlist": token => `node src/agent-tools/watchlist.mjs add ${token}`,
  "agent-brief": token => `node src/agent-tools/agent-brief.mjs ${token}`,
  "mission-pack": token => `node src/agent-tools/mission-pack.mjs --token ${token}`,
  "service-playbook": token => `node src/agent-tools/service-playbook.mjs --token ${token} --theme support`,
  "activation-audit": () => `node src/agent-tools/activation-audit.mjs --latest`,
  "relationship-map": token => `node src/agent-tools/relationship-map.mjs --token ${token}`,
  "share-card": token => `node src/agent-tools/share-card.mjs --token ${token}`,
  "claim-room": token => `node src/agent-tools/claim-room.mjs --token ${token}`,
  "conversation-kit": token => `node src/agent-tools/conversation-kit.mjs --source ${token} --recent 5`,
  "normie-activate": token => `node src/agent-tools/normie-activate.mjs ${token}`,
  "activation-planner": token => `node src/agent-tools/activation-planner.mjs ${token}`,
};

const HARD_BOUNDARIES = [
  "No RPC or API calls are performed by this workflow generator.",
  "No private keys, wallet.env, NET_PRIVATE_KEY, signing, swaps, transfers, claims, or broadcasts.",
  "Generated commands are local review or dry-run commands; live action remains operator-gated.",
  "Public copy must pass the external content gate before posting anywhere.",
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/starter-workflow.mjs --token <tokenId> [--goal owner|builder|public|activation] [--out <dir>] [--json]
  node src/agent-tools/starter-workflow.mjs --recent <N> [--goal owner|builder|public|activation] [--out <dir>] [--json]
  node src/agent-tools/starter-workflow.mjs --operator <0xWallet> [--limit N] [--goal owner|builder|public|activation] [--out <dir>] [--json]
  node src/agent-tools/starter-workflow.mjs --watchlist [--limit N] [--goal owner|builder|public|activation] [--out <dir>] [--json]

Builds a local first-use workflow packet with safe commands, checklists, prompts,
CSV tasks, JSON manifest, and HTML review room. Offline only. No RPC. No API
calls. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, recent: null, operator: null, watchlist: false, limit: 8, goal: "owner", out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--token") opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === "--recent") opts.recent = parsePositiveInt(requireValue(argv, ++i, a), "--recent", 50);
    else if (a === "--operator") opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === "--watchlist") opts.watchlist = true;
    else if (a === "--limit") opts.limit = parsePositiveInt(requireValue(argv, ++i, a), "--limit", 100);
    else if (a === "--goal") opts.goal = requireValue(argv, ++i, a).toLowerCase();
    else if (a === "--out") opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, opts.recent !== null, Boolean(opts.operator), opts.watchlist].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error("Choose exactly one selector: --token, --recent, --operator, or --watchlist");
  if (!GOALS.has(opts.goal)) throw new Error(`--goal must be one of: ${Array.from(GOALS.keys()).join(", ")}`);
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

function loadLatestJson(dir, label) {
  if (!fs.existsSync(dir)) throw new Error(`Missing ${label} directory: ${dir}`);
  const files = fs.readdirSync(dir).filter(f => f.endsWith(".json")).sort();
  if (!files.length) throw new Error(`No ${label} snapshots found in ${dir}`);
  const file = files.at(-1);
  return { file, path: path.join(dir, file), data: readJson(path.join(dir, file), {}) };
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
  if (opts.operator) return sorted.filter(r => (r.registeredBy || "").toLowerCase() === opts.operator).slice(0, opts.limit);
  if (opts.watchlist) {
    const wanted = new Set(loadWatchlistTokens());
    if (!wanted.size) throw new Error(`Watchlist is empty or missing: ${WATCHLIST_FILE}`);
    return sorted.filter(r => wanted.has(String(r.tokenId))).slice(0, opts.limit);
  }
  return sorted.slice(0, opts.recent);
}

function selectorSlug(opts) {
  if (opts.token) return `token-${opts.token}`;
  if (opts.operator) return `operator-${opts.operator.slice(2, 10)}`;
  if (opts.watchlist) return "watchlist";
  return `recent-${opts.recent}`;
}

function timestampSlug() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function cleanOneLine(v, max = 180) {
  return String(v || "")
    .replace(/[—–]/g, "-")
    .replace(/[`\\!$]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function escapeHtml(v) {
  return String(v ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function csvEscape(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

function sha256(v) {
  return createHash("sha256").update(v).digest("hex");
}

function normalizeTime(v) {
  if (!v) return "unknown";
  if (/^\d+$/.test(String(v))) return new Date(Number(v) * 1000).toISOString();
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
}

function enrich(row, cards) {
  const tokenId = String(row.tokenId);
  const card = cards.get(tokenId) || {};
  const name = cleanOneLine(card.name || row.name || `Normie ${tokenId}`, 80);
  const type = cleanOneLine(card.type || row.type || "unknown", 40);
  const tagline = cleanOneLine(card.tagline || card.description || row.tagline || "No cached tagline. Run profile.py when live API reads are desired.", 180);
  const operator = String(row.registeredBy || card.owner || "unknown").toLowerCase();
  const tba = "not computed here; run tba-resolver from the safe command list when needed";
  return {
    tokenId,
    agentId: String(row.agentId || card.agentId || "unknown"),
    name,
    type,
    operator,
    registeredAt: normalizeTime(row.registeredAt || card.registeredAt),
    tagline,
    tba,
    hasCachedCard: cards.has(tokenId),
    sourceFacts: [
      `census tokenId ${tokenId}`,
      `agentId ${row.agentId || "unknown"}`,
      `operator ${operator}`,
      `cachedCard ${cards.has(tokenId) ? "yes" : "no"}`,
    ],
  };
}

function commandFor(tool, agent) {
  const fn = TOOL_COMMANDS[tool];
  return fn ? fn(agent.tokenId) : `node src/agent-tools/${tool}.mjs --token ${agent.tokenId}`;
}

function buildTasks(agent, goal, goalSpec) {
  const tasks = [];
  goalSpec.orderedTools.forEach((tool, idx) => {
    const command = commandFor(tool, agent);
    tasks.push({
      id: `${agent.tokenId}-${String(idx + 1).padStart(2, "0")}-${tool}`,
      tokenId: agent.tokenId,
      agent: agent.name,
      goal,
      order: idx + 1,
      tool,
      command,
      expectedReceipt: expectedReceipt(tool),
      gate: gateFor(tool),
      status: "ready-local",
    });
  });
  tasks.push({
    id: `${agent.tokenId}-review-stop`,
    tokenId: agent.tokenId,
    agent: agent.name,
    goal,
    order: goalSpec.orderedTools.length + 1,
    tool: "human-review",
    command: "Review generated files. Do not post, sign, transfer, bond, claim, or broadcast from this packet.",
    expectedReceipt: "operator decision note",
    gate: "operator review required before any live surface",
    status: "stop-before-live-action",
  });
  return tasks;
}

function expectedReceipt(tool) {
  if (tool === "watchlist") return "data/watchlist/watchlist.json update after user chooses to track";
  if (tool === "activation-audit") return "data/activation-audits/<run>/activation-audit.json";
  const dir = tool.replace(/ie$/, "y").replace(/-/g, "-");
  return `data/${dir}s/<run>/`;
}

function gateFor(tool) {
  if (["normie-activate", "activation-planner", "activation-rehearsal"].includes(tool)) return "dry-run or local report only; live steps are operator-gated";
  if (["share-card", "claim-room", "conversation-kit"].includes(tool)) return "draft/review only; public posting requires separate content gate";
  if (tool === "watchlist") return "local file update only unless user runs a live check later";
  return "local artifact generation only";
}

function buildPacket(agents, opts, censusMeta) {
  const goalSpec = GOALS.get(opts.goal);
  const tasks = agents.flatMap(agent => buildTasks(agent, opts.goal, goalSpec));
  const now = new Date().toISOString();
  const selector = selectorSlug(opts);
  const manifest = {
    schema: "axiom.normies.starter-workflow.v1",
    createdAt: now,
    selector,
    goal: opts.goal,
    goalLabel: goalSpec.label,
    userVerb: goalSpec.userVerb,
    audience: goalSpec.audience,
    primaryOutcome: goalSpec.primaryOutcome,
    offlineOnly: true,
    hardBoundaries: HARD_BOUNDARIES,
    sources: {
      censusFile: path.relative(ROOT, censusMeta.path).replaceAll(path.sep, "/"),
      cardDirectory: path.relative(ROOT, CARDS_DIR).replaceAll(path.sep, "/"),
    },
    agents,
    tasks,
    prompts: goalSpec.prompts,
    summary: {
      agentCount: agents.length,
      taskCount: tasks.length,
      cachedCards: agents.filter(a => a.hasCachedCard).length,
      nextCommand: tasks[0]?.command || null,
      stopCondition: "Stop before any wallet, signing, transfer, Tool Pass bond, live post, or broadcast.",
    },
  };
  manifest.receiptHash = sha256(JSON.stringify({ selector, goal: opts.goal, agents, tasks, sources: manifest.sources }));
  return manifest;
}

function markdown(manifest) {
  const agentLines = manifest.agents.map(a => `| #${a.tokenId} | ${a.name} | ${a.type} | ${a.agentId} | ${a.operator} | ${a.hasCachedCard ? "yes" : "no"} |`).join("\n");
  const taskLines = manifest.tasks.map(t => `| ${t.order} | #${t.tokenId} | ${t.tool} | \`${t.command}\` | ${t.gate} |`).join("\n");
  const prompts = manifest.prompts.map(p => `- ${p}`).join("\n");
  const boundaries = manifest.hardBoundaries.map(b => `- ${b}`).join("\n");
  return `# Normies starter workflow: ${manifest.goalLabel}

Generated: ${manifest.createdAt}
Selector: ${manifest.selector}
Receipt hash: ${manifest.receiptHash}

## Now a user can

${manifest.audience} can ${manifest.userVerb}. The packet turns local census and cached persona facts into ${manifest.primaryOutcome}.

## Hard boundaries

${boundaries}

## Agents

| Token | Name | Type | Agent ID | Operator | Cached card |
|---|---|---|---|---|---|
${agentLines}

## Ordered workflow

| Step | Token | Tool | Safe command | Gate |
|---:|---|---|---|---|
${taskLines}

## Agent prompts

${prompts}

## First command

\`\`\`bash
${manifest.summary.nextCommand || "No command generated"}
\`\`\`

## Source receipts

- Census: ${manifest.sources.censusFile}
- Agent cards: ${manifest.sources.cardDirectory}

Stop before live actions. This workflow is a local route map, not authority to post, sign, fund, bond, claim, or broadcast.
`;
}

function csv(manifest) {
  const rows = [["id", "tokenId", "agent", "goal", "order", "tool", "command", "gate", "expectedReceipt", "status"]];
  for (const t of manifest.tasks) rows.push([t.id, t.tokenId, t.agent, t.goal, t.order, t.tool, t.command, t.gate, t.expectedReceipt, t.status]);
  return rows.map(r => r.map(csvEscape).join(",")).join("\n") + "\n";
}

function shellCommands(manifest) {
  const commands = manifest.tasks
    .filter(t => t.status === "ready-local" && !/watchlist\.mjs add/.test(t.command))
    .map(t => `# ${t.agent} #${t.tokenId} - ${t.tool}\n${t.command}`)
    .join("\n\n");
  return `#!/usr/bin/env bash
set -euo pipefail

# Generated by starter-workflow.mjs at ${manifest.createdAt}
# Local review commands only. No signing, transfers, Tool Pass bonds, live posts, or broadcasts.

${commands}

printf '\nStarter workflow commands completed. Review generated files before any live action.\n'
`;
}

function html(manifest) {
  const agents = manifest.agents.map(a => `<article><h3>${escapeHtml(a.name)} <span>#${escapeHtml(a.tokenId)}</span></h3><p>${escapeHtml(a.tagline)}</p><dl><dt>Type</dt><dd>${escapeHtml(a.type)}</dd><dt>Agent ID</dt><dd>${escapeHtml(a.agentId)}</dd><dt>TBA</dt><dd>${escapeHtml(a.tba)}</dd><dt>Operator</dt><dd>${escapeHtml(a.operator)}</dd></dl></article>`).join("\n");
  const tasks = manifest.tasks.map(t => `<tr><td>${t.order}</td><td>#${escapeHtml(t.tokenId)}</td><td>${escapeHtml(t.tool)}</td><td><code>${escapeHtml(t.command)}</code></td><td>${escapeHtml(t.gate)}</td></tr>`).join("\n");
  const prompts = manifest.prompts.map(p => `<li>${escapeHtml(p)}</li>`).join("\n");
  const boundaries = manifest.hardBoundaries.map(b => `<li>${escapeHtml(b)}</li>`).join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(manifest.goalLabel)}</title>
<style>
:root{color-scheme:dark;--bg:#111;--panel:#1b1b1b;--muted:#a6a6a6;--text:#e8e3d8;--line:#333;--accent:#d7c6a2}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 ui-sans-serif,system-ui,Segoe UI,sans-serif}main{max-width:1100px;margin:0 auto;padding:32px}section,article{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:18px;margin:16px 0}h1,h2,h3{line-height:1.1}h1{font-size:34px}a,.accent{color:var(--accent)}code{white-space:pre-wrap;color:#f0e5ca}table{width:100%;border-collapse:collapse}td,th{border-top:1px solid var(--line);padding:10px;text-align:left;vertical-align:top}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px}.muted{color:var(--muted)}</style></head>
<body><main>
<p class="muted">Generated ${escapeHtml(manifest.createdAt)} from ${escapeHtml(manifest.sources.censusFile)}</p>
<h1>${escapeHtml(manifest.goalLabel)}</h1>
<section><h2>Now a user can</h2><p>${escapeHtml(manifest.audience)} can <strong>${escapeHtml(manifest.userVerb)}</strong>.</p><p>${escapeHtml(manifest.primaryOutcome)}</p><p class="muted">Receipt hash: ${escapeHtml(manifest.receiptHash)}</p></section>
<section><h2>Hard boundaries</h2><ul>${boundaries}</ul></section>
<section><h2>Agents</h2><div class="grid">${agents}</div></section>
<section><h2>Ordered safe commands</h2><table><thead><tr><th>Step</th><th>Token</th><th>Tool</th><th>Command</th><th>Gate</th></tr></thead><tbody>${tasks}</tbody></table></section>
<section><h2>Prompts</h2><ul>${prompts}</ul></section>
</main></body></html>`;
}

function writePacket(manifest, opts) {
  const dir = path.join(opts.out, `${manifest.selector}-${manifest.goal}-${timestampSlug()}`);
  fs.mkdirSync(dir, { recursive: true });
  const files = {
    "starter-workflow.json": `${JSON.stringify(manifest, null, 2)}\n`,
    "starter-workflow.md": markdown(manifest),
    "tasks.csv": csv(manifest),
    "safe-commands.sh": shellCommands(manifest),
    "index.html": html(manifest),
  };
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body);
  fs.chmodSync(path.join(dir, "safe-commands.sh"), 0o755);
  return dir;
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const census = loadLatestJson(CENSUS_DIR, "census");
    const rows = selectRows(censusRows(census.data), opts);
    if (!rows.length) throw new Error("No Normies matched the selector in the latest census snapshot");
    const cards = loadCards();
    const agents = rows.map(r => enrich(r, cards));
    const manifest = buildPacket(agents, opts, census);
    const outDir = writePacket(manifest, opts);
    manifest.outputDir = path.relative(ROOT, outDir).replaceAll(path.sep, "/");
    fs.writeFileSync(path.join(outDir, "starter-workflow.json"), `${JSON.stringify(manifest, null, 2)}\n`);

    if (opts.json) {
      console.log(JSON.stringify({ outputDir: manifest.outputDir, goal: manifest.goal, userVerb: manifest.userVerb, agentCount: manifest.summary.agentCount, taskCount: manifest.summary.taskCount, nextCommand: manifest.summary.nextCommand, receiptHash: manifest.receiptHash }, null, 2));
    } else {
      console.log(`Starter workflow written: ${manifest.outputDir}`);
      console.log(`Goal: ${manifest.goalLabel}`);
      console.log(`Agents: ${manifest.summary.agentCount}; tasks: ${manifest.summary.taskCount}`);
      console.log(`Now a user can ${manifest.userVerb}.`);
      console.log(`First command: ${manifest.summary.nextCommand}`);
      console.log("Boundary: local-only, no RPC/API/signing/broadcasts/live posts.");
    }
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}

main();
