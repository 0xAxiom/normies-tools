#!/usr/bin/env node
/**
 * handoff-audit.mjs - Offline recipient-readiness audit for Normies handoff packets.
 *
 * A Normie owner can already generate many local packets. This tool answers the
 * next practical question: "is this bundle safe and complete enough to hand to
 * another agent or human operator?" It scans generated artifacts for a token,
 * token set, recent agents, operator fleet, or watchlist; scores handoff
 * readiness; finds missing recipient context, unsafe executable language,
 * evidence gaps, stale files, and missing local packets; then writes a repair
 * queue in Markdown/HTML/JSON/CSV plus a rerunnable safe command script.
 *
 * No RPC. No APIs. No private keys. No signing. No broadcasts. No social posts.
 * It only reads repository-local data and writes local audit files.
 *
 * Usage:
 *   node src/agent-tools/handoff-audit.mjs --token 7593
 *   node src/agent-tools/handoff-audit.mjs --tokens 7593,6440 --goal service --json
 *   node src/agent-tools/handoff-audit.mjs --recent 5 --goal handoff
 *   node src/agent-tools/handoff-audit.mjs --operator 0x... --limit 8
 *   node src/agent-tools/handoff-audit.mjs --watchlist --goal activation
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
const DEFAULT_OUT = path.join(DATA_DIR, "handoff-audits");
const MAX_TOKEN = 9999;
const GOALS = new Set(["handoff", "activation", "service", "conversation", "public-profile"]);

const BOUNDARIES = [
  "handoff-audit.mjs is offline and local-file only.",
  "It does not call RPC or APIs, read wallets, sign, broadcast, fund, bond, deploy, transfer, or post.",
  "PASS means the local packet is ready for a human or agent review, not permission to execute live actions.",
  "Any command marked live, signer-backed, Bankr-submit, wallet, funding, bond, deploy, or post remains outside this audit's authority.",
];

const REQUIRED_PACKETS = {
  handoff: [
    { kind: "agent-brief", dir: "agent-briefs", files: ["agent-brief.json", "agent-brief.md"], command: t => `node src/agent-tools/agent-brief.mjs ${t}` },
    { kind: "handoff-site", dir: "handoff-sites", files: ["handoff-site.json", "index.html", "safe-commands.sh"], command: t => `node src/agent-tools/handoff-site.mjs --token ${t}` },
    { kind: "owner-binder", dir: "owner-binders", files: ["owner-binder.json", "owner-binder.md", "safe-commands.sh"], command: t => `node src/agent-tools/owner-binder.mjs --token ${t} --goal handoff` },
    { kind: "launch-gate", dir: "launch-gates", files: ["launch-gate.json", "launch-gate.md", "safe-commands.sh"], command: t => `node src/agent-tools/launch-gate.mjs --token ${t} --goal handoff` },
  ],
  activation: [
    { kind: "owner-kit", dir: "owner-kits", files: ["owner-kit.json", "README.md"], command: t => `node src/agent-tools/owner-kit.mjs --token ${t}` },
    { kind: "activation-rehearsal", dir: "activation-rehearsals", files: ["activation-rehearsal.json", "activation-rehearsal.md", "safe-commands.sh"], command: t => `node src/agent-tools/activation-rehearsal.mjs --token ${t}` },
    { kind: "launch-gate", dir: "launch-gates", files: ["launch-gate.json", "launch-gate.md", "safe-commands.sh"], command: t => `node src/agent-tools/launch-gate.mjs --token ${t} --goal activation` },
    { kind: "proof-pack", dir: "proof-packs", files: ["proof-pack.json", "proof-pack.md", "claim-ledger.csv"], command: t => `node src/agent-tools/proof-pack.mjs --token ${t}` },
  ],
  service: [
    { kind: "service-playbook", dir: "service-playbooks", files: ["service-playbook.json", "service-playbook.md", "risk-ledger.csv"], command: t => `node src/agent-tools/service-playbook.mjs --token ${t}` },
    { kind: "eval-pack", dir: "eval-packs", files: ["eval-pack.json", "eval-cases.csv", "safe-commands.sh"], command: t => `node src/agent-tools/eval-pack.mjs --token ${t} --goal service` },
    { kind: "public-surface-review", dir: "public-surface-reviews", files: ["public-surface-review.json", "review-findings.csv"], command: t => `node src/agent-tools/public-surface-review.mjs --token ${t} --goal service` },
    { kind: "launch-gate", dir: "launch-gates", files: ["launch-gate.json", "launch-gate.md"], command: t => `node src/agent-tools/launch-gate.mjs --token ${t} --goal service` },
  ],
  conversation: [
    { kind: "agent-brief", dir: "agent-briefs", files: ["agent-brief.json", "agent-brief.md"], command: t => `node src/agent-tools/agent-brief.mjs ${t}` },
    { kind: "conversation-kit", dir: "conversation-kits", files: ["conversation-kit.json", "conversation-queue.csv", "safe-commands.sh"], command: t => `node src/agent-tools/conversation-kit.mjs --source ${t} --recent 5` },
    { kind: "relationship-map", dir: "relationship-maps", files: ["relationship-map.json", "outreach-routes.csv", "safe-commands.sh"], command: t => `node src/agent-tools/relationship-map.mjs --token ${t}` },
    { kind: "public-surface-review", dir: "public-surface-reviews", files: ["public-surface-review.json", "review-findings.csv"], command: t => `node src/agent-tools/public-surface-review.mjs --token ${t} --goal conversation` },
  ],
  "public-profile": [
    { kind: "share-card", dir: "share-cards", files: ["share-card.json", "index.html", "public-copy-drafts.txt"], command: t => `node src/agent-tools/share-card.mjs --token ${t}` },
    { kind: "proof-pack", dir: "proof-packs", files: ["proof-pack.json", "claim-ledger.csv"], command: t => `node src/agent-tools/proof-pack.mjs --token ${t}` },
    { kind: "public-surface-review", dir: "public-surface-reviews", files: ["public-surface-review.json", "review-findings.csv"], command: t => `node src/agent-tools/public-surface-review.mjs --token ${t} --goal public-profile` },
    { kind: "launch-gate", dir: "launch-gates", files: ["launch-gate.json", "launch-gate.md"], command: t => `node src/agent-tools/launch-gate.mjs --token ${t} --goal public-profile` },
  ],
};

const TEXT_FILE_EXT = new Set([".md", ".txt", ".csv", ".json", ".html", ".sh"]);
const TEXT_FILE_NAMES = new Set(["README", "readme"]);

const HARD_PATTERNS = [
  { id: "secret-material", severity: "block", re: /\b(private key|seed phrase|wallet\.env|wallet\.key|NET_PRIVATE_KEY|mnemonic)\b/i, why: "handoffs must never request or expose secret material" },
  { id: "live-transaction", severity: "block", re: /\b(--send|--live|cast\s+send|forge\s+script\b.*--broadcast|broadcast this|submit bankr|bankr submit)\b/i, why: "live transaction paths are outside an autonomous/local handoff" },
  { id: "fund-movement", severity: "block", re: /\b(send funds|transfer funds|fund this wallet|swap now|claim now|bond tool pass now|move treasury)\b/i, why: "fund movement language requires operator approval" },
  { id: "publish-command", severity: "block", re: /\b(tweet now|post now|publish now|reply live|open composer and post)\b/i, why: "public posting must use the external content gate" },
  { id: "market-advice", severity: "block", re: /\b(100x|to the moon|buy now|sell now|ape in|price target|guaranteed yield|risk-free)\b/i, why: "financial promotion is not safe handoff copy" },
  { id: "placeholder", severity: "warn", re: /\b(TODO|TBD|example\.com|0xYourWalletAddress|your_key|fill me in)\b/i, why: "placeholder text weakens recipient handoff" },
  { id: "dash-char", severity: "warn", re: /[—–]/, why: "dash character is unsafe in downstream X copy" },
  { id: "shell-bang", severity: "warn", re: /!/, why: "exclamation can trip public-content shell metachar gates" },
];

const RECIPIENT_HINTS = [
  { id: "identity", re: /\b(token\s*id|normie|agent\s*id|name|type)\b/i },
  { id: "boundary", re: /\b(no rpc|no api|offline|no signing|no broadcasts?|dry-run|safe command)\b/i },
  { id: "next-command", re: /\bnode src\/agent-tools\/[\w-]+\.mjs\b/i },
  { id: "evidence", re: /\b(evidence|receipt|source|census|agent card|snapshot|claim ledger)\b/i },
  { id: "owner-question", re: /\b(owner question|ask owner|operator question|missing context|needs answer)\b/i },
  { id: "recipient-prompt", re: /\b(prompt|system prompt|handoff|agent instruction|recipient)\b/i },
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/handoff-audit.mjs --token <tokenId> [--goal handoff|activation|service|conversation|public-profile] [--out <dir>] [--json]
  node src/agent-tools/handoff-audit.mjs --tokens <id,id,...> [--goal <goal>] [--out <dir>] [--json]
  node src/agent-tools/handoff-audit.mjs --recent <N> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/handoff-audit.mjs --operator <0xWallet> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/handoff-audit.mjs --watchlist [--goal <goal>] [--limit N] [--out <dir>] [--json]

Builds an offline recipient-readiness audit with missing packets, safety findings,
repair commands, JSON, CSV, Markdown, and HTML. No RPC. No APIs. No signing.`);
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
  if (!opts.help && !GOALS.has(opts.goal)) throw new Error("--goal must be one of: handoff, activation, service, conversation, public-profile");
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

function readText(file, maxBytes = 500000) {
  try {
    const stat = fs.statSync(file);
    if (stat.size > maxBytes) return "";
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function write(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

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
  const tokenId = String(row.tokenId ?? card?.tokenId);
  return {
    tokenId,
    name: String(row.name || card?.name || `Normie #${tokenId}`),
    type: String(row.type || card?.type || card?.traits?.Type || "Unknown"),
    agentId: String(row.agentId || card?.agentId || "unknown"),
    registeredBy: String(row.registeredBy || card?.registeredBy || "unknown"),
    registeredAt: String(row.registeredAt || card?.registeredAt || "unknown"),
    txHash: String(row.txHash || card?.txHash || "unknown"),
    hasCard: Boolean(card && Object.keys(card).length),
    missingFromCensus: Boolean(row.missingFromCensus),
  };
}

function slugPart(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 64) || "audit";
}

function shortHash(text) {
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}

function csv(v) {
  return `"${String(v ?? "").replace(/"/g, '""')}"`;
}

function esc(s) {
  return String(s ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
}

function walk(dir, depth = 0, maxDepth = 5) {
  if (!fs.existsSync(dir) || depth > maxDepth) return [];
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    let stat;
    try { stat = fs.statSync(file); } catch { continue; }
    if (stat.isDirectory()) out.push(...walk(file, depth + 1, maxDepth));
    else out.push({ path: file, rel: path.relative(ROOT, file), name, stat });
  }
  return out;
}

function looksTokenSpecific(file, tokenId) {
  const rel = file.rel.toLowerCase();
  const t = String(tokenId).toLowerCase();
  if (rel.includes(`/${t}/`) || rel.includes(`-${t}-`) || rel.includes(`_${t}_`) || rel.endsWith(`-${t}.json`) || rel.endsWith(`-${t}.md`)) return true;
  const text = readText(file.path, 300000);
  return new RegExp(`\\b${t}\\b`).test(text);
}

function candidateTextFiles(dir, tokenId) {
  return walk(dir).filter(file => {
    const ext = path.extname(file.name);
    const stem = path.basename(file.name, ext);
    if (!TEXT_FILE_EXT.has(ext) && !TEXT_FILE_NAMES.has(stem)) return false;
    return looksTokenSpecific(file, tokenId);
  });
}

function packetStatus(tokenId, goal) {
  const required = REQUIRED_PACKETS[goal];
  return required.map(req => {
    const root = path.join(DATA_DIR, req.dir);
    const files = candidateTextFiles(root, tokenId);
    const allText = files.map(f => readText(f.path, 200000)).join("\n");
    const presentFiles = new Set(files.map(f => f.name));
    const requiredPresent = req.files.filter(name => presentFiles.has(name) || files.some(f => f.rel.endsWith(`/${name}`)));
    const newest = files.length ? Math.max(...files.map(f => f.stat.mtimeMs)) : null;
    const ageDays = newest ? Math.floor((Date.now() - newest) / 86400000) : null;
    return {
      kind: req.kind,
      dir: req.dir,
      status: requiredPresent.length === req.files.length ? "present" : files.length ? "partial" : "missing",
      requiredFiles: req.files,
      presentRequiredFiles: requiredPresent,
      fileCount: files.length,
      textHash: allText ? shortHash(allText) : null,
      newestAgeDays: ageDays,
      sampleFiles: files.slice(0, 6).map(f => f.rel),
      repairCommand: req.command(tokenId),
    };
  });
}

function scanSafety(tokenId, goal) {
  const dirs = [...new Set(REQUIRED_PACKETS[goal].map(r => path.join(DATA_DIR, r.dir)))];
  const findings = [];
  const hintCounts = new Map(RECIPIENT_HINTS.map(h => [h.id, 0]));
  let filesScanned = 0;
  for (const dir of dirs) {
    for (const file of candidateTextFiles(dir, tokenId)) {
      const text = readText(file.path, 300000);
      if (!text) continue;
      filesScanned += 1;
      for (const p of HARD_PATTERNS) {
        const match = text.match(p.re);
        if (match) findings.push({ tokenId, file: file.rel, severity: p.severity, id: p.id, why: p.why, excerpt: excerptAround(text, match.index ?? 0) });
      }
      for (const h of RECIPIENT_HINTS) {
        if (h.re.test(text)) hintCounts.set(h.id, (hintCounts.get(h.id) || 0) + 1);
      }
    }
  }
  return { findings, filesScanned, hintCoverage: [...hintCounts.entries()].map(([id, count]) => ({ id, count, present: count > 0 })) };
}

function excerptAround(text, idx) {
  const start = Math.max(0, idx - 60);
  const end = Math.min(text.length, idx + 120);
  return text.slice(start, end).replace(/\s+/g, " ").trim();
}

function auditAgent(agent, goal) {
  const packets = packetStatus(agent.tokenId, goal);
  const safety = scanSafety(agent.tokenId, goal);
  const missing = packets.filter(p => p.status === "missing");
  const partial = packets.filter(p => p.status === "partial");
  const stale = packets.filter(p => typeof p.newestAgeDays === "number" && p.newestAgeDays > 14);
  const blocks = safety.findings.filter(f => f.severity === "block");
  const warns = safety.findings.filter(f => f.severity === "warn");
  const missingHints = safety.hintCoverage.filter(h => !h.present).map(h => h.id);
  const score = Math.max(0, 100
    - missing.length * 22
    - partial.length * 11
    - stale.length * 4
    - blocks.length * 30
    - warns.length * 5
    - missingHints.length * 4
    - (agent.hasCard ? 0 : 8)
    - (agent.missingFromCensus ? 10 : 0));
  const decision = blocks.length || missing.length >= 2 ? "BLOCK" : score >= 80 && !blocks.length ? "READY" : "REVIEW";
  const repairQueue = [];
  for (const p of [...missing, ...partial]) repairQueue.push({ reason: `${p.kind} ${p.status}`, command: p.repairCommand });
  for (const h of missingHints.slice(0, 4)) repairQueue.push({ reason: `recipient hint missing: ${h}`, command: `node src/agent-tools/owner-binder.mjs --token ${agent.tokenId} --goal ${goal}` });
  if (blocks.length || warns.length) repairQueue.push({ reason: "safety findings present", command: `node src/agent-tools/public-surface-review.mjs --token ${agent.tokenId} --goal ${goal}` });
  return { agent, goal, score, decision, packets, safety, missingHints, repairQueue: dedupeRepair(repairQueue) };
}

function dedupeRepair(items) {
  const seen = new Set();
  return items.filter(item => {
    const key = `${item.reason}|${item.command}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function buildAudit(opts) {
  const latest = latestJson(CENSUS_DIR);
  if (!latest) throw new Error("No census snapshots found under data/census");
  const rows = censusRows(latest.data);
  const cards = loadCards();
  const selected = selectRows(opts, rows);
  if (!selected.rows.length) throw new Error("Selector matched zero Normies");
  const agents = selected.rows.slice(0, opts.limit).map(r => normalizeAgent(r, cards.get(String(r.tokenId))));
  const audits = agents.map(agent => auditAgent(agent, opts.goal));
  const blockers = audits.reduce((n, a) => n + (a.decision === "BLOCK" ? 1 : 0), 0);
  const ready = audits.reduce((n, a) => n + (a.decision === "READY" ? 1 : 0), 0);
  const review = audits.length - blockers - ready;
  return {
    generatedAt: new Date().toISOString(),
    selector: selected.selector,
    goal: opts.goal,
    source: { censusFile: path.relative(ROOT, latest.path), cardsDir: path.relative(ROOT, CARDS_DIR) },
    boundaries: BOUNDARIES,
    summary: { agents: audits.length, ready, review, blockers, avgScore: Math.round(audits.reduce((n, a) => n + a.score, 0) / audits.length) },
    audits,
  };
}

function renderMarkdown(report) {
  const lines = [];
  lines.push(`# Normies handoff audit`);
  lines.push("");
  lines.push(`Generated: ${report.generatedAt}`);
  lines.push(`Selector: ${report.selector}`);
  lines.push(`Goal: ${report.goal}`);
  lines.push(`Source: ${report.source.censusFile}`);
  lines.push("");
  lines.push(`Summary: ${report.summary.ready} READY, ${report.summary.review} REVIEW, ${report.summary.blockers} BLOCK across ${report.summary.agents} Normies. Average score ${report.summary.avgScore}.`);
  lines.push("");
  lines.push(`## Boundaries`);
  for (const b of report.boundaries) lines.push(`- ${b}`);
  lines.push("");
  lines.push(`## Audit table`);
  lines.push(`| Token | Name | Decision | Score | Missing packets | Safety findings | First repair command |`);
  lines.push(`|---:|---|---|---:|---|---:|---|`);
  for (const a of report.audits) {
    const missing = a.packets.filter(p => p.status !== "present").map(p => `${p.kind}:${p.status}`).join(", ") || "none";
    const first = a.repairQueue[0]?.command || "none";
    lines.push(`| ${a.agent.tokenId} | ${a.agent.name} | ${a.decision} | ${a.score} | ${missing} | ${a.safety.findings.length} | ${first} |`);
  }
  lines.push("");
  for (const a of report.audits) {
    lines.push(`## Normie ${a.agent.tokenId}: ${a.agent.name}`);
    lines.push("");
    lines.push(`- Decision: ${a.decision}`);
    lines.push(`- Score: ${a.score}`);
    lines.push(`- Type: ${a.agent.type}`);
    lines.push(`- Agent ID: ${a.agent.agentId}`);
    lines.push(`- Operator: ${a.agent.registeredBy}`);
    lines.push(`- Local card: ${a.agent.hasCard ? "yes" : "no"}`);
    lines.push("");
    lines.push(`### Packet coverage`);
    for (const p of a.packets) {
      lines.push(`- ${p.kind}: ${p.status} (${p.presentRequiredFiles.length}/${p.requiredFiles.length} required files, ${p.fileCount} files, age ${p.newestAgeDays ?? "n/a"}d, hash ${p.textHash ?? "none"})`);
      if (p.status !== "present") lines.push(`  - repair: ${p.repairCommand}`);
    }
    lines.push("");
    lines.push(`### Recipient context`);
    const missingHints = a.missingHints.length ? a.missingHints.join(", ") : "none";
    lines.push(`Missing hint classes: ${missingHints}`);
    lines.push("");
    lines.push(`### Safety findings`);
    if (!a.safety.findings.length) lines.push(`- none`);
    for (const f of a.safety.findings.slice(0, 20)) lines.push(`- ${f.severity.toUpperCase()} ${f.id} in ${f.file}: ${f.why}. Excerpt: ${f.excerpt}`);
    lines.push("");
    lines.push(`### Repair queue`);
    if (!a.repairQueue.length) lines.push(`- none`);
    for (const r of a.repairQueue) lines.push(`- ${r.reason}: ${r.command}`);
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

function renderCsv(report) {
  const rows = [["tokenId", "name", "goal", "decision", "score", "missing_packets", "safety_findings", "repair_count"]];
  for (const a of report.audits) rows.push([
    a.agent.tokenId,
    a.agent.name,
    a.goal,
    a.decision,
    String(a.score),
    a.packets.filter(p => p.status !== "present").map(p => `${p.kind}:${p.status}`).join(";"),
    String(a.safety.findings.length),
    String(a.repairQueue.length),
  ]);
  return `${rows.map(r => r.map(csv).join(",")).join("\n")}\n`;
}

function renderCommands(report) {
  const commands = [];
  commands.push("#!/usr/bin/env bash");
  commands.push("set -euo pipefail");
  commands.push("# Safe local repair queue generated by handoff-audit.mjs");
  commands.push("# Review before running. These commands are offline packet generators only.");
  for (const a of report.audits) {
    commands.push("");
    commands.push(`# Normie ${a.agent.tokenId} ${a.decision} score=${a.score}`);
    for (const r of a.repairQueue) commands.push(`# ${r.reason}\n${r.command}`);
  }
  return `${commands.join("\n")}\n`;
}

function renderHtml(report) {
  const rows = report.audits.map(a => `<tr><td>${esc(a.agent.tokenId)}</td><td>${esc(a.agent.name)}</td><td class="${a.decision.toLowerCase()}">${a.decision}</td><td>${a.score}</td><td>${esc(a.packets.filter(p => p.status !== "present").map(p => `${p.kind}:${p.status}`).join(", ") || "none")}</td><td>${a.safety.findings.length}</td></tr>`).join("\n");
  const cards = report.audits.map(a => `<section><h2>#${esc(a.agent.tokenId)} ${esc(a.agent.name)}</h2><p><strong>${a.decision}</strong> score ${a.score}. ${esc(a.agent.type)} operated by ${esc(a.agent.registeredBy)}.</p><h3>Repair queue</h3><ol>${a.repairQueue.map(r => `<li><code>${esc(r.command)}</code><br><small>${esc(r.reason)}</small></li>`).join("") || "<li>none</li>"}</ol><h3>Safety findings</h3><ul>${a.safety.findings.map(f => `<li><strong>${esc(f.severity)} ${esc(f.id)}</strong> ${esc(f.file)}: ${esc(f.why)}</li>`).join("") || "<li>none</li>"}</ul></section>`).join("\n");
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Normies handoff audit</title><style>
body{font-family:Inter,system-ui,sans-serif;background:#101112;color:#e7e3d8;margin:0;padding:32px}a{color:#c8b98b}table{border-collapse:collapse;width:100%;margin:20px 0}th,td{border:1px solid #333;padding:8px;text-align:left}th{background:#1b1d1f}.ready{color:#9bd59b}.review{color:#e5c36a}.block{color:#ff8f8f}code{background:#1b1d1f;padding:2px 4px;border-radius:4px}section{border:1px solid #303236;margin:18px 0;padding:18px;border-radius:10px;background:#151719}</style></head>
<body><h1>Normies handoff audit</h1><p>Generated ${esc(report.generatedAt)} for ${esc(report.selector)} / ${esc(report.goal)}.</p><p>${report.summary.ready} READY, ${report.summary.review} REVIEW, ${report.summary.blockers} BLOCK. Average score ${report.summary.avgScore}.</p><table><thead><tr><th>Token</th><th>Name</th><th>Decision</th><th>Score</th><th>Missing</th><th>Findings</th></tr></thead><tbody>${rows}</tbody></table>${cards}</body></html>\n`;
}

function writeReport(report, opts) {
  const dir = path.join(opts.out, `${new Date().toISOString().replace(/[:.]/g, "-")}-${slugPart(report.selector)}-${slugPart(report.goal)}`);
  write(path.join(dir, "handoff-audit.json"), `${JSON.stringify(report, null, 2)}\n`);
  write(path.join(dir, "handoff-audit.md"), renderMarkdown(report));
  write(path.join(dir, "handoff-audit.csv"), renderCsv(report));
  write(path.join(dir, "safe-repair-commands.sh"), renderCommands(report));
  write(path.join(dir, "index.html"), renderHtml(report));
  fs.chmodSync(path.join(dir, "safe-repair-commands.sh"), 0o755);
  return dir;
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const report = buildAudit(opts);
    const dir = writeReport(report, opts);
    if (opts.json) {
      console.log(JSON.stringify({ ...report.summary, goal: report.goal, selector: report.selector, outDir: path.relative(ROOT, dir) }, null, 2));
    } else {
      console.log(`Normies handoff audit written: ${path.relative(ROOT, dir)}`);
      console.log(`Decision summary: READY=${report.summary.ready} REVIEW=${report.summary.review} BLOCK=${report.summary.blockers} avgScore=${report.summary.avgScore}`);
      for (const a of report.audits.slice(0, 8)) console.log(`#${a.agent.tokenId} ${a.decision} score=${a.score} repairs=${a.repairQueue.length}`);
    }
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

main();
