#!/usr/bin/env node
/**
 * health-monitor.mjs - Offline Normies activation health monitor.
 *
 * Turns a token, token set, operator, recent agents, or watchlist into a local
 * status board with freshness checks, artifact coverage, safety findings, owner
 * questions, and rerunnable safe commands. It is a watch/alert surface a fresh
 * clone can run repeatedly to compare whether a Normie activation/handoff/service
 * packet is READY, REVIEW, or BLOCK before any wallet, funding, Tool Pass, deploy,
 * signing, public-posting, or on-chain action.
 *
 * No RPC. No APIs. No private keys. No signing. No broadcasts. No social posts.
 * It only reads repository-local data and writes local report files.
 *
 * Usage:
 *   node src/agent-tools/health-monitor.mjs --token 7593 --goal activation
 *   node src/agent-tools/health-monitor.mjs --tokens 7593,6440 --goal service --json
 *   node src/agent-tools/health-monitor.mjs --recent 5 --goal handoff
 *   node src/agent-tools/health-monitor.mjs --operator 0x... --goal public-profile --limit 8
 *   node src/agent-tools/health-monitor.mjs --watchlist --goal conversation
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
const WATCH_SNAP_DIR = path.join(DATA_DIR, "watchlist", "snapshots");
const DEFAULT_OUT = path.join(DATA_DIR, "health-monitors");
const MAX_TOKEN = 9999;
const GOALS = new Set(["activation", "service", "public-profile", "conversation", "handoff"]);

const BOUNDARIES = [
  "health-monitor.mjs is offline and local-file only.",
  "It does not call RPC or APIs, read wallets, sign, broadcast, fund, bond, deploy, transfer, or post.",
  "READY means local evidence is organized for review, not permission to execute a live action.",
  "Any wallet, Tool Pass, funding, deployment, public posting, or on-chain write must go through a separate explicit gate.",
];

const GOAL_PACKETS = {
  activation: [
    { kind: "owner-kit", dir: "owner-kits", files: ["owner-kit.json", "README.md"], command: t => `node src/agent-tools/owner-kit.mjs --token ${t}` },
    { kind: "daily-brief", dir: "daily-briefs", files: ["daily-brief.json", "daily-brief.md"], command: t => `node src/agent-tools/daily-brief.mjs --token ${t}` },
    { kind: "activation-rehearsal", dir: "activation-rehearsals", files: ["activation-rehearsal.json", "activation-rehearsal.md"], command: t => `node src/agent-tools/activation-rehearsal.mjs --token ${t}` },
    { kind: "launch-gate", dir: "launch-gates", files: ["launch-gate.json", "launch-gate.md"], command: t => `node src/agent-tools/launch-gate.mjs --token ${t} --goal activation` },
  ],
  service: [
    { kind: "service-playbook", dir: "service-playbooks", files: ["service-playbook.json", "service-playbook.md"], command: t => `node src/agent-tools/service-playbook.mjs --token ${t}` },
    { kind: "eval-pack", dir: "eval-packs", files: ["eval-pack.json", "eval-cases.csv"], command: t => `node src/agent-tools/eval-pack.mjs --token ${t} --goal service` },
    { kind: "public-surface-review", dir: "public-surface-reviews", files: ["public-surface-review.json", "review-findings.csv"], command: t => `node src/agent-tools/public-surface-review.mjs --token ${t} --goal service` },
    { kind: "launch-gate", dir: "launch-gates", files: ["launch-gate.json", "launch-gate.md"], command: t => `node src/agent-tools/launch-gate.mjs --token ${t} --goal service` },
  ],
  "public-profile": [
    { kind: "share-card", dir: "share-cards", files: ["share-card.json", "public-copy-drafts.txt"], command: t => `node src/agent-tools/share-card.mjs --token ${t}` },
    { kind: "proof-pack", dir: "proof-packs", files: ["proof-pack.json", "claim-ledger.csv"], command: t => `node src/agent-tools/proof-pack.mjs --token ${t}` },
    { kind: "public-surface-review", dir: "public-surface-reviews", files: ["public-surface-review.json", "review-findings.csv"], command: t => `node src/agent-tools/public-surface-review.mjs --token ${t} --goal public-profile` },
    { kind: "launch-gate", dir: "launch-gates", files: ["launch-gate.json", "launch-gate.md"], command: t => `node src/agent-tools/launch-gate.mjs --token ${t} --goal public-profile` },
  ],
  conversation: [
    { kind: "agent-brief", dir: "agent-briefs", files: ["agent-brief.json", "agent-brief.md"], command: t => `node src/agent-tools/agent-brief.mjs ${t}` },
    { kind: "conversation-kit", dir: "conversation-kits", files: ["conversation-kit.json", "conversation-queue.csv"], command: t => `node src/agent-tools/conversation-kit.mjs --source ${t} --recent 5` },
    { kind: "relationship-map", dir: "relationship-maps", files: ["relationship-map.json", "outreach-routes.csv"], command: t => `node src/agent-tools/relationship-map.mjs --token ${t}` },
    { kind: "public-surface-review", dir: "public-surface-reviews", files: ["public-surface-review.json", "review-findings.csv"], command: t => `node src/agent-tools/public-surface-review.mjs --token ${t} --goal conversation` },
  ],
  handoff: [
    { kind: "agent-brief", dir: "agent-briefs", files: ["agent-brief.json", "agent-brief.md"], command: t => `node src/agent-tools/agent-brief.mjs ${t}` },
    { kind: "handoff-site", dir: "handoff-sites", files: ["handoff-site.json", "index.html"], command: t => `node src/agent-tools/handoff-site.mjs --token ${t}` },
    { kind: "owner-binder", dir: "owner-binders", files: ["owner-binder.json", "owner-binder.md"], command: t => `node src/agent-tools/owner-binder.mjs --token ${t} --goal handoff` },
    { kind: "handoff-audit", dir: "handoff-audits", files: ["handoff-audit.json", "handoff-audit.md"], command: t => `node src/agent-tools/handoff-audit.mjs --token ${t} --goal handoff` },
  ],
};

const SAFETY_PATTERNS = [
  { id: "secret-material", severity: "block", re: /\b(private key|seed phrase|wallet\.env|wallet\.key|NET_PRIVATE_KEY|mnemonic)\b/i, why: "local packet must not expose or request secrets" },
  { id: "live-transaction", severity: "block", re: /\b(--send|--live|cast\s+send|forge\s+script\b.*--broadcast|submit bankr|bankr submit|broadcast this)\b/i, why: "live execution belongs outside this monitor" },
  { id: "fund-movement", severity: "block", re: /\b(send funds|transfer funds|fund this wallet|swap now|claim now|bond tool pass now|move treasury)\b/i, why: "fund movement requires operator approval" },
  { id: "public-post", severity: "block", re: /\b(tweet now|post now|publish now|reply live|open composer and post)\b/i, why: "public posting requires the external content gate" },
  { id: "market-advice", severity: "block", re: /\b(100x|to the moon|buy now|sell now|ape in|price target|guaranteed yield|risk-free)\b/i, why: "financial promotion is not safe owner copy" },
  { id: "placeholder", severity: "warn", re: /\b(TODO|TBD|example\.com|0xYourWalletAddress|your_key|fill me in)\b/i, why: "placeholder weakens rerunnable owner packets" },
  { id: "dash-char", severity: "warn", re: /[—–]/, why: "dash characters can trip downstream public-content gates" },
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/health-monitor.mjs --token <tokenId> [--goal activation|service|public-profile|conversation|handoff] [--max-age-days N] [--out <dir>] [--json]
  node src/agent-tools/health-monitor.mjs --tokens <id,id,...> [--goal <goal>] [--out <dir>] [--json]
  node src/agent-tools/health-monitor.mjs --recent <N> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/health-monitor.mjs --operator <0xWallet> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/health-monitor.mjs --watchlist [--goal <goal>] [--limit N] [--out <dir>] [--json]

Creates an offline activation health monitor with status, freshness, missing
packets, safety findings, owner questions, JSON, CSV, Markdown, HTML, and safe
commands. No RPC. No APIs. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, operator: null, watchlist: false, limit: 10, goal: "activation", maxAgeDays: 7, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--token") opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === "--tokens") opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === "--recent") opts.recent = parsePositiveInt(requireValue(argv, ++i, a), "--recent", 100);
    else if (a === "--operator") opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === "--watchlist") opts.watchlist = true;
    else if (a === "--limit") opts.limit = parsePositiveInt(requireValue(argv, ++i, a), "--limit", 250);
    else if (a === "--goal") opts.goal = normalizeGoal(requireValue(argv, ++i, a));
    else if (a === "--max-age-days") opts.maxAgeDays = parsePositiveInt(requireValue(argv, ++i, a), "--max-age-days", 365);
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

function readText(file, maxBytes = 350000) {
  try {
    const stat = fs.statSync(file);
    if (stat.size > maxBytes) return "";
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } }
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
    tagline: String(card?.tagline || row.tagline || ""),
    hasCard: Boolean(card),
    missingFromCensus: Boolean(row.missingFromCensus),
  };
}

function findTokenSnapshot(tokenId) {
  if (!fs.existsSync(WATCH_SNAP_DIR)) return null;
  const files = fs.readdirSync(WATCH_SNAP_DIR).filter(f => f.endsWith(".json")).sort().reverse();
  for (const file of files) {
    const full = path.join(WATCH_SNAP_DIR, file);
    const data = readJson(full, null);
    const rows = Array.isArray(data) ? data : (data?.tokens || data?.items || data?.snapshots || data?.results || []);
    const row = Array.isArray(rows) ? rows.find(x => String(x.tokenId ?? x.id ?? x.token) === String(tokenId)) : null;
    if (row) return { file, path: full, data: row };
  }
  return null;
}

function latestPacketForToken(packet, tokenId) {
  const dir = path.join(DATA_DIR, packet.dir);
  if (!fs.existsSync(dir)) return null;
  const children = fs.readdirSync(dir).filter(name => {
    const full = path.join(dir, name);
    return fs.existsSync(full) && fs.statSync(full).isDirectory() && (name.includes(`token-${tokenId}`) || name.includes(`tokens-${tokenId}`));
  }).sort().reverse();
  for (const child of children) {
    const base = path.join(dir, child);
    const found = packet.files.filter(file => fs.existsSync(path.join(base, file)));
    if (found.length) {
      const mtimes = found.map(file => fs.statSync(path.join(base, file)).mtimeMs);
      return { kind: packet.kind, dir: base, folder: child, files: found, latestMtime: Math.max(...mtimes), command: packet.command(tokenId) };
    }
  }
  return null;
}

function scanSafety(packet) {
  if (!packet) return [];
  const findings = [];
  for (const file of packet.files) {
    const full = path.join(packet.dir, file);
    const text = readText(full);
    if (!text) continue;
    for (const rule of SAFETY_PATTERNS) {
      if (rule.re.test(text)) findings.push({ id: rule.id, severity: rule.severity, file: path.relative(ROOT, full), why: rule.why });
    }
  }
  return findings;
}

function daysOld(ms) {
  if (!ms) return null;
  return Math.max(0, (Date.now() - ms) / 86400000);
}

function evaluateAgent(agent, opts) {
  const required = GOAL_PACKETS[opts.goal];
  const packets = required.map(packet => ({ spec: packet, latest: latestPacketForToken(packet, agent.tokenId) }));
  const safety = packets.flatMap(p => scanSafety(p.latest));
  const watch = findTokenSnapshot(agent.tokenId);
  const missing = packets.filter(p => !p.latest).map(p => p.spec.kind);
  const stale = packets.filter(p => p.latest && daysOld(p.latest.latestMtime) > opts.maxAgeDays).map(p => p.spec.kind);
  const blocks = safety.filter(f => f.severity === "block");
  const warnings = safety.filter(f => f.severity === "warn");
  const healthScore = Math.max(0, 100 - missing.length * 16 - stale.length * 8 - blocks.length * 25 - warnings.length * 4 - (agent.hasCard ? 0 : 10) - (watch ? 0 : 6) - (agent.missingFromCensus ? 12 : 0));
  const status = blocks.length || missing.length >= 3 ? "BLOCK" : (missing.length || stale.length || warnings.length || !agent.hasCard || !watch ? "REVIEW" : "READY");
  const commands = [];
  if (!agent.hasCard) commands.push(`python3 src/agent-tools/profile.py ${agent.tokenId}`);
  if (!watch) commands.push(`node src/agent-tools/watchlist.mjs add ${agent.tokenId}`);
  for (const p of packets) if (!p.latest || daysOld(p.latest.latestMtime) > opts.maxAgeDays) commands.push(p.spec.command(agent.tokenId));
  if (!packets.some(p => p.spec.kind === "launch-gate")) commands.push(`node src/agent-tools/launch-gate.mjs --token ${agent.tokenId} --goal ${opts.goal}`);
  return { agent, status, healthScore, missing, stale, safety, watch: watch ? path.relative(ROOT, watch.path) : null, packets: packets.map(p => p.latest ? { kind: p.spec.kind, dir: path.relative(ROOT, p.latest.dir), files: p.latest.files, ageDays: Number(daysOld(p.latest.latestMtime).toFixed(2)) } : { kind: p.spec.kind, dir: null, files: [], ageDays: null }), commands: [...new Set(commands)] };
}

function buildQuestions(item, goal) {
  const questions = [];
  if (item.missing.length) questions.push(`Which missing ${goal} packet should be generated first: ${item.missing.join(", ")}?`);
  if (item.stale.length) questions.push(`Are stale packets still representative, or should ${item.stale.join(", ")} be regenerated before review?`);
  if (!item.agent.hasCard) questions.push("Should this Normie be profiled locally before the next owner or agent handoff?");
  if (!item.watch) questions.push("Should this token be added to the local watchlist so future runs can detect state drift?");
  if (item.safety.length) questions.push("Which flagged public or executable text should be rewritten before any handoff?");
  if (!questions.length) questions.push("What live action, if any, should be proposed through a separate operator gate after this local READY packet?");
  return questions;
}

function renderMarkdown(report) {
  const lines = [];
  lines.push(`# Normies health monitor`);
  lines.push("");
  lines.push(`Generated: ${report.generatedAt}`);
  lines.push(`Selector: ${report.selector}`);
  lines.push(`Goal: ${report.goal}`);
  lines.push(`Summary: ${report.summary.ready} READY, ${report.summary.review} REVIEW, ${report.summary.block} BLOCK`);
  lines.push("");
  lines.push(`## Boundaries`);
  for (const b of BOUNDARIES) lines.push(`- ${b}`);
  lines.push("");
  lines.push(`## Status table`);
  lines.push(`| Token | Name | Status | Score | Missing | Stale | Safety | Next safe command |`);
  lines.push(`|---|---|---:|---:|---|---|---|---|`);
  for (const item of report.items) {
    lines.push(`| ${item.agent.tokenId} | ${item.agent.name} | ${item.status} | ${item.healthScore} | ${item.missing.join(", ") || "none"} | ${item.stale.join(", ") || "none"} | ${item.safety.length || "none"} | ${item.commands[0] || "review packet"} |`);
  }
  lines.push("");
  for (const item of report.items) {
    lines.push(`## Normie #${item.agent.tokenId}: ${item.agent.name}`);
    lines.push(`- Type: ${item.agent.type}`);
    lines.push(`- Agent ID: ${item.agent.agentId}`);
    lines.push(`- Operator: ${item.agent.operator}`);
    lines.push(`- Status: ${item.status} (${item.healthScore}/100)`);
    lines.push(`- Watch snapshot: ${item.watch || "missing"}`);
    lines.push(`- Missing packets: ${item.missing.join(", ") || "none"}`);
    lines.push(`- Stale packets: ${item.stale.join(", ") || "none"}`);
    lines.push(`- Packets:`);
    for (const p of item.packets) lines.push(`  - ${p.kind}: ${p.dir || "missing"}${p.ageDays !== null ? ` (${p.ageDays} days old)` : ""}`);
    lines.push(`- Safety findings:`);
    if (!item.safety.length) lines.push(`  - none`);
    for (const f of item.safety) lines.push(`  - ${f.severity.toUpperCase()} ${f.id} in ${f.file}: ${f.why}`);
    lines.push(`- Owner questions:`);
    for (const q of buildQuestions(item, report.goal)) lines.push(`  - ${q}`);
    lines.push(`- Next safe commands:`);
    for (const c of item.commands.length ? item.commands : [`node src/agent-tools/launch-gate.mjs --token ${item.agent.tokenId} --goal ${report.goal}`]) lines.push(`  - ${c}`);
    lines.push("");
  }
  return lines.join("\n");
}

function renderCsv(report) {
  const rows = [["tokenId", "name", "status", "score", "missing", "stale", "safetyFindings", "watchSnapshot", "nextCommand"]];
  for (const item of report.items) rows.push([item.agent.tokenId, item.agent.name, item.status, item.healthScore, item.missing.join(";"), item.stale.join(";"), item.safety.length, item.watch || "", item.commands[0] || ""]);
  return rows.map(r => r.map(csv).join(",")).join("\n") + "\n";
}

function renderCommands(report) {
  const commands = [];
  commands.push("#!/usr/bin/env bash");
  commands.push("set -euo pipefail");
  commands.push("# Safe local repair commands generated by health-monitor.mjs");
  commands.push("# Review before running. No command here signs, broadcasts, funds, bonds, deploys, or posts.");
  for (const item of report.items) {
    commands.push("");
    commands.push(`# Normie #${item.agent.tokenId} ${item.status}`);
    for (const c of item.commands) commands.push(c);
  }
  return commands.join("\n") + "\n";
}

function renderHtml(report) {
  const cards = report.items.map(item => `
    <section class="card ${item.status.toLowerCase()}">
      <div class="top"><h2>#${esc(item.agent.tokenId)} ${esc(item.agent.name)}</h2><span>${esc(item.status)} ${item.healthScore}/100</span></div>
      <p>${esc(item.agent.type)} · agent ${esc(item.agent.agentId)} · operator ${esc(item.agent.operator)}</p>
      <h3>Coverage</h3>
      <ul>${item.packets.map(p => `<li><b>${esc(p.kind)}</b>: ${p.dir ? esc(p.dir) : "missing"}</li>`).join("")}</ul>
      <h3>Findings</h3>
      <ul>${item.safety.length ? item.safety.map(f => `<li>${esc(f.severity)} ${esc(f.id)} in ${esc(f.file)}</li>`).join("") : "<li>none</li>"}</ul>
      <h3>Next safe commands</h3>
      <pre>${esc((item.commands.length ? item.commands : [`node src/agent-tools/launch-gate.mjs --token ${item.agent.tokenId} --goal ${report.goal}`]).join("\n"))}</pre>
    </section>`).join("\n");
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Normies health monitor</title><style>
body{background:#111;color:#e7e1d3;font:15px/1.5 ui-sans-serif,system-ui;margin:0;padding:32px}a{color:#d8c48f}.wrap{max-width:1100px;margin:auto}.summary{display:flex;gap:12px;flex-wrap:wrap}.pill,.card{border:1px solid #37322a;background:#181613;border-radius:14px;padding:14px}.card{margin:16px 0}.top{display:flex;justify-content:space-between;gap:16px}.ready{border-color:#4d6845}.review{border-color:#74633d}.block{border-color:#7a3e35}pre{white-space:pre-wrap;background:#0c0b0a;padding:12px;border-radius:10px;color:#d6cab0}h1,h2,h3{letter-spacing:-.02em}table{width:100%}
</style></head><body><main class="wrap"><h1>Normies health monitor</h1><p>${esc(report.generatedAt)} · ${esc(report.selector)} · goal ${esc(report.goal)}</p><div class="summary"><div class="pill">READY ${report.summary.ready}</div><div class="pill">REVIEW ${report.summary.review}</div><div class="pill">BLOCK ${report.summary.block}</div></div>${cards}</main></body></html>`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }
  const census = latestJson(CENSUS_DIR);
  if (!census) throw new Error("No census snapshot found under data/census; run census-snapshot.py or use local data checkout with snapshots");
  const rows = censusRows(census.data);
  const cards = loadCards();
  const selected = selectRows(opts, rows);
  if (!selected.rows.length) throw new Error("Selector matched zero Normies");
  const agents = selected.rows.map(row => normalizeAgent(row, cards.get(String(row.tokenId))));
  const items = agents.map(agent => evaluateAgent(agent, opts));
  const summary = {
    ready: items.filter(i => i.status === "READY").length,
    review: items.filter(i => i.status === "REVIEW").length,
    block: items.filter(i => i.status === "BLOCK").length,
  };
  const generatedAt = new Date().toISOString();
  const slug = `${generatedAt.replace(/[:.]/g, "-")}-${selected.selector}-${opts.goal}`;
  const outDir = path.join(opts.out, slug);
  const report = { generatedAt, selector: selected.selector, goal: opts.goal, sourceCensus: path.relative(ROOT, census.path), maxAgeDays: opts.maxAgeDays, boundaries: BOUNDARIES, summary, items };
  write(path.join(outDir, "health-monitor.json"), JSON.stringify(report, null, 2) + "\n");
  write(path.join(outDir, "health-monitor.md"), renderMarkdown(report) + "\n");
  write(path.join(outDir, "health-monitor.csv"), renderCsv(report));
  write(path.join(outDir, "safe-commands.sh"), renderCommands(report));
  fs.chmodSync(path.join(outDir, "safe-commands.sh"), 0o755);
  write(path.join(outDir, "index.html"), renderHtml(report) + "\n");
  const receipt = { outDir: path.relative(ROOT, outDir), summary, hash: hash(JSON.stringify(report)) };
  if (opts.json) console.log(JSON.stringify(receipt, null, 2));
  else {
    console.log(`Health monitor written: ${receipt.outDir}`);
    console.log(`READY ${summary.ready} REVIEW ${summary.review} BLOCK ${summary.block}`);
    console.log(`Receipt hash: ${receipt.hash}`);
  }
}

try { main(); } catch (err) { console.error(`ERROR: ${err.message}`); process.exit(1); }
