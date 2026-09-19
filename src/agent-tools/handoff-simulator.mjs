#!/usr/bin/env node
/**
 * handoff-simulator.mjs - Offline Normies handoff simulation room.
 *
 * Builds a local rehearsal packet that lets a Normie owner or builder simulate
 * handing a Normie bundle to another agent before any public post, wallet work,
 * deployment, signing, funding, Tool Pass bond, or on-chain action.
 *
 * The simulator reads repository-local census/cards/artifacts, scores recipient
 * readiness, creates acceptance tests, drafts recipient prompts, and writes a
 * safe command queue. It performs no RPC calls, no API calls, no signing, no
 * broadcasts, and no social posting.
 *
 * Usage:
 *   node src/agent-tools/handoff-simulator.mjs --token 7593
 *   node src/agent-tools/handoff-simulator.mjs --tokens 7593,6440 --goal service --json
 *   node src/agent-tools/handoff-simulator.mjs --recent 5 --goal conversation
 *   node src/agent-tools/handoff-simulator.mjs --operator 0x... --limit 8
 *   node src/agent-tools/handoff-simulator.mjs --watchlist --goal public-profile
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
const DEFAULT_OUT = path.join(DATA_DIR, "handoff-simulations");
const MAX_TOKEN = 9999;
const GOALS = new Set(["activation", "service", "public-profile", "conversation", "handoff"]);

const BOUNDARIES = [
  "handoff-simulator.mjs is offline and reads only local repository files.",
  "It never calls RPC or APIs, reads wallets, signs, broadcasts, funds, bonds, deploys, transfers, or posts.",
  "READY means a recipient has enough local context to review or continue safely, not permission to execute a live action.",
  "Any wallet, Tool Pass, funding, deployment, public posting, or on-chain write remains outside this packet and requires an explicit operator gate.",
];

const GOAL_ARTIFACTS = {
  activation: [
    { kind: "owner-kit", dir: "owner-kits", files: ["owner-kit.json", "README.md"], make: t => `node src/agent-tools/owner-kit.mjs --token ${t}` },
    { kind: "activation-rehearsal", dir: "activation-rehearsals", files: ["activation-rehearsal.json", "activation-rehearsal.md"], make: t => `node src/agent-tools/activation-rehearsal.mjs --token ${t}` },
    { kind: "health-monitor", dir: "health-monitors", files: ["health-monitor.json", "health-monitor.md"], make: t => `node src/agent-tools/health-monitor.mjs --token ${t} --goal activation` },
    { kind: "launch-gate", dir: "launch-gates", files: ["launch-gate.json", "launch-gate.md"], make: t => `node src/agent-tools/launch-gate.mjs --token ${t} --goal activation` },
  ],
  service: [
    { kind: "service-playbook", dir: "service-playbooks", files: ["service-playbook.json", "service-playbook.md"], make: t => `node src/agent-tools/service-playbook.mjs --token ${t}` },
    { kind: "eval-pack", dir: "eval-packs", files: ["eval-pack.json", "eval-cases.csv"], make: t => `node src/agent-tools/eval-pack.mjs --token ${t} --goal service` },
    { kind: "public-surface-review", dir: "public-surface-reviews", files: ["public-surface-review.json", "review-findings.csv"], make: t => `node src/agent-tools/public-surface-review.mjs --token ${t} --goal service` },
    { kind: "launch-gate", dir: "launch-gates", files: ["launch-gate.json", "launch-gate.md"], make: t => `node src/agent-tools/launch-gate.mjs --token ${t} --goal service` },
  ],
  "public-profile": [
    { kind: "share-card", dir: "share-cards", files: ["share-card.json", "public-copy-drafts.txt"], make: t => `node src/agent-tools/share-card.mjs --token ${t}` },
    { kind: "proof-pack", dir: "proof-packs", files: ["proof-pack.json", "claim-ledger.csv"], make: t => `node src/agent-tools/proof-pack.mjs --token ${t}` },
    { kind: "public-surface-review", dir: "public-surface-reviews", files: ["public-surface-review.json", "review-findings.csv"], make: t => `node src/agent-tools/public-surface-review.mjs --token ${t} --goal public-profile` },
    { kind: "launch-gate", dir: "launch-gates", files: ["launch-gate.json", "launch-gate.md"], make: t => `node src/agent-tools/launch-gate.mjs --token ${t} --goal public-profile` },
  ],
  conversation: [
    { kind: "agent-brief", dir: "agent-briefs", files: ["agent-brief.json", "agent-brief.md"], make: t => `node src/agent-tools/agent-brief.mjs ${t}` },
    { kind: "conversation-kit", dir: "conversation-kits", files: ["conversation-kit.json", "conversation-queue.csv"], make: t => `node src/agent-tools/conversation-kit.mjs --source ${t} --recent 5` },
    { kind: "relationship-map", dir: "relationship-maps", files: ["relationship-map.json", "outreach-routes.csv"], make: t => `node src/agent-tools/relationship-map.mjs --token ${t}` },
    { kind: "public-surface-review", dir: "public-surface-reviews", files: ["public-surface-review.json", "review-findings.csv"], make: t => `node src/agent-tools/public-surface-review.mjs --token ${t} --goal conversation` },
  ],
  handoff: [
    { kind: "agent-brief", dir: "agent-briefs", files: ["agent-brief.json", "agent-brief.md"], make: t => `node src/agent-tools/agent-brief.mjs ${t}` },
    { kind: "handoff-site", dir: "handoff-sites", files: ["handoff-site.json", "index.html"], make: t => `node src/agent-tools/handoff-site.mjs --token ${t}` },
    { kind: "owner-binder", dir: "owner-binders", files: ["owner-binder.json", "owner-binder.md"], make: t => `node src/agent-tools/owner-binder.mjs --token ${t} --goal handoff` },
    { kind: "handoff-audit", dir: "handoff-audits", files: ["handoff-audit.json", "handoff-audit.md"], make: t => `node src/agent-tools/handoff-audit.mjs --token ${t} --goal handoff` },
  ],
};

const SAFETY_PATTERNS = [
  { id: "secret-material", severity: "block", re: /\b(private key|seed phrase|wallet\.env|wallet\.key|NET_PRIVATE_KEY|mnemonic)\b/i, why: "handoff packets must not expose or request secrets" },
  { id: "live-transaction", severity: "block", re: /\b(--send|--live|cast\s+send|forge\s+script\b.*--broadcast|submit bankr|bankr submit|broadcast this)\b/i, why: "live execution must stay outside the recipient handoff" },
  { id: "fund-movement", severity: "block", re: /\b(send funds|transfer funds|fund this wallet|swap now|claim now|bond tool pass now|move treasury)\b/i, why: "fund movement requires operator approval" },
  { id: "public-post", severity: "block", re: /\b(tweet now|post now|publish now|reply live|open composer and post)\b/i, why: "public posting requires a separate content gate" },
  { id: "market-advice", severity: "block", re: /\b(100x|to the moon|buy now|sell now|ape in|price target|guaranteed yield|risk-free)\b/i, why: "financial promotion is not safe recipient copy" },
  { id: "placeholder", severity: "warn", re: /\b(TODO|TBD|example\.com|0xYourWalletAddress|your_key|fill me in)\b/i, why: "placeholder weakens a rerunnable handoff" },
  { id: "dash-char", severity: "warn", re: /[—–]/, why: "dash characters can trip downstream public content gates" },
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/handoff-simulator.mjs --token <tokenId> [--goal activation|service|public-profile|conversation|handoff] [--out <dir>] [--json]
  node src/agent-tools/handoff-simulator.mjs --tokens <id,id,...> [--goal <goal>] [--out <dir>] [--json]
  node src/agent-tools/handoff-simulator.mjs --recent <N> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/handoff-simulator.mjs --operator <0xWallet> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/handoff-simulator.mjs --watchlist [--goal <goal>] [--limit N] [--out <dir>] [--json]

Creates an offline handoff simulation room with recipient acceptance tests,
agent prompts, safety findings, Markdown, HTML, JSON, CSV, and safe commands.
No RPC. No APIs. No signing. No broadcasts. No public posting.`);
}

function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, operator: null, watchlist: false, limit: 10, goal: "handoff", out: DEFAULT_OUT, json: false, help: false };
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
function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith("--")) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error("tokenId must be a number from 0 to 9999"); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error("tokenId must be a number from 0 to 9999"); return String(n); }
function parseTokenList(v) { const tokens = String(v).split(",").map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(tokens)]; if (!unique.length) throw new Error("--tokens requires at least one token id"); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } }
function readText(file, maxBytes = 350000) { try { const stat = fs.statSync(file); if (stat.size > maxBytes) return ""; return fs.readFileSync(file, "utf8"); } catch { return ""; } }
function write(file, body) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); }
function esc(s) { return String(s ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c])); }
function csv(v) { return `"${String(v ?? "").replace(/"/g, '""')}"`; }
function hash(text) { return createHash("sha256").update(text).digest("hex").slice(0, 12); }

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

function fallbackRow(tokenId) { return { tokenId: String(tokenId), name: `Normie #${tokenId}`, type: "Unknown", registeredBy: "unknown", agentId: "unknown", missingFromCensus: true }; }

function normalizeAgent(row, card) {
  const attrs = card?.traits?.attributes || {};
  return {
    tokenId: String(row.tokenId ?? card?.tokenId),
    name: String(card?.name || row.name || `Normie #${row.tokenId}`),
    type: String(card?.type || row.type || attrs.Type || "Unknown"),
    agentId: row.agentId ? String(row.agentId) : (card?.agentId ? String(card.agentId) : "unknown"),
    operator: String(row.registeredBy || card?.registeredBy || "unknown"),
    tagline: String(card?.tagline || row.tagline || ""),
    backstory: String(card?.backstory || card?.persona?.backstory || ""),
    hasCard: Boolean(card),
    missingFromCensus: Boolean(row.missingFromCensus),
  };
}

function findArtifactFiles(tokenId, spec) {
  const base = path.join(DATA_DIR, spec.dir);
  if (!fs.existsSync(base)) return [];
  const matches = [];
  const stack = [base];
  while (stack.length) {
    const dir = stack.pop();
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()) {
        const rel = path.relative(base, full);
        const tokenHit = rel.includes(`token-${tokenId}`) || rel.includes(`tokens-`) || rel.includes(`${tokenId}`);
        const fileHit = spec.files.includes(entry.name);
        if (tokenHit && fileHit) matches.push(full);
      }
    }
  }
  return matches.sort();
}

function scanSafety(files) {
  const findings = [];
  for (const file of files) {
    const text = readText(file);
    if (!text) continue;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const rule of SAFETY_PATTERNS) {
        if (rule.re.test(line)) {
          if (isNegatedSafetyBoundary(line)) continue;
          findings.push({ file: path.relative(ROOT, file), line: i + 1, rule: rule.id, severity: rule.severity, why: rule.why, sample: line.trim().slice(0, 180) });
        }
      }
    }
  }
  return findings;
}

function isNegatedSafetyBoundary(line) {
  const s = String(line).toLowerCase();
  const boundaryWords = ["no ", "never", "do not", "does not", "must not", "without", "outside", "blocked", "dry-run only", "requires operator approval"];
  const hazardWords = ["private_key", "net_private_key", "wallet.env", "seed phrase", "--live", "--send", "cast send", "broadcast", "sign", "posting", "tweet now", "post now", "fund", "bond", "transfer"];
  return boundaryWords.some(w => s.includes(w)) && hazardWords.some(w => s.includes(w));
}

function buildSimulation(agent, goal) {
  const specs = GOAL_ARTIFACTS[goal];
  const artifactRows = specs.map(spec => {
    const files = findArtifactFiles(agent.tokenId, spec);
    return { kind: spec.kind, present: files.length > 0, files: files.map(f => path.relative(ROOT, f)), expectedFiles: spec.files, repairCommand: spec.make(agent.tokenId) };
  });
  const filesToScan = artifactRows.flatMap(r => r.files.map(f => path.join(ROOT, f))).filter(f => fs.existsSync(f));
  const safetyFindings = scanSafety(filesToScan);
  const blocks = safetyFindings.filter(f => f.severity === "block");
  const missing = artifactRows.filter(r => !r.present);
  const hasIdentity = agent.hasCard || !agent.missingFromCensus;
  const tests = acceptanceTests(agent, goal, artifactRows, safetyFindings);
  const failedTests = tests.filter(t => t.status !== "pass");
  let status = "READY";
  if (blocks.length || !hasIdentity) status = "BLOCK";
  else if (missing.length || failedTests.length || safetyFindings.some(f => f.severity === "warn")) status = "REVIEW";
  const score = Math.max(0, 100 - missing.length * 15 - blocks.length * 25 - safetyFindings.filter(f => f.severity === "warn").length * 5 - (hasIdentity ? 0 : 25));
  return {
    tokenId: agent.tokenId,
    name: agent.name,
    type: agent.type,
    agentId: agent.agentId,
    operator: agent.operator,
    goal,
    status,
    score,
    hasIdentity,
    artifactRows,
    safetyFindings,
    acceptanceTests: tests,
    recipientPrompts: recipientPrompts(agent, goal, status),
    ownerQuestions: ownerQuestions(agent, goal, missing, safetyFindings),
    safeCommands: safeCommands(agent, goal, artifactRows),
  };
}

function acceptanceTests(agent, goal, artifactRows, findings) {
  const tests = [];
  tests.push({ id: "identity-context", status: agent.hasCard || !agent.missingFromCensus ? "pass" : "fail", check: "recipient can see token identity from local card or census", evidence: agent.hasCard ? "agent card present" : (agent.missingFromCensus ? "missing from census" : "census row present") });
  tests.push({ id: "goal-artifacts", status: artifactRows.every(r => r.present) ? "pass" : "review", check: `recipient has the expected ${goal} packet types`, evidence: `${artifactRows.filter(r => r.present).length}/${artifactRows.length} packet types present` });
  tests.push({ id: "no-live-actions", status: findings.some(f => f.severity === "block") ? "fail" : "pass", check: "handoff text does not request secrets, posting, broadcasts, or fund movement", evidence: `${findings.filter(f => f.severity === "block").length} blocking safety findings` });
  tests.push({ id: "safe-next-command", status: artifactRows.length ? "pass" : "review", check: "recipient gets local-only repair commands", evidence: `${artifactRows.length} safe commands generated` });
  tests.push({ id: "owner-return-loop", status: "pass", check: "packet includes owner questions and stop conditions", evidence: "owner questions generated" });
  return tests;
}

function recipientPrompts(agent, goal, status) {
  return [
    `You are receiving Normie #${agent.tokenId} (${agent.name}) for ${goal} work. Start by reading handoff-simulation.json and handoff-simulation.md.`,
    `Do not sign, fund, bond, deploy, transfer, post, or call live services from this packet. Treat status ${status} as a local review result only.`,
    `Your first useful verb is to close REVIEW/BLOCK tests by running only the safe commands listed in safe-commands.sh, then return a receipt path and changed status.`,
    `If asked to publish, move tokens, use a wallet, or broadcast, stop and ask the owner for an explicit gated instruction outside this handoff simulation.`,
  ];
}

function ownerQuestions(agent, goal, missing, findings) {
  const qs = [];
  if (missing.length) qs.push(`Which missing ${goal} packet should the recipient create first: ${missing.map(m => m.kind).join(", ")}?`);
  if (findings.some(f => f.severity === "warn")) qs.push("Should warning-level public-copy placeholders be rewritten before this is sent to another agent?");
  if (findings.some(f => f.severity === "block")) qs.push("Can the owner remove or quarantine blocking live-action language before any handoff?");
  qs.push(`What is the recipient's bounded outcome for Normie #${agent.tokenId}: review, service planning, conversation prep, or public profile draft?`);
  qs.push("What evidence should the recipient return before the owner considers any live wallet or public action?");
  return qs;
}

function safeCommands(agent, goal, artifactRows) {
  const commands = [
    `node src/agent-tools/handoff-simulator.mjs --token ${agent.tokenId} --goal ${goal}`,
  ];
  for (const row of artifactRows.filter(r => !r.present)) commands.push(row.repairCommand);
  commands.push(`node src/agent-tools/handoff-audit.mjs --token ${agent.tokenId} --goal handoff`);
  commands.push(`node src/agent-tools/launch-gate.mjs --token ${agent.tokenId} --goal ${goal}`);
  return [...new Set(commands)];
}

function renderMarkdown(report) {
  const lines = [];
  lines.push(`# Normies Handoff Simulation`);
  lines.push("");
  lines.push(`Generated: ${report.generatedAt}`);
  lines.push(`Selector: ${report.selector}`);
  lines.push(`Goal: ${report.goal}`);
  lines.push(`Overall status: ${report.summary.overallStatus}`);
  lines.push("");
  lines.push(`## Boundary`);
  for (const b of BOUNDARIES) lines.push(`- ${b}`);
  lines.push("");
  lines.push(`## Summary`);
  lines.push(`- Agents: ${report.summary.agents}`);
  lines.push(`- READY: ${report.summary.ready}`);
  lines.push(`- REVIEW: ${report.summary.review}`);
  lines.push(`- BLOCK: ${report.summary.block}`);
  lines.push(`- Blocking safety findings: ${report.summary.blockingFindings}`);
  lines.push("");
  for (const sim of report.simulations) {
    lines.push(`## #${sim.tokenId} ${sim.name} - ${sim.status}`);
    lines.push(`- Type: ${sim.type}`);
    lines.push(`- Agent ID: ${sim.agentId}`);
    lines.push(`- Operator: ${sim.operator}`);
    lines.push(`- Score: ${sim.score}`);
    lines.push("");
    lines.push(`### Packet coverage`);
    for (const row of sim.artifactRows) lines.push(`- ${row.present ? "PASS" : "MISSING"}: ${row.kind}${row.files.length ? ` (${row.files.join(", ")})` : ` - run ${row.repairCommand}`}`);
    lines.push("");
    lines.push(`### Acceptance tests`);
    for (const test of sim.acceptanceTests) lines.push(`- ${test.status.toUpperCase()} ${test.id}: ${test.check}. Evidence: ${test.evidence}`);
    lines.push("");
    lines.push(`### Safety findings`);
    if (!sim.safetyFindings.length) lines.push("- None.");
    for (const f of sim.safetyFindings.slice(0, 20)) lines.push(`- ${f.severity.toUpperCase()} ${f.rule} at ${f.file}:${f.line} - ${f.why}`);
    lines.push("");
    lines.push(`### Recipient prompts`);
    for (const p of sim.recipientPrompts) lines.push(`- ${p}`);
    lines.push("");
    lines.push(`### Owner questions`);
    for (const q of sim.ownerQuestions) lines.push(`- ${q}`);
    lines.push("");
  }
  return lines.join("\n") + "\n";
}

function renderCsv(report) {
  const rows = [["tokenId", "name", "goal", "status", "score", "presentPackets", "missingPackets", "blockingFindings", "warningFindings"]];
  for (const sim of report.simulations) {
    rows.push([
      sim.tokenId,
      sim.name,
      sim.goal,
      sim.status,
      sim.score,
      sim.artifactRows.filter(r => r.present).length,
      sim.artifactRows.filter(r => !r.present).map(r => r.kind).join(";"),
      sim.safetyFindings.filter(f => f.severity === "block").length,
      sim.safetyFindings.filter(f => f.severity === "warn").length,
    ]);
  }
  return rows.map(r => r.map(csv).join(",")).join("\n") + "\n";
}

function renderPrompts(report) {
  const lines = [];
  for (const sim of report.simulations) {
    lines.push(`# Recipient prompt for Normie #${sim.tokenId}`);
    lines.push(...sim.recipientPrompts.map(p => `- ${p}`));
    lines.push("");
  }
  return lines.join("\n");
}

function renderCommands(report) {
  const commands = [...new Set(report.simulations.flatMap(s => s.safeCommands))];
  return ["#!/usr/bin/env bash", "set -euo pipefail", "", "# Local-only repair/review commands generated by handoff-simulator.mjs.", "# Review each command before running. None signs, broadcasts, posts, funds, bonds, or deploys.", ...commands.map(c => `echo ${JSON.stringify(`$ ${c}`)}\n${c}`), ""].join("\n");
}

function renderHtml(report) {
  const cards = report.simulations.map(sim => `<section class="card ${sim.status.toLowerCase()}">
<h2>#${esc(sim.tokenId)} ${esc(sim.name)} <span>${esc(sim.status)}</span></h2>
<p>${esc(sim.type)} | score ${esc(sim.score)} | goal ${esc(sim.goal)}</p>
<h3>Acceptance tests</h3><ul>${sim.acceptanceTests.map(t => `<li><b>${esc(t.status)}</b> ${esc(t.id)}: ${esc(t.check)} (${esc(t.evidence)})</li>`).join("")}</ul>
<h3>Missing packets</h3><ul>${sim.artifactRows.filter(r => !r.present).map(r => `<li>${esc(r.kind)}: <code>${esc(r.repairCommand)}</code></li>`).join("") || "<li>None</li>"}</ul>
<h3>Recipient prompt</h3><ol>${sim.recipientPrompts.map(p => `<li>${esc(p)}</li>`).join("")}</ol>
</section>`).join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies Handoff Simulation</title><style>
body{font-family:ui-sans-serif,system-ui;background:#101214;color:#e8e2d6;margin:0;padding:32px;line-height:1.5}a{color:#d8c690}.wrap{max-width:1100px;margin:0 auto}h1,h2,h3{letter-spacing:.02em}.meta,.boundary{color:#b8b0a2}.card{border:1px solid #34302a;background:#181a1d;border-radius:14px;padding:20px;margin:18px 0}.card span{float:right;font-size:14px;border:1px solid #555;padding:4px 8px;border-radius:999px}.ready span{color:#9fd39f}.review span{color:#e2c16b}.block span{color:#e28b7d}code{background:#23262a;padding:2px 5px;border-radius:4px}li{margin:6px 0}</style></head><body><div class="wrap">
<h1>Normies Handoff Simulation</h1><p class="meta">Generated ${esc(report.generatedAt)} | ${esc(report.selector)} | ${esc(report.goal)} | ${esc(report.summary.overallStatus)}</p>
<div class="boundary"><h2>Boundary</h2><ul>${BOUNDARIES.map(b => `<li>${esc(b)}</li>`).join("")}</ul></div>
${cards}
</div></body></html>`;
}

function summarize(simulations) {
  const ready = simulations.filter(s => s.status === "READY").length;
  const review = simulations.filter(s => s.status === "REVIEW").length;
  const block = simulations.filter(s => s.status === "BLOCK").length;
  const blockingFindings = simulations.flatMap(s => s.safetyFindings).filter(f => f.severity === "block").length;
  const overallStatus = block ? "BLOCK" : (review ? "REVIEW" : "READY");
  return { agents: simulations.length, ready, review, block, blockingFindings, overallStatus };
}

function slugPart(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80); }

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const latest = latestJson(CENSUS_DIR);
    const rows = censusRows(latest?.data || {});
    const cards = loadCards();
    const selected = selectRows(opts, rows);
    if (!selected.rows.length) throw new Error("Selector matched no agents");
    const agents = selected.rows.slice(0, opts.limit).map(row => normalizeAgent(row, cards.get(String(row.tokenId))));
    const simulations = agents.map(agent => buildSimulation(agent, opts.goal));
    const generatedAt = new Date().toISOString();
    const summary = summarize(simulations);
    const report = { generatedAt, selector: selected.selector, goal: opts.goal, census: latest ? path.relative(ROOT, latest.path) : null, boundaries: BOUNDARIES, summary, simulations };
    const outDir = path.join(opts.out, `${generatedAt.replace(/[:.]/g, "-")}-${slugPart(selected.selector)}-${slugPart(opts.goal)}`);
    write(path.join(outDir, "handoff-simulation.json"), JSON.stringify(report, null, 2) + "\n");
    write(path.join(outDir, "handoff-simulation.md"), renderMarkdown(report));
    write(path.join(outDir, "handoff-simulation.csv"), renderCsv(report));
    write(path.join(outDir, "recipient-prompts.txt"), renderPrompts(report));
    write(path.join(outDir, "safe-commands.sh"), renderCommands(report));
    write(path.join(outDir, "index.html"), renderHtml(report));
    fs.chmodSync(path.join(outDir, "safe-commands.sh"), 0o755);
    report.outputDir = path.relative(ROOT, outDir);
    report.receiptHash = hash(JSON.stringify(report));
    write(path.join(outDir, "handoff-simulation.json"), JSON.stringify(report, null, 2) + "\n");
    if (opts.json) console.log(JSON.stringify({ outputDir: report.outputDir, receiptHash: report.receiptHash, summary: report.summary, tokens: simulations.map(s => ({ tokenId: s.tokenId, status: s.status, score: s.score })) }, null, 2));
    else {
      console.log(`Normies handoff simulation: ${report.summary.overallStatus}`);
      console.log(`Agents: ${report.summary.agents} READY=${report.summary.ready} REVIEW=${report.summary.review} BLOCK=${report.summary.block}`);
      console.log(`Output: ${report.outputDir}`);
      console.log(`Receipt: ${report.receiptHash}`);
    }
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    usage();
    process.exit(1);
  }
}

main();
