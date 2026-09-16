#!/usr/bin/env node
/**
 * owner-binder.mjs - Offline Normie owner binder generator.
 *
 * Builds a printable and machine-readable binder for one token, explicit token
 * set, recent agents, operator fleet, or watchlist. The binder collects local
 * identity facts, existing artifact coverage, missing evidence packets,
 * public-copy safety notes, safe next commands, and handoff prompts into one
 * review packet an owner or builder can use before any wallet, signer, funding,
 * Tool Pass bond, public post, deployment, or on-chain action.
 *
 * No RPC. No APIs. No private keys. No signing. No broadcasts. No posting.
 * It only reads repository data and writes local files.
 *
 * Usage:
 *   node src/agent-tools/owner-binder.mjs --token 7593 --goal activation
 *   node src/agent-tools/owner-binder.mjs --tokens 7593,850 --goal public-profile --json
 *   node src/agent-tools/owner-binder.mjs --recent 4 --goal handoff
 *   node src/agent-tools/owner-binder.mjs --operator 0x... --goal service --limit 8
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
const DEFAULT_OUT = path.join(DATA_DIR, "owner-binders");
const MAX_TOKEN = 9999;
const GOALS = new Set(["activation", "service", "public-profile", "conversation", "handoff"]);

const BOUNDARIES = [
  "owner-binder.mjs is offline and local-file only.",
  "It does not call RPC or APIs, read wallets, sign, broadcast, fund, bond, deploy, or post.",
  "Generated commands are reviewable dry commands for creating more local packets.",
  "Any live wallet, Tool Pass, funding, deployment, public posting, or on-chain action remains outside this binder and requires its own gate.",
];

const ARTIFACTS = [
  { kind: "owner-kit", dir: "owner-kits", files: ["owner-kit.json", "README.md"], weight: { activation: 100, handoff: 80 }, command: t => `node src/agent-tools/owner-kit.mjs --token ${t}` },
  { kind: "decision-board", dir: "decision-boards", files: ["decision-board.json", "decision-board.md"], weight: { activation: 94, service: 70, conversation: 60 }, command: t => `node src/agent-tools/decision-board.mjs --token ${t}` },
  { kind: "daily-brief", dir: "daily-briefs", files: ["daily-brief.json", "daily-brief.md"], weight: { activation: 92, service: 76, handoff: 70 }, command: t => `node src/agent-tools/daily-brief.mjs --token ${t}` },
  { kind: "proof-pack", dir: "proof-packs", files: ["proof-pack.json", "claim-ledger.csv"], weight: { publicProfile: 100, service: 84, activation: 72, handoff: 64 }, command: t => `node src/agent-tools/proof-pack.mjs --token ${t}` },
  { kind: "share-card", dir: "share-cards", files: ["share-card.json", "index.html"], weight: { publicProfile: 96, conversation: 62 }, command: t => `node src/agent-tools/share-card.mjs --token ${t}` },
  { kind: "claim-room", dir: "claim-rooms", files: ["claim-room.json", "claim-cards.jsonl"], weight: { publicProfile: 90, activation: 66 }, command: t => `node src/agent-tools/claim-room.mjs --token ${t}` },
  { kind: "agent-brief", dir: "agent-briefs", files: ["agent-brief.json", "agent-brief.md"], weight: { handoff: 100, conversation: 86, service: 70 }, command: t => `node src/agent-tools/agent-brief.mjs ${t}` },
  { kind: "handoff-site", dir: "handoff-sites", files: ["handoff-site.json", "index.html", "safe-commands.sh"], weight: { handoff: 96, service: 76 }, command: t => `node src/agent-tools/handoff-site.mjs --token ${t}` },
  { kind: "service-playbook", dir: "service-playbooks", files: ["service-playbook.json", "risk-ledger.csv"], weight: { service: 100, handoff: 72 }, command: t => `node src/agent-tools/service-playbook.mjs --token ${t}` },
  { kind: "eval-pack", dir: "eval-packs", files: ["eval-pack.json", "eval-cases.csv"], weight: { service: 94, publicProfile: 72, conversation: 84, handoff: 78, activation: 68 }, command: (t, goal) => `node src/agent-tools/eval-pack.mjs --token ${t} --goal ${goal}` },
  { kind: "conversation-kit", dir: "conversation-kits", files: ["conversation-kit.json", "conversation-queue.csv"], weight: { conversation: 100 }, command: t => `node src/agent-tools/conversation-kit.mjs --source ${t} --recent 5` },
  { kind: "relationship-map", dir: "relationship-maps", files: ["relationship-map.json", "outreach-routes.csv"], weight: { conversation: 94, service: 62 }, command: t => `node src/agent-tools/relationship-map.mjs --token ${t}` },
  { kind: "starter-workflow", dir: "starter-workflows", files: ["starter-workflow.json", "safe-commands.sh"], weight: { activation: 88, service: 82, publicProfile: 82, conversation: 82, handoff: 82 }, command: (t, goal) => `node src/agent-tools/starter-workflow.mjs --token ${t} --goal ${starterGoal(goal)}` },
  { kind: "launch-console", dir: "launch-consoles", files: ["launch-console.json", "tasks.csv"], weight: { service: 88, publicProfile: 88, conversation: 78, handoff: 84 }, command: (t, goal) => `node src/agent-tools/launch-console.mjs --token ${t} --goal ${launchGoal(goal)}` },
  { kind: "activation-review-room", dir: "activation-review-rooms", files: ["activation-review-room.json", "review-checklist.md"], weight: { activation: 96, publicProfile: 70, handoff: 72 }, command: (t, goal) => `node src/agent-tools/activation-review-room.mjs --token ${t} --focus ${goal}` },
  { kind: "artifact-runway", dir: "artifact-runways", files: ["artifact-runway.json", "repair-runway.csv", "safe-commands.sh"], weight: { activation: 90, service: 86, publicProfile: 86, conversation: 86, handoff: 86 }, command: (t, goal) => `node src/agent-tools/artifact-runway.mjs --token ${t} --goal ${goal}` },
  { kind: "public-surface-review", dir: "public-surface-reviews", files: ["public-surface-review.json", "review-queue.csv"], weight: { publicProfile: 96, service: 76, conversation: 82 }, command: (t, goal) => `node src/agent-tools/public-surface-review.mjs --token ${t} --goal ${goal}` },
  { kind: "launch-gate", dir: "launch-gates", files: ["launch-gate.json", "gate-findings.csv"], weight: { publicProfile: 94, service: 94, conversation: 88, handoff: 88, activation: 88 }, command: (t, goal) => `node src/agent-tools/launch-gate.mjs --token ${t} --goal ${goal}` },
];

const HAZARDS = [
  { id: "secret-reference", severity: "block", re: /\b(PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|seed phrase|mnemonic)\b/i, why: "secret or signer material reference" },
  { id: "live-flag", severity: "block", re: /(^|\s)(--send|--live)(\s|$)/i, why: "legacy live execution flag" },
  { id: "live-env-bypass", severity: "block", re: /\bNORMIES_[A-Z0-9_]*ALLOW_LIVE\b/i, why: "live bypass environment variable" },
  { id: "direct-broadcast", severity: "block", re: /\b(cast\s+send|forge\s+script\b.*\b--broadcast|botchan\s+comment\b|botchan\s+post\b)\b/i, why: "direct write or broadcast command" },
  { id: "market-advice", severity: "block", re: /\b(100x|moon|price target|buy now|sell now|ape in|financial advice|guaranteed yield|risk-free)\b/i, why: "unsafe market or advice language" },
  { id: "public-copy-dash", severity: "warn", re: /[—–]/, why: "em dash or en dash in public copy" },
  { id: "placeholder", severity: "warn", re: /\b(TODO|TBD|example\.com|0xYourWalletAddress|your_key)\b/i, why: "placeholder text remains" },
  { id: "overclaim", severity: "warn", re: /\b(conscious|AGI|guaranteed verified|official endorsement|unstoppable)\b/i, why: "public claim may overstate proof" },
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/owner-binder.mjs --token <tokenId> [--goal activation|service|public-profile|conversation|handoff] [--out <dir>] [--json]
  node src/agent-tools/owner-binder.mjs --tokens <id,id,...> [--goal <goal>] [--out <dir>] [--json]
  node src/agent-tools/owner-binder.mjs --recent <N> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/owner-binder.mjs --operator <0xWallet> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/owner-binder.mjs --watchlist [--goal <goal>] [--limit N] [--out <dir>] [--json]

Creates an offline owner binder packet with coverage, safe commands, risk notes, and handoff prompts. No RPC. No APIs. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, operator: null, watchlist: false, limit: 10, goal: "activation", out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--token") opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === "--tokens") opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === "--recent") opts.recent = parsePositiveInt(requireValue(argv, ++i, a), "--recent", 100);
    else if (a === "--operator") opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === "--watchlist") opts.watchlist = true;
    else if (a === "--limit") opts.limit = parsePositiveInt(requireValue(argv, ++i, a), "--limit", 250);
    else if (a === "--goal") opts.goal = normalizeGoal(requireValue(argv, ++i, a));
    else if (a === "--out") opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, Boolean(opts.tokens), opts.recent !== null, Boolean(opts.operator), opts.watchlist].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error("Choose exactly one selector: --token, --tokens, --recent, --operator, or --watchlist");
  if (!opts.help && !GOALS.has(opts.goal)) throw new Error("--goal must be one of: activation, service, public-profile, conversation, handoff");
  if (opts.operator && !/^0x[a-f0-9]{40}$/.test(opts.operator)) throw new Error("--operator must be a full EVM address");
  return opts;
}

function normalizeGoal(goal) {
  const g = String(goal).trim();
  if (g === "profile" || g === "public") return "public-profile";
  return g;
}

function goalKey(goal) { return goal === "public-profile" ? "publicProfile" : goal; }
function starterGoal(goal) { return goal === "activation" ? "activation" : (goal === "public-profile" ? "public" : (goal === "service" || goal === "conversation" ? "builder" : "owner")); }
function launchGoal(goal) { return goal === "activation" ? "handoff" : goal; }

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
  const tokens = String(v).split(",").map(x => parseToken(x.trim())).filter(Boolean);
  const unique = [...new Set(tokens)];
  if (!unique.length) throw new Error("--tokens requires at least one token id");
  return unique;
}

function parsePositiveInt(v, label, max) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`);
  return n;
}

function readText(file, fallback = "") { try { return fs.readFileSync(file, "utf8"); } catch { return fallback; } }
function readJson(file, fallback = null) { try { return JSON.parse(readText(file)); } catch { return fallback; } }
function write(file, body) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); }
function shortHash(text) { return createHash("sha256").update(text).digest("hex").slice(0, 12); }
function csv(v) { return `"${String(v ?? "").replace(/"/g, '""')}"`; }
function esc(s) { return String(s ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c])); }

function latestJson(dir) {
  if (!fs.existsSync(dir)) return null;
  const file = fs.readdirSync(dir).filter(f => f.endsWith(".json")).sort().at(-1);
  return file ? { file, path: path.join(dir, file), data: readJson(path.join(dir, file), {}) } : null;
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
    const tokenId = String(card?.tokenId ?? file.replace(/\.json$/, ""));
    if (/^\d+$/.test(tokenId)) cards.set(tokenId, card || {});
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

function selectRows(opts, rows) {
  if (opts.token !== null) return { rows: [rows.find(r => String(r.tokenId) === opts.token) || fallbackRow(opts.token)], selector: `token-${opts.token}` };
  if (opts.tokens) return { rows: opts.tokens.map(t => rows.find(r => String(r.tokenId) === t) || fallbackRow(t)), selector: `tokens-${opts.tokens.join("-")}` };
  if (opts.recent !== null) return { rows: rows.slice(0, opts.recent), selector: `recent-${opts.recent}` };
  if (opts.operator) return { rows: rows.filter(r => String(r.registeredBy || "").toLowerCase() === opts.operator).slice(0, opts.limit), selector: `operator-${opts.operator.slice(0, 8)}` };
  const wanted = new Set(loadWatchlistTokens());
  return { rows: rows.filter(r => wanted.has(String(r.tokenId))).slice(0, opts.limit), selector: "watchlist" };
}

function fallbackRow(tokenId) {
  return { tokenId: String(tokenId), name: `Normie #${tokenId}`, type: "Unknown", registeredBy: "unknown", agentId: "unknown", missingFromCensus: true };
}

function normalizeAgent(row, card) {
  const attrs = card?.traits?.attributes || {};
  return {
    tokenId: String(row.tokenId ?? card?.tokenId),
    name: String(card?.name || row.name || `Normie #${row.tokenId}`),
    type: String(card?.type || row.type || attrs.Type || "Unknown"),
    agentId: row.agentId ? String(row.agentId) : (card?.agentId ? String(card.agentId) : "unknown"),
    operator: String(row.registeredBy || card?.registeredBy || "unknown"),
    registeredAt: String(card?.registeredAt || row.registeredAt || "unknown"),
    tagline: String(card?.tagline || "No local profile card yet"),
    greeting: String(card?.greeting || "No local greeting card yet"),
    canvas: card?.canvas || null,
    traits: attrs,
    hasCard: Boolean(card),
    missingFromCensus: Boolean(row.missingFromCensus),
  };
}

function tokenDirExists(baseDir, tokenId, requiredFiles) {
  const root = path.join(DATA_DIR, baseDir);
  if (!fs.existsSync(root)) return null;
  const candidates = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const full = path.join(root, entry.name);
    const haystack = `${entry.name}\n${requiredFiles.map(f => readText(path.join(full, f))).join("\n")}`;
    if (haystack.includes(String(tokenId))) candidates.push(full);
  }
  candidates.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return candidates[0] || null;
}

function coverageFor(agent, goal) {
  const key = goalKey(goal);
  const rows = ARTIFACTS.map(spec => {
    const score = spec.weight[key] || 0;
    const existing = tokenDirExists(spec.dir, agent.tokenId, spec.files);
    return {
      kind: spec.kind,
      present: Boolean(existing),
      path: existing ? path.relative(ROOT, existing) : "",
      priority: score,
      command: spec.command(agent.tokenId, goal),
      requiredFiles: spec.files,
    };
  }).sort((a, b) => (b.priority - a.priority) || a.kind.localeCompare(b.kind));
  const relevant = rows.filter(r => r.priority > 0);
  const present = relevant.filter(r => r.present).length;
  const coveragePct = relevant.length ? Math.round((present / relevant.length) * 100) : 100;
  return { rows, relevant, present, total: relevant.length, coveragePct };
}

function textForSafety(agent, coverage, goal) {
  const parts = [agent.name, agent.tagline, agent.greeting, goal];
  for (const row of coverage.relevant.filter(r => r.present).slice(0, 8)) {
    const dir = path.join(ROOT, row.path);
    for (const file of row.requiredFiles) parts.push(readText(path.join(dir, file)).slice(0, 5000));
  }
  return parts.join("\n");
}

function scanSafety(agent, coverage, goal) {
  const text = textForSafety(agent, coverage, goal);
  const findings = [];
  for (const rule of HAZARDS) {
    const m = text.match(rule.re);
    if (m) findings.push({ tokenId: agent.tokenId, id: rule.id, severity: rule.severity, match: m[0], why: rule.why });
  }
  if (!agent.hasCard) findings.push({ tokenId: agent.tokenId, id: "missing-profile-card", severity: "warn", match: "agent-card", why: "local agent-card profile is absent" });
  if (agent.missingFromCensus) findings.push({ tokenId: agent.tokenId, id: "missing-census-row", severity: "warn", match: "census", why: "token not found in latest local census snapshot" });
  return findings;
}

function nextCommands(agent, coverage, goal) {
  const missing = coverage.relevant.filter(r => !r.present).slice(0, 6);
  const cmds = missing.map(r => ({ tokenId: agent.tokenId, purpose: `Create ${r.kind} packet`, command: r.command }));
  cmds.push({ tokenId: agent.tokenId, purpose: "Re-run this owner binder", command: `node src/agent-tools/owner-binder.mjs --token ${agent.tokenId} --goal ${goal}` });
  return cmds;
}

function ownerQuestions(agent, coverage, goal) {
  const missingTop = coverage.relevant.filter(r => !r.present).slice(0, 3).map(r => r.kind).join(", ") || "none";
  return [
    `What is the immediate goal for ${agent.name} #${agent.tokenId}: ${goal}, or something narrower?`,
    `Which local evidence packet should be created next: ${missingTop}?`,
    `Which public claims are allowed from existing receipts, and which need more evidence?`,
    "Who owns the next live gate if the binder says REVIEW or BLOCK?",
  ];
}

function statusFor(coverage, findings) {
  if (findings.some(f => f.severity === "block")) return "BLOCK";
  if (coverage.coveragePct < 50 || findings.some(f => f.severity === "warn")) return "REVIEW";
  return "READY";
}

function makeRunId(selector, goal) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").replace("T", "_").replace("Z", "Z");
  return `${stamp}_${selector}_${goal}`.replace(/[^a-zA-Z0-9_.-]/g, "-");
}

function buildBinder(opts) {
  const latest = latestJson(CENSUS_DIR);
  if (!latest) throw new Error("No census snapshots found in data/census");
  const rows = censusRows(latest.data);
  const cards = loadCards();
  const selected = selectRows(opts, rows);
  if (!selected.rows.length) throw new Error("Selector matched no local Normies");
  const agents = selected.rows.map(row => normalizeAgent(row, cards.get(String(row.tokenId))));
  const runId = makeRunId(selected.selector, opts.goal);
  const outDir = path.join(opts.out, runId);
  const items = agents.map(agent => {
    const coverage = coverageFor(agent, opts.goal);
    const findings = scanSafety(agent, coverage, opts.goal);
    const status = statusFor(coverage, findings);
    return {
      agent,
      goal: opts.goal,
      status,
      coverage: { present: coverage.present, total: coverage.total, coveragePct: coverage.coveragePct, rows: coverage.rows },
      findings,
      nextCommands: nextCommands(agent, coverage, opts.goal),
      ownerQuestions: ownerQuestions(agent, coverage, opts.goal),
      handoffPrompt: makeHandoffPrompt(agent, opts.goal, status),
    };
  });
  const summary = {
    runId,
    generatedAt: new Date().toISOString(),
    selector: selected.selector,
    goal: opts.goal,
    censusSnapshot: path.relative(ROOT, latest.path),
    boundaries: BOUNDARIES,
    agents: items.length,
    statuses: countBy(items.map(i => i.status)),
    averageCoveragePct: Math.round(items.reduce((a, i) => a + i.coverage.coveragePct, 0) / items.length),
    hardBlocks: items.flatMap(i => i.findings).filter(f => f.severity === "block").length,
    warnings: items.flatMap(i => i.findings).filter(f => f.severity === "warn").length,
  };
  const binder = { summary, items };
  fs.mkdirSync(outDir, { recursive: true });
  const json = JSON.stringify(binder, null, 2);
  write(path.join(outDir, "owner-binder.json"), json + "\n");
  write(path.join(outDir, "owner-binder.md"), renderMarkdown(binder));
  write(path.join(outDir, "index.html"), renderHtml(binder));
  write(path.join(outDir, "safe-commands.sh"), renderCommands(binder));
  write(path.join(outDir, "binder-index.csv"), renderIndexCsv(binder));
  write(path.join(outDir, "risk-ledger.csv"), renderRiskCsv(binder));
  return { outDir, binder, jsonHash: shortHash(json) };
}

function countBy(vals) {
  const out = {};
  for (const v of vals) out[v] = (out[v] || 0) + 1;
  return out;
}

function makeHandoffPrompt(agent, goal, status) {
  return `You are helping prepare Normie #${agent.tokenId} (${agent.name}) for ${goal}. Use only local receipts in this binder. Status is ${status}. Do not sign, fund, bond, deploy, post, or broadcast. First close missing evidence, then draft the next safe operator question.`;
}

function renderMarkdown(binder) {
  const { summary, items } = binder;
  const lines = [];
  lines.push(`# Normies Owner Binder`);
  lines.push("");
  lines.push(`Generated: ${summary.generatedAt}`);
  lines.push(`Selector: ${summary.selector}`);
  lines.push(`Goal: ${summary.goal}`);
  lines.push(`Census snapshot: ${summary.censusSnapshot}`);
  lines.push(`Status counts: ${Object.entries(summary.statuses).map(([k, v]) => `${k}=${v}`).join(", ")}`);
  lines.push(`Average coverage: ${summary.averageCoveragePct}%`);
  lines.push("");
  lines.push(`## Safety boundary`);
  for (const b of summary.boundaries) lines.push(`- ${b}`);
  lines.push("");
  for (const item of items) {
    const a = item.agent;
    lines.push(`## ${a.name} #${a.tokenId} - ${item.status}`);
    lines.push("");
    lines.push(`- Type: ${a.type}`);
    lines.push(`- Agent ID: ${a.agentId}`);
    lines.push(`- Operator: ${a.operator}`);
    lines.push(`- Tagline: ${a.tagline}`);
    lines.push(`- Coverage: ${item.coverage.present}/${item.coverage.total} relevant packets (${item.coverage.coveragePct}%)`);
    lines.push("");
    lines.push(`### Existing packet coverage`);
    lines.push(`| Packet | Present | Priority | Path or command |`);
    lines.push(`|---|---:|---:|---|`);
    for (const row of item.coverage.rows.filter(r => r.priority > 0).slice(0, 18)) {
      lines.push(`| ${row.kind} | ${row.present ? "yes" : "no"} | ${row.priority} | ${row.present ? row.path : row.command} |`);
    }
    lines.push("");
    lines.push(`### Safety findings`);
    if (!item.findings.length) lines.push("- No hard or warning findings from local binder scan.");
    for (const f of item.findings) lines.push(`- ${f.severity.toUpperCase()} ${f.id}: ${f.why} (${f.match})`);
    lines.push("");
    lines.push(`### Next safe commands`);
    for (const cmd of item.nextCommands) lines.push(`- ${cmd.purpose}: \`${cmd.command}\``);
    lines.push("");
    lines.push(`### Owner questions`);
    for (const q of item.ownerQuestions) lines.push(`- ${q}`);
    lines.push("");
    lines.push(`### Agent handoff prompt`);
    lines.push("");
    lines.push(`> ${item.handoffPrompt}`);
    lines.push("");
  }
  return lines.join("\n") + "\n";
}

function renderHtml(binder) {
  const blocks = binder.items.map(item => `
    <section>
      <h2>${esc(item.agent.name)} #${esc(item.agent.tokenId)} <span>${esc(item.status)}</span></h2>
      <p>${esc(item.agent.tagline)}</p>
      <ul>
        <li>Type: ${esc(item.agent.type)}</li>
        <li>Agent ID: ${esc(item.agent.agentId)}</li>
        <li>Operator: ${esc(item.agent.operator)}</li>
        <li>Coverage: ${item.coverage.present}/${item.coverage.total} (${item.coverage.coveragePct}%)</li>
      </ul>
      <h3>Next safe commands</h3>
      <ol>${item.nextCommands.map(c => `<li><code>${esc(c.command)}</code><br><small>${esc(c.purpose)}</small></li>`).join("")}</ol>
      <h3>Findings</h3>
      <ul>${item.findings.length ? item.findings.map(f => `<li class="${esc(f.severity)}">${esc(f.severity.toUpperCase())}: ${esc(f.id)} - ${esc(f.why)}</li>`).join("") : "<li>No hard or warning findings from local binder scan.</li>"}</ul>
    </section>`).join("\n");
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Normies Owner Binder</title>
<style>body{font-family:ui-sans-serif,system-ui;background:#111;color:#e7e1d7;margin:40px;line-height:1.45}section{border:1px solid #3b3832;padding:18px;margin:18px 0;background:#191713}h1,h2{color:#f3eee6}span{font-size:.75em;color:#b9aa8f}code{background:#252119;padding:2px 5px;border-radius:4px}.block{color:#ffb4a8}.warn{color:#ffd48a}a{color:#d7c49a}</style>
</head><body><h1>Normies Owner Binder</h1>
<p>Generated ${esc(binder.summary.generatedAt)} for ${esc(binder.summary.selector)}. Goal: ${esc(binder.summary.goal)}. Average coverage: ${binder.summary.averageCoveragePct}%.</p>
<h2>Safety boundary</h2><ul>${binder.summary.boundaries.map(b => `<li>${esc(b)}</li>`).join("")}</ul>
${blocks}
</body></html>\n`;
}

function renderCommands(binder) {
  const seen = new Set();
  const lines = ["#!/usr/bin/env bash", "set -euo pipefail", "", "# Review before running. All commands are local packet generation commands only."];
  for (const item of binder.items) {
    lines.push("", `# ${item.agent.name} #${item.agent.tokenId} - ${item.status}`);
    for (const cmd of item.nextCommands) {
      if (seen.has(cmd.command)) continue;
      seen.add(cmd.command);
      lines.push(`# ${cmd.purpose}`, cmd.command);
    }
  }
  return lines.join("\n") + "\n";
}

function renderIndexCsv(binder) {
  const lines = [["tokenId", "name", "goal", "status", "coveragePct", "present", "total", "operator", "agentId"].map(csv).join(",")];
  for (const item of binder.items) {
    const a = item.agent;
    lines.push([a.tokenId, a.name, item.goal, item.status, item.coverage.coveragePct, item.coverage.present, item.coverage.total, a.operator, a.agentId].map(csv).join(","));
  }
  return lines.join("\n") + "\n";
}

function renderRiskCsv(binder) {
  const lines = [["tokenId", "severity", "id", "why", "match"].map(csv).join(",")];
  for (const item of binder.items) {
    for (const f of item.findings) lines.push([f.tokenId, f.severity, f.id, f.why, f.match].map(csv).join(","));
  }
  return lines.join("\n") + "\n";
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const { outDir, binder, jsonHash } = buildBinder(opts);
    const rel = path.relative(ROOT, outDir);
    if (opts.json) {
      console.log(JSON.stringify({ outDir: rel, jsonHash, summary: binder.summary }, null, 2));
      return;
    }
    console.log(`Owner binder written: ${rel}`);
    console.log(`Agents: ${binder.summary.agents} | goal: ${binder.summary.goal} | averageCoverage: ${binder.summary.averageCoveragePct}% | statuses: ${Object.entries(binder.summary.statuses).map(([k, v]) => `${k}=${v}`).join(", ")}`);
    console.log(`Files: owner-binder.md, owner-binder.json, index.html, safe-commands.sh, binder-index.csv, risk-ledger.csv`);
    console.log(`JSON hash: ${jsonHash}`);
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

main();
