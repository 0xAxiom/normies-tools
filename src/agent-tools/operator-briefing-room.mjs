#!/usr/bin/env node
/**
 * operator-briefing-room.mjs - Offline stakeholder briefing room for Normies.
 *
 * Builds a five-minute operator briefing packet for one token, an explicit token
 * set, recent agents, an operator fleet, or the local watchlist. The packet
 * turns local census/cards/artifact coverage into an agenda, decision memo,
 * evidence table, owner questions, safe command queue, JSON, CSV, Markdown, and
 * HTML so a Normie owner or agent builder can brief a human team before any
 * wallet, funding, bonding, deployment, on-chain, or public-posting action.
 *
 * No RPC. No APIs. No private keys. No signing. No broadcasts. No social posts.
 * It only reads repository data and writes local briefing files.
 *
 * Usage:
 *   node src/agent-tools/operator-briefing-room.mjs --token 7593 --goal activation
 *   node src/agent-tools/operator-briefing-room.mjs --tokens 7593,850 --goal public-profile --json
 *   node src/agent-tools/operator-briefing-room.mjs --recent 4 --goal handoff
 *   node src/agent-tools/operator-briefing-room.mjs --operator 0x... --goal service --limit 8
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
const DEFAULT_OUT = path.join(DATA_DIR, "operator-briefing-rooms");
const MAX_TOKEN = 9999;
const GOALS = new Set(["activation", "service", "public-profile", "conversation", "handoff"]);

const BOUNDARIES = [
  "operator-briefing-room.mjs is offline and local-file only.",
  "It does not call RPC or APIs, read wallets, sign, broadcast, fund, bond, deploy, or post.",
  "The packet prepares a briefing decision; execution remains a separate supervised gate.",
  "Never paste private keys, seed phrases, wallet.env, signer files, or secret API tokens into briefing answers.",
];

const ARTIFACTS = [
  { kind: "owner-kit", dir: "owner-kits", files: ["owner-kit.json", "README.md"], command: t => `node src/agent-tools/owner-kit.mjs --token ${t}` },
  { kind: "decision-board", dir: "decision-boards", files: ["decision-board.json", "decision-board.md"], command: t => `node src/agent-tools/decision-board.mjs --token ${t}` },
  { kind: "agent-brief", dir: "agent-briefs", files: ["agent-brief.json", "agent-brief.md"], command: t => `node src/agent-tools/agent-brief.mjs ${t}` },
  { kind: "proof-pack", dir: "proof-packs", files: ["proof-pack.json", "claim-ledger.csv"], command: t => `node src/agent-tools/proof-pack.mjs --token ${t}` },
  { kind: "share-card", dir: "share-cards", files: ["share-card.json", "index.html"], command: t => `node src/agent-tools/share-card.mjs --token ${t}` },
  { kind: "service-playbook", dir: "service-playbooks", files: ["service-playbook.json", "risk-ledger.csv"], command: t => `node src/agent-tools/service-playbook.mjs --token ${t}` },
  { kind: "eval-pack", dir: "eval-packs", files: ["eval-pack.json", "eval-cases.csv"], command: (t, goal) => `node src/agent-tools/eval-pack.mjs --token ${t} --goal ${goal}` },
  { kind: "conversation-kit", dir: "conversation-kits", files: ["conversation-kit.json", "conversation-queue.csv"], command: t => `node src/agent-tools/conversation-kit.mjs --source ${t} --recent 5` },
  { kind: "handoff-site", dir: "handoff-sites", files: ["handoff-site.json", "index.html"], command: t => `node src/agent-tools/handoff-site.mjs --token ${t}` },
  { kind: "launch-gate", dir: "launch-gates", files: ["launch-gate.json", "gate-findings.csv"], command: (t, goal) => `node src/agent-tools/launch-gate.mjs --token ${t} --goal ${goal}` },
  { kind: "owner-binder", dir: "owner-binders", files: ["owner-binder.json", "owner-binder.md"], command: (t, goal) => `node src/agent-tools/owner-binder.mjs --token ${t} --goal ${goal}` },
  { kind: "owner-intake", dir: "owner-intakes", files: ["owner-intake.json", "owner-intake.md"], command: (t, goal) => `node src/agent-tools/owner-intake.mjs --token ${t} --goal ${goal}` },
  { kind: "public-surface-review", dir: "public-surface-reviews", files: ["public-surface-review.json", "review-findings.csv"], command: (t, goal) => `node src/agent-tools/public-surface-review.mjs --token ${t} --goal ${goal}` },
];

const GOAL_BRIEFS = {
  activation: {
    decision: "Choose the next safe activation verb and the evidence required before a live wallet gate.",
    agenda: ["Current identity and operator facts", "Readiness and missing artifacts", "Execution boundaries", "Owner questions", "Next dry command"],
    verbs: ["profile", "open launch gate", "generate proof pack", "run activation planner", "start watchlist monitoring"],
  },
  service: {
    decision: "Decide whether the Normie is ready to become a bounded local service and what interface needs proof first.",
    agenda: ["Service promise", "Allowed inputs", "Risk ledger", "Evaluation plan", "Next local service packet"],
    verbs: ["draft route spec", "write eval pack", "open service playbook", "review public copy", "prepare handoff site"],
  },
  "public-profile": {
    decision: "Decide what a stranger can safely learn about the Normie without unverified claims.",
    agenda: ["Public claim", "Evidence source", "Unsafe language scan", "Share card", "External content gate"],
    verbs: ["generate share card", "scan public copy", "build proof pack", "open owner intake", "route to launch gate"],
  },
  conversation: {
    decision: "Choose a useful first conversation target and what context must be verified before any public reply.",
    agenda: ["Source Normie voice", "Target fit", "Outreach evidence", "Public-post boundary", "Next local draft"],
    verbs: ["build conversation kit", "map relationships", "review proof pack", "prepare prompt cards", "scan public copy"],
  },
  handoff: {
    decision: "Package enough context for another agent or human to make the next safe decision in five minutes.",
    agenda: ["Identity facts", "Artifact coverage", "Open risks", "Recipient prompts", "Safe command queue"],
    verbs: ["generate handoff site", "compile owner binder", "write agent brief", "open launch gate", "prepare daily brief"],
  },
};

const RISK_PATTERNS = [
  { id: "secret-request", severity: "block", re: /\b(private key|seed phrase|wallet\.env|wallet\.key|NET_PRIVATE_KEY|mnemonic)\b/i, why: "never request or store secret material" },
  { id: "live-execution", severity: "block", re: /\b(--send|--live|cast\s+send|forge\s+script\b.*--broadcast|submit bankr|broadcast this)\b/i, why: "live execution belongs outside briefing" },
  { id: "fund-movement", severity: "block", re: /\b(send funds|transfer funds|swap now|claim now|fund this wallet|bond tool pass now)\b/i, why: "fund movement instructions are not a briefing artifact" },
  { id: "market-advice", severity: "block", re: /\b(100x|moon|buy now|sell now|ape in|price target|guaranteed yield|risk-free)\b/i, why: "market or financial advice language" },
  { id: "placeholder", severity: "warn", re: /\b(TODO|TBD|example\.com|0xYourWalletAddress|your_key)\b/i, why: "placeholder text remains" },
  { id: "dash-char", severity: "warn", re: /[—–]/, why: "dash character is unsafe for X copy" },
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/operator-briefing-room.mjs --token <tokenId> [--goal activation|service|public-profile|conversation|handoff] [--out <dir>] [--json]
  node src/agent-tools/operator-briefing-room.mjs --tokens <id,id,...> [--goal <goal>] [--out <dir>] [--json]
  node src/agent-tools/operator-briefing-room.mjs --recent <N> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/operator-briefing-room.mjs --operator <0xWallet> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/operator-briefing-room.mjs --watchlist [--goal <goal>] [--limit N] [--out <dir>] [--json]

Creates an offline stakeholder briefing room with agenda, decision memo, evidence,
safe commands, JSON, CSV, Markdown, and HTML. No RPC. No APIs. No signing. No broadcasts.`);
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
  const backstory = String(card?.backstory || card?.persona?.backstory || "");
  const personality = String(card?.personality || card?.persona?.personality || "");
  return {
    tokenId: String(row.tokenId ?? card?.tokenId),
    name: String(card?.name || row.name || `Normie #${row.tokenId}`),
    type: String(card?.type || row.type || attrs.Type || "Unknown"),
    agentId: row.agentId ? String(row.agentId) : (card?.agentId ? String(card.agentId) : "unknown"),
    operator: String(row.registeredBy || card?.registeredBy || "unknown"),
    tagline: String(card?.tagline || row.tagline || ""),
    backstoryWords: backstory ? backstory.split(/\s+/).filter(Boolean).length : 0,
    personalityWords: personality ? personality.split(/\s+/).filter(Boolean).length : 0,
    hasCard: Boolean(card && Object.keys(card).length),
    missingFromCensus: Boolean(row.missingFromCensus),
  };
}

function artifactStatus(tokenId, goal) {
  return ARTIFACTS.map(a => {
    const base = path.join(DATA_DIR, a.dir, `token-${tokenId}`);
    const files = a.files.map(f => path.join(base, f));
    const present = files.filter(fs.existsSync);
    return {
      kind: a.kind,
      present: present.length,
      expected: files.length,
      status: present.length === files.length ? "present" : (present.length ? "partial" : "missing"),
      files: present.map(p => path.relative(ROOT, p)),
      command: a.command(tokenId, goal),
    };
  });
}

function riskScan(text) {
  return RISK_PATTERNS.filter(p => p.re.test(text)).map(p => ({ id: p.id, severity: p.severity, why: p.why }));
}

function readiness(agent, artifacts, goal) {
  const requiredByGoal = {
    activation: ["owner-kit", "decision-board", "launch-gate", "owner-intake"],
    service: ["service-playbook", "eval-pack", "owner-binder", "launch-gate"],
    "public-profile": ["share-card", "proof-pack", "public-surface-review", "launch-gate"],
    conversation: ["agent-brief", "conversation-kit", "public-surface-review", "owner-intake"],
    handoff: ["handoff-site", "owner-binder", "agent-brief", "launch-gate"],
  };
  const required = new Set(requiredByGoal[goal] || []);
  const presentRequired = artifacts.filter(a => required.has(a.kind) && a.status === "present");
  const cardPoint = agent.hasCard ? 1 : 0;
  const censusPoint = agent.missingFromCensus ? 0 : 1;
  const coveragePoint = Math.min(3, presentRequired.length);
  const score = cardPoint + censusPoint + coveragePoint;
  const level = score >= 5 ? "brief-ready" : score >= 3 ? "needs-evidence" : "intake-first";
  const nextMissing = artifacts.find(a => required.has(a.kind) && a.status !== "present") || artifacts.find(a => a.status !== "present");
  return { score, max: 5, level, required: [...required], presentRequired: presentRequired.map(a => a.kind), nextMissing };
}

function buildAgentBrief(agent, goal) {
  const artifacts = artifactStatus(agent.tokenId, goal);
  const ready = readiness(agent, artifacts, goal);
  const goalBrief = GOAL_BRIEFS[goal];
  const evidence = [
    { field: "census", value: agent.missingFromCensus ? "missing fallback row" : "latest local census row", status: agent.missingFromCensus ? "warn" : "ok" },
    { field: "agent-card", value: agent.hasCard ? "local card present" : "no local agent card", status: agent.hasCard ? "ok" : "warn" },
    { field: "operator", value: agent.operator, status: /^0x[a-fA-F0-9]{40}$/.test(agent.operator) ? "ok" : "warn" },
    { field: "artifact-coverage", value: `${artifacts.filter(a => a.status === "present").length}/${artifacts.length} complete`, status: ready.level === "brief-ready" ? "ok" : "warn" },
  ];
  const questions = ownerQuestions(agent, ready, goal);
  const commands = safeCommands(agent.tokenId, ready, goal);
  const memoLines = [
    `Decision: ${goalBrief.decision}`,
    `Recommendation: ${recommendation(ready, goal)}`,
    `Primary next verb: ${commands[0]?.purpose || "generate missing local evidence"}.`,
  ];
  const risks = riskScan([...memoLines, ...questions.map(q => q.question), ...commands.map(c => c.command)].join("\n"));
  return { agent, goal, artifacts, readiness: ready, evidence, agenda: goalBrief.agenda, questions, commands, memoLines, risks };
}

function ownerQuestions(agent, ready, goal) {
  const common = [
    { priority: "P0", question: `Who owns the next decision for Normie #${agent.tokenId}, and should this packet stay local-only?`, answerTemplate: "Owner / reviewer / deadline / local-only yes-no" },
    { priority: "P0", question: "Which evidence file should a reviewer open first before approving any next step?", answerTemplate: "Path to local JSON/Markdown/HTML artifact" },
  ];
  const goalSpecific = {
    activation: ["Which activation step is desired first: profile, TBA planning, funding estimate, Tool Pass review, or watchlist?", "What live action is explicitly out of scope for this briefing?"],
    service: ["What bounded service should this Normie provide, and what inputs must it refuse?", "What receipt should every service response write for another agent to audit?"],
    "public-profile": ["What one public claim is safe to make from local evidence today?", "Which claims must wait for live proof or operator approval?"],
    conversation: ["Who is the intended counterparty, and what useful ask is being made?", "Which target facts are verified locally rather than inferred from vibes?"],
    handoff: ["Who receives the handoff, and what decision should they make in five minutes?", "Which owner-only details should be excluded from the packet?"],
  }[goal].map((question, i) => ({ priority: i === 0 ? "P1" : "P2", question, answerTemplate: "Write a concrete answer before leaving the local briefing room" }));
  if (ready.nextMissing) {
    goalSpecific.push({ priority: "P1", question: `Can we generate the missing ${ready.nextMissing.kind} packet before briefing?`, answerTemplate: ready.nextMissing.command });
  }
  return [...common, ...goalSpecific];
}

function safeCommands(tokenId, ready, goal) {
  const cmds = [];
  if (ready.nextMissing) cmds.push({ purpose: `generate missing ${ready.nextMissing.kind}`, command: ready.nextMissing.command });
  cmds.push({ purpose: "rerun this briefing", command: `node src/agent-tools/operator-briefing-room.mjs --token ${tokenId} --goal ${goal}` });
  cmds.push({ purpose: "open launch gate", command: `node src/agent-tools/launch-gate.mjs --token ${tokenId} --goal ${goal}` });
  cmds.push({ purpose: "review public copy", command: `node src/agent-tools/public-surface-review.mjs --token ${tokenId} --goal ${goal}` });
  return dedupeBy(cmds, x => x.command);
}

function dedupeBy(items, keyFn) {
  const seen = new Set();
  return items.filter(item => { const k = keyFn(item); if (seen.has(k)) return false; seen.add(k); return true; });
}

function recommendation(ready, goal) {
  if (ready.level === "brief-ready") return `Proceed to a supervised ${goal} review using the local evidence bundle; do not execute live actions from this tool.`;
  if (ready.level === "needs-evidence") return `Generate ${ready.nextMissing?.kind || "the missing evidence packet"} before asking a reviewer for ${goal} approval.`;
  return "Start with identity/card evidence and owner intake before any public, wallet, or service decision.";
}

function renderMarkdown(packet) {
  const lines = [];
  lines.push(`# Normies Operator Briefing Room`);
  lines.push("");
  lines.push(`Generated: ${packet.generatedAt}`);
  lines.push(`Selector: ${packet.selector}`);
  lines.push(`Goal: ${packet.goal}`);
  lines.push(`Packet hash: ${packet.packetHash}`);
  lines.push("");
  lines.push(`## Boundaries`);
  for (const b of BOUNDARIES) lines.push(`- ${b}`);
  lines.push("");
  lines.push(`## Briefing agenda`);
  for (const item of GOAL_BRIEFS[packet.goal].agenda) lines.push(`- ${item}`);
  lines.push("");
  lines.push(`## Decision memo`);
  for (const agent of packet.agents) {
    lines.push("");
    lines.push(`### ${agent.agent.name} (#${agent.agent.tokenId})`);
    lines.push(`- Type: ${agent.agent.type}`);
    lines.push(`- Agent ID: ${agent.agent.agentId}`);
    lines.push(`- Operator: ${agent.agent.operator}`);
    lines.push(`- Readiness: ${agent.readiness.level} (${agent.readiness.score}/${agent.readiness.max})`);
    for (const m of agent.memoLines) lines.push(`- ${m}`);
  }
  lines.push("");
  lines.push(`## Evidence table`);
  lines.push(`| Token | Field | Status | Value |`);
  lines.push(`|---|---|---|---|`);
  for (const agent of packet.agents) for (const e of agent.evidence) lines.push(`| ${agent.agent.tokenId} | ${e.field} | ${e.status} | ${String(e.value).replace(/\|/g, "/")} |`);
  lines.push("");
  lines.push(`## Owner questions`);
  for (const agent of packet.agents) {
    lines.push("");
    lines.push(`### #${agent.agent.tokenId}`);
    for (const q of agent.questions) lines.push(`- ${q.priority}: ${q.question}  \n  Answer template: ${q.answerTemplate}`);
  }
  lines.push("");
  lines.push(`## Safe command queue`);
  lines.push(`These commands are dry/local review commands. They do not sign, broadcast, fund, bond, deploy, or post.`);
  for (const agent of packet.agents) {
    lines.push("");
    lines.push(`### #${agent.agent.tokenId}`);
    for (const c of agent.commands) lines.push(`- ${c.purpose}: \`${c.command}\``);
  }
  lines.push("");
  lines.push(`## Artifact coverage`);
  for (const agent of packet.agents) {
    lines.push("");
    lines.push(`### #${agent.agent.tokenId}`);
    lines.push(`| Artifact | Status | Present | Next command |`);
    lines.push(`|---|---|---:|---|`);
    for (const a of agent.artifacts) lines.push(`| ${a.kind} | ${a.status} | ${a.present}/${a.expected} | \`${a.command}\` |`);
  }
  lines.push("");
  lines.push(`## Safety scan`);
  const allRisks = packet.agents.flatMap(a => a.risks.map(r => ({ tokenId: a.agent.tokenId, ...r })));
  if (!allRisks.length) lines.push("No hard safety patterns detected in the briefing packet.");
  else for (const r of allRisks) lines.push(`- #${r.tokenId}: ${r.severity} ${r.id} (${r.why})`);
  lines.push("");
  return `${lines.join("\n")}\n`;
}

function renderCsv(packet) {
  const rows = [["tokenId", "name", "goal", "readiness", "score", "nextCommand", "risks"]];
  for (const a of packet.agents) rows.push([
    a.agent.tokenId,
    a.agent.name,
    packet.goal,
    a.readiness.level,
    `${a.readiness.score}/${a.readiness.max}`,
    a.commands[0]?.command || "",
    a.risks.map(r => r.id).join(";"),
  ]);
  return `${rows.map(r => r.map(csv).join(",")).join("\n")}\n`;
}

function renderHtml(packet, md) {
  const cards = packet.agents.map(a => `
    <section class="card">
      <h2>${esc(a.agent.name)} <span>#${esc(a.agent.tokenId)}</span></h2>
      <p class="meta">${esc(a.agent.type)} | readiness ${esc(a.readiness.level)} ${a.readiness.score}/${a.readiness.max}</p>
      <p>${esc(a.memoLines.join(" "))}</p>
      <h3>Next safe commands</h3>
      <ol>${a.commands.map(c => `<li><strong>${esc(c.purpose)}</strong><br><code>${esc(c.command)}</code></li>`).join("")}</ol>
      <h3>Questions</h3>
      <ul>${a.questions.map(q => `<li><strong>${esc(q.priority)}</strong> ${esc(q.question)}</li>`).join("")}</ul>
    </section>`).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Normies Operator Briefing Room</title>
<style>
  :root { color-scheme: dark; --bg:#101214; --panel:#181b20; --ink:#e5e0d7; --muted:#a9a096; --line:#30343a; --accent:#c8b88a; }
  body { margin:0; font:16px/1.5 ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif; background:var(--bg); color:var(--ink); }
  main { max-width:1080px; margin:0 auto; padding:32px 20px 56px; }
  h1,h2,h3 { letter-spacing:-0.02em; }
  .meta, .boundary { color:var(--muted); }
  .grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(280px, 1fr)); gap:16px; }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:16px; padding:18px; }
  code { white-space:pre-wrap; color:var(--accent); }
  pre { background:#0b0d0f; border:1px solid var(--line); border-radius:12px; padding:16px; overflow:auto; }
</style>
</head>
<body><main>
<h1>Normies Operator Briefing Room</h1>
<p class="meta">Generated ${esc(packet.generatedAt)} | ${esc(packet.selector)} | ${esc(packet.goal)} | ${esc(packet.packetHash)}</p>
<section class="card"><h2>Boundaries</h2><ul>${BOUNDARIES.map(b => `<li>${esc(b)}</li>`).join("")}</ul></section>
<h2>Agent briefings</h2>
<div class="grid">${cards}</div>
<h2>Markdown packet</h2>
<pre>${esc(md)}</pre>
</main></body></html>`;
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const latest = latestJson(CENSUS_DIR);
    if (!latest) throw new Error("No census snapshots found in data/census");
    const rows = censusRows(latest.data);
    const cards = loadCards();
    const selected = selectRows(opts, rows);
    if (!selected.rows.length) throw new Error("Selector matched no agents in local data");
    const agents = selected.rows.map(row => normalizeAgent(row, cards.get(String(row.tokenId)) || null)).map(agent => buildAgentBrief(agent, opts.goal));
    const generatedAt = new Date().toISOString();
    const packetCore = { generatedAt, selector: selected.selector, goal: opts.goal, censusSnapshot: path.relative(ROOT, latest.path), agents };
    const hash = shortHash(JSON.stringify(packetCore));
    const outDir = path.join(opts.out, `${selected.selector}-${opts.goal}-${hash}`);
    const packet = { ...packetCore, packetHash: hash, outputDir: path.relative(ROOT, outDir), files: {} };
    const md = renderMarkdown(packet);
    const csvBody = renderCsv(packet);
    const html = renderHtml(packet, md);
    const jsonPath = path.join(outDir, "operator-briefing-room.json");
    const mdPath = path.join(outDir, "operator-briefing-room.md");
    const csvPath = path.join(outDir, "briefing-decisions.csv");
    const htmlPath = path.join(outDir, "index.html");
    const commandsPath = path.join(outDir, "safe-command-queue.txt");
    packet.files = {
      json: path.relative(ROOT, jsonPath),
      markdown: path.relative(ROOT, mdPath),
      csv: path.relative(ROOT, csvPath),
      html: path.relative(ROOT, htmlPath),
      commands: path.relative(ROOT, commandsPath),
    };
    const commandLines = agents.flatMap(a => [`# ${a.agent.name} #${a.agent.tokenId}`, ...a.commands.map(c => `${c.command}  # ${c.purpose}`), ""]);
    write(jsonPath, `${JSON.stringify(packet, null, 2)}\n`);
    write(mdPath, md);
    write(csvPath, csvBody);
    write(htmlPath, html);
    write(commandsPath, `${commandLines.join("\n")}\n`);
    if (opts.json) console.log(JSON.stringify({ outputDir: packet.outputDir, files: packet.files, agents: agents.map(a => ({ tokenId: a.agent.tokenId, readiness: a.readiness.level, score: a.readiness.score, nextCommand: a.commands[0]?.command })) }, null, 2));
    else {
      console.log(`Operator briefing room written: ${packet.outputDir}`);
      for (const a of agents) console.log(`#${a.agent.tokenId} ${a.readiness.level} ${a.readiness.score}/${a.readiness.max} next: ${a.commands[0]?.command}`);
    }
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

main();
