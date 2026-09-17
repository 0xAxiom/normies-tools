#!/usr/bin/env node
/**
 * owner-intake.mjs - Offline Normies owner intake packet generator.
 *
 * Builds a structured interview room for one token, an explicit token set,
 * recent agents, an operator fleet, or the local watchlist. The packet turns
 * local evidence into prioritized owner questions, evidence requests, answer
 * templates, reviewer notes, safe follow-up commands, JSON, CSV, Markdown, and
 * HTML so a Normie owner or agent builder can gather missing context before
 * posting, signing, funding, bonding, deployment, or handoff.
 *
 * No RPC. No APIs. No private keys. No signing. No broadcasts. No social posts.
 * It only reads repository data and writes local review files.
 *
 * Usage:
 *   node src/agent-tools/owner-intake.mjs --token 7593 --goal activation
 *   node src/agent-tools/owner-intake.mjs --tokens 7593,850 --goal public-profile --json
 *   node src/agent-tools/owner-intake.mjs --recent 4 --goal handoff
 *   node src/agent-tools/owner-intake.mjs --operator 0x... --goal service --limit 8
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
const DEFAULT_OUT = path.join(DATA_DIR, "owner-intakes");
const MAX_TOKEN = 9999;
const GOALS = new Set(["activation", "service", "public-profile", "conversation", "handoff"]);

const BOUNDARIES = [
  "owner-intake.mjs is offline and local-file only.",
  "It does not call RPC or APIs, read wallets, sign, broadcast, fund, bond, deploy, or post.",
  "It asks for owner intent and evidence; it never asks for private keys, seed phrases, wallet.env, or signer files.",
  "Any live wallet, Tool Pass, funding, deployment, public posting, or on-chain action remains outside this packet and requires a separate gate.",
];

const ARTIFACTS = [
  { kind: "owner-kit", dir: "owner-kits", files: ["owner-kit.json", "README.md"], command: t => `node src/agent-tools/owner-kit.mjs --token ${t}` },
  { kind: "decision-board", dir: "decision-boards", files: ["decision-board.json", "decision-board.md"], command: t => `node src/agent-tools/decision-board.mjs --token ${t}` },
  { kind: "daily-brief", dir: "daily-briefs", files: ["daily-brief.json", "daily-brief.md"], command: t => `node src/agent-tools/daily-brief.mjs --token ${t}` },
  { kind: "proof-pack", dir: "proof-packs", files: ["proof-pack.json", "claim-ledger.csv"], command: t => `node src/agent-tools/proof-pack.mjs --token ${t}` },
  { kind: "share-card", dir: "share-cards", files: ["share-card.json", "index.html"], command: t => `node src/agent-tools/share-card.mjs --token ${t}` },
  { kind: "agent-brief", dir: "agent-briefs", files: ["agent-brief.json", "agent-brief.md"], command: t => `node src/agent-tools/agent-brief.mjs ${t}` },
  { kind: "service-playbook", dir: "service-playbooks", files: ["service-playbook.json", "risk-ledger.csv"], command: t => `node src/agent-tools/service-playbook.mjs --token ${t}` },
  { kind: "conversation-kit", dir: "conversation-kits", files: ["conversation-kit.json", "conversation-queue.csv"], command: t => `node src/agent-tools/conversation-kit.mjs --source ${t} --recent 5` },
  { kind: "launch-gate", dir: "launch-gates", files: ["launch-gate.json", "gate-findings.csv"], command: (t, goal) => `node src/agent-tools/launch-gate.mjs --token ${t} --goal ${goal}` },
  { kind: "owner-binder", dir: "owner-binders", files: ["owner-binder.json", "owner-binder.md"], command: (t, goal) => `node src/agent-tools/owner-binder.mjs --token ${t} --goal ${goal}` },
];

const GOAL_PROMPTS = {
  activation: [
    "Which safe activation outcome do you want first: profile, deploy planning, funding estimate, Tool Pass review, or watchlist monitoring?",
    "Which wallet will review actions, and should that wallet remain read-only for this session?",
    "What evidence would make you comfortable moving from review to a separate supervised execution gate?",
  ],
  service: [
    "What bounded service should this Normie provide, and who is allowed to call it?",
    "Which inputs are safe for the service to read, and which inputs must be rejected or redacted?",
    "What receipt should every service response write so another agent can audit it later?",
  ],
  "public-profile": [
    "What public claim do you want strangers to understand first?",
    "Which local evidence file proves that claim without asking readers to trust a private chat?",
    "What should the public copy avoid saying until live proof exists?",
  ],
  conversation: [
    "Who should this Normie talk to first, and what is the useful ask rather than a generic hello?",
    "Which facts about the target are verified locally, and which are only guesses?",
    "What reply or follow-up would count as success for the conversation?",
  ],
  handoff: [
    "Who is receiving the handoff, and what decision should they be able to make in five minutes?",
    "Which context is safe to include, and which owner-only details should stay out of the packet?",
    "What is the next dry command the recipient should run before any live action?",
  ],
};

const RISK_PATTERNS = [
  { id: "secret-request", severity: "block", re: /\b(private key|seed phrase|wallet\.env|wallet\.key|NET_PRIVATE_KEY|mnemonic)\b/i, why: "never request or store secret material" },
  { id: "live-execution", severity: "block", re: /\b(--send|--live|cast\s+send|forge\s+script\b.*--broadcast|submit bankr|broadcast this)\b/i, why: "live execution belongs outside intake" },
  { id: "fund-movement", severity: "block", re: /\b(send funds|transfer funds|swap now|claim now|fund this wallet|bond tool pass now)\b/i, why: "fund movement instructions are not intake questions" },
  { id: "market-advice", severity: "block", re: /\b(100x|moon|buy now|sell now|ape in|price target|guaranteed yield|risk-free)\b/i, why: "market or financial advice language" },
  { id: "placeholder", severity: "warn", re: /\b(TODO|TBD|example\.com|0xYourWalletAddress|your_key)\b/i, why: "placeholder text remains" },
  { id: "public-dash", severity: "warn", re: /[—–]/, why: "dash character is unsafe for X copy" },
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/owner-intake.mjs --token <tokenId> [--goal activation|service|public-profile|conversation|handoff] [--out <dir>] [--json]
  node src/agent-tools/owner-intake.mjs --tokens <id,id,...> [--goal <goal>] [--out <dir>] [--json]
  node src/agent-tools/owner-intake.mjs --recent <N> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/owner-intake.mjs --operator <0xWallet> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/owner-intake.mjs --watchlist [--goal <goal>] [--limit N] [--out <dir>] [--json]

Creates an offline owner intake interview packet with questions, evidence requests,
answer templates, safe commands, JSON, CSV, Markdown, and HTML. No RPC. No APIs.
No signing. No broadcasts. No social posts.`);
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

function artifactCoverage(agent, goal) {
  return ARTIFACTS.map(spec => {
    const existing = tokenDirExists(spec.dir, agent.tokenId, spec.files);
    return {
      kind: spec.kind,
      present: Boolean(existing),
      path: existing ? path.relative(ROOT, existing) : "",
      command: spec.command(agent.tokenId, goal),
      requiredFiles: spec.files,
    };
  });
}

function baseQuestions(agent, goal, coverage) {
  const missingKinds = coverage.filter(c => !c.present).map(c => c.kind);
  const questions = [];
  let id = 1;
  function add(priority, category, question, evidence, why) {
    questions.push({ id: `${agent.tokenId}-${id++}`, tokenId: agent.tokenId, priority, category, question, evidence, why, status: "unanswered" });
  }

  for (const q of GOAL_PROMPTS[goal]) add("high", goal, q, "owner answer", `Goal ${goal} needs owner intent before tool output becomes action.`);

  if (!agent.hasCard) add("high", "identity", "Should we profile this Normie before preparing public copy or handoff prompts?", "local agent card missing", "A profile card grounds voice, greeting, and trait-derived claims.");
  if (agent.agentId === "unknown") add("high", "identity", "Is this token awakened yet, or should the next step be an awakening/readiness check?", "agentId missing locally", "Unknown awakening state changes the safe next verb.");
  if (agent.operator === "unknown") add("medium", "ownership", "Who is the current operator or reviewer for this Normie?", "operator missing locally", "A reviewer address or contact prevents orphaned activation plans.");
  if (missingKinds.length) add("high", "evidence", `Which missing packet should be generated first: ${missingKinds.slice(0, 5).join(", ")}?`, "artifact coverage scan", "The intake should route to the next local artifact, not a live wallet action.");
  if (coverage.some(c => c.present)) add("medium", "review", "Which existing packet is canonical enough to show another agent today?", "present artifact paths", "Owners need to pick the review source before public copy or handoff.");

  add("medium", "boundary", "Which actions are explicitly out of scope for this session?", "owner answer", "This keeps signing, funding, posting, bonding, and deployment behind their own gates.");
  add("medium", "receipt", "What receipt should the next agent leave after using this packet?", "owner answer", "The next handoff should be auditable without chat memory.");

  return questions;
}

function buildAgentPacket(agent, goal) {
  const coverage = artifactCoverage(agent, goal);
  const questions = baseQuestions(agent, goal, coverage);
  const present = coverage.filter(c => c.present);
  const missing = coverage.filter(c => !c.present);
  const commands = [
    ...missing.slice(0, 6).map(c => c.command),
    `node src/agent-tools/owner-intake.mjs --token ${agent.tokenId} --goal ${goal}`,
  ];
  const localFacts = [
    `Token: ${agent.tokenId}`,
    `Name: ${agent.name}`,
    `Type: ${agent.type}`,
    `Agent ID: ${agent.agentId}`,
    `Operator: ${agent.operator}`,
    `Registered: ${agent.registeredAt}`,
    `Profile card: ${agent.hasCard ? "present" : "missing"}`,
  ];
  return { agent, coverage, present, missing, questions, commands, localFacts };
}

function riskScan(agentPackets) {
  const reviewText = agentPackets.map(packet => ({
    agent: packet.agent,
    questions: packet.questions,
    commands: packet.commands,
    coverage: packet.coverage.map(c => ({ kind: c.kind, command: c.command })),
  }));
  const text = JSON.stringify(reviewText, null, 2);
  return RISK_PATTERNS.filter(p => p.re.test(text)).map(p => ({ id: p.id, severity: p.severity, why: p.why }));
}

function packetId(selector, goal) {
  return `${new Date().toISOString().replace(/[:.]/g, "-")}_${selector}_${goal}`;
}

function renderMarkdown(manifest) {
  const lines = [];
  lines.push(`# Normies Owner Intake`);
  lines.push("");
  lines.push(`Selector: ${manifest.selector}`);
  lines.push(`Goal: ${manifest.goal}`);
  lines.push(`Generated: ${manifest.generatedAt}`);
  lines.push(`Question count: ${manifest.summary.questionCount}`);
  lines.push(`Present artifacts: ${manifest.summary.presentArtifacts}`);
  lines.push(`Missing artifacts: ${manifest.summary.missingArtifacts}`);
  lines.push("");
  lines.push("## Boundaries");
  for (const b of BOUNDARIES) lines.push(`- ${b}`);
  lines.push("");
  lines.push("## Owner questions");
  for (const packet of manifest.agents) {
    lines.push("");
    lines.push(`### ${packet.agent.name} (#${packet.agent.tokenId})`);
    lines.push("");
    lines.push("Local facts:");
    for (const fact of packet.localFacts) lines.push(`- ${fact}`);
    lines.push("");
    lines.push("Questions:");
    for (const q of packet.questions) {
      lines.push(`- [ ] **${q.priority.toUpperCase()} ${q.category}**: ${q.question}`);
      lines.push(`  - Evidence: ${q.evidence}`);
      lines.push(`  - Why: ${q.why}`);
      lines.push(`  - Owner answer:`);
    }
  }
  lines.push("");
  lines.push("## Safe follow-up commands");
  lines.push("These commands create local packets only. Review before running.");
  lines.push("");
  lines.push("```bash");
  for (const cmd of manifest.safeCommands) lines.push(cmd);
  lines.push("```");
  lines.push("");
  lines.push("## Risk scan");
  if (!manifest.risks.length) lines.push("No block or warning patterns found in the generated intake packet.");
  for (const r of manifest.risks) lines.push(`- ${r.severity}: ${r.id} - ${r.why}`);
  lines.push("");
  lines.push(`Receipt hash: ${manifest.receiptHash}`);
  return lines.join("\n");
}

function renderCsv(manifest) {
  const rows = [["question_id", "token_id", "priority", "category", "question", "evidence", "why", "status"]];
  for (const packet of manifest.agents) for (const q of packet.questions) rows.push([q.id, q.tokenId, q.priority, q.category, q.question, q.evidence, q.why, q.status]);
  return rows.map(r => r.map(csv).join(",")).join("\n") + "\n";
}

function renderAnswers(manifest) {
  const lines = [];
  lines.push(`# Owner Answer Template`);
  lines.push("");
  lines.push("Fill this in locally. Do not include private keys, seed phrases, wallet.env contents, or signer files.");
  for (const packet of manifest.agents) {
    lines.push("");
    lines.push(`## ${packet.agent.name} (#${packet.agent.tokenId})`);
    for (const q of packet.questions) {
      lines.push("");
      lines.push(`### ${q.id} ${q.category}`);
      lines.push(q.question);
      lines.push("");
      lines.push("Answer:");
      lines.push("");
      lines.push("Evidence file or URL, if public and verified:");
      lines.push("");
      lines.push("Reviewer decision: TODO");
    }
  }
  return lines.join("\n");
}

function renderSafeCommands(manifest) {
  const body = [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    "# Generated by owner-intake.mjs. Local packet commands only. Review before running.",
    "# No signing, no broadcasts, no posting, no funding, no bonding.",
    ...manifest.safeCommands.map(cmd => `echo ${JSON.stringify(cmd)}\n${cmd}`),
    "",
  ].join("\n");
  return body;
}

function renderHtml(manifest) {
  const agentSections = manifest.agents.map(packet => `
    <section>
      <h2>${esc(packet.agent.name)} (#${esc(packet.agent.tokenId)})</h2>
      <ul>${packet.localFacts.map(f => `<li>${esc(f)}</li>`).join("")}</ul>
      <h3>Questions</h3>
      <table><thead><tr><th>Priority</th><th>Category</th><th>Question</th><th>Evidence</th></tr></thead><tbody>
        ${packet.questions.map(q => `<tr><td>${esc(q.priority)}</td><td>${esc(q.category)}</td><td>${esc(q.question)}</td><td>${esc(q.evidence)}</td></tr>`).join("")}
      </tbody></table>
      <h3>Artifact coverage</h3>
      <table><thead><tr><th>Kind</th><th>Status</th><th>Path or command</th></tr></thead><tbody>
        ${packet.coverage.map(c => `<tr><td>${esc(c.kind)}</td><td>${c.present ? "present" : "missing"}</td><td>${esc(c.present ? c.path : c.command)}</td></tr>`).join("")}
      </tbody></table>
    </section>`).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Normies Owner Intake</title>
<style>
body{font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#101112;color:#e6e1d8;margin:0;padding:32px;line-height:1.5}main{max-width:1120px;margin:0 auto}section{border:1px solid #333;padding:20px;margin:20px 0;background:#171819}h1,h2,h3{color:#f0ece3}code,pre{background:#0b0c0d;color:#d8d0c4;padding:12px;display:block;overflow:auto}table{border-collapse:collapse;width:100%;margin:12px 0}th,td{border:1px solid #333;padding:8px;text-align:left;vertical-align:top}th{background:#202224}.pill{display:inline-block;border:1px solid #555;padding:4px 8px;margin:2px;color:#cfc7b8}.warn{color:#f4c36b}.ok{color:#8fd18f}</style>
</head>
<body><main>
<h1>Normies Owner Intake</h1>
<p>Selector <code>${esc(manifest.selector)}</code> goal <code>${esc(manifest.goal)}</code>. Generated ${esc(manifest.generatedAt)}.</p>
<p><span class="pill">${manifest.summary.questionCount} questions</span><span class="pill">${manifest.summary.presentArtifacts} present artifacts</span><span class="pill">${manifest.summary.missingArtifacts} missing artifacts</span></p>
<h2>Boundaries</h2><ul>${BOUNDARIES.map(b => `<li>${esc(b)}</li>`).join("")}</ul>
${agentSections}
<h2>Safe follow-up commands</h2><pre>${esc(manifest.safeCommands.join("\n"))}</pre>
<h2>Risk scan</h2>${manifest.risks.length ? `<ul>${manifest.risks.map(r => `<li class="warn">${esc(r.severity)} ${esc(r.id)}: ${esc(r.why)}</li>`).join("")}</ul>` : `<p class="ok">No block or warning patterns found.</p>`}
<p>Receipt hash: <code>${esc(manifest.receiptHash)}</code></p>
</main></body></html>`;
}

function summarize(agentPackets) {
  return {
    agents: agentPackets.length,
    questionCount: agentPackets.reduce((n, p) => n + p.questions.length, 0),
    presentArtifacts: agentPackets.reduce((n, p) => n + p.present.length, 0),
    missingArtifacts: agentPackets.reduce((n, p) => n + p.missing.length, 0),
  };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }

  const latest = latestJson(CENSUS_DIR);
  if (!latest) throw new Error("No census snapshots found in data/census. Run census-snapshot.py or use existing repo data.");
  const rows = censusRows(latest.data);
  const cards = loadCards();
  const selected = selectRows(opts, rows);
  if (!selected.rows.length) throw new Error("Selector returned no agents");

  const agents = selected.rows.map(row => normalizeAgent(row, cards.get(String(row.tokenId))));
  const agentPackets = agents.map(agent => buildAgentPacket(agent, opts.goal));
  const commands = [...new Set(agentPackets.flatMap(p => p.commands))];
  const manifest = {
    tool: "owner-intake.mjs",
    version: 1,
    generatedAt: new Date().toISOString(),
    selector: selected.selector,
    goal: opts.goal,
    sourceCensus: path.relative(ROOT, latest.path),
    boundaries: BOUNDARIES,
    agents: agentPackets,
    safeCommands: commands,
    summary: summarize(agentPackets),
    risks: [],
    receiptHash: "pending",
  };
  manifest.risks = riskScan(agentPackets);
  const receiptBasis = JSON.stringify({ selector: manifest.selector, goal: manifest.goal, agents: manifest.agents.map(a => ({ tokenId: a.agent.tokenId, q: a.questions.length, missing: a.missing.map(m => m.kind) })), generatedAt: manifest.generatedAt });
  manifest.receiptHash = shortHash(receiptBasis);

  const outDir = path.join(opts.out, packetId(selected.selector, opts.goal));
  write(path.join(outDir, "owner-intake.json"), JSON.stringify(manifest, null, 2) + "\n");
  write(path.join(outDir, "owner-intake.md"), renderMarkdown(manifest) + "\n");
  write(path.join(outDir, "questions.csv"), renderCsv(manifest));
  write(path.join(outDir, "answer-template.md"), renderAnswers(manifest) + "\n");
  write(path.join(outDir, "safe-commands.sh"), renderSafeCommands(manifest));
  fs.chmodSync(path.join(outDir, "safe-commands.sh"), 0o755);
  write(path.join(outDir, "index.html"), renderHtml(manifest));

  const rel = path.relative(ROOT, outDir);
  const summary = `Owner intake packet written to ${rel} (${manifest.summary.questionCount} questions, ${manifest.summary.missingArtifacts} missing artifact prompts, receipt ${manifest.receiptHash})`;
  if (opts.json) console.log(JSON.stringify({ outDir: rel, summary: manifest.summary, receiptHash: manifest.receiptHash, risks: manifest.risks }, null, 2));
  else console.log(summary);
}

try { main(); }
catch (err) { console.error(`ERROR: ${err.message}`); process.exit(1); }
