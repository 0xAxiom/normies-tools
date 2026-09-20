#!/usr/bin/env node
/**
 * evidence-locker.mjs - Offline evidence locker for Normies handoff packets.
 *
 * Freezes the local evidence a Normie owner or agent builder already has into a
 * reviewable packet: file hash manifest, artifact coverage map, missing-evidence
 * checklist, safe next commands, Markdown/HTML summaries, CSV, JSON, and a local
 * verify-locker.sh script that re-checks every recorded file hash.
 *
 * No RPC. No APIs. No private keys. No signing. No broadcasts. No public posts.
 * It only reads repository-local files and writes local review artifacts.
 *
 * Usage:
 *   node src/agent-tools/evidence-locker.mjs --token 7593 --goal handoff
 *   node src/agent-tools/evidence-locker.mjs --tokens 7593,6440 --goal service --json
 *   node src/agent-tools/evidence-locker.mjs --recent 5 --goal public-profile
 *   node src/agent-tools/evidence-locker.mjs --operator 0x... --limit 8
 *   node src/agent-tools/evidence-locker.mjs --watchlist --goal activation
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
const DEFAULT_OUT = path.join(DATA_DIR, "evidence-lockers");
const MAX_TOKEN = 9999;
const GOALS = new Set(["activation", "service", "public-profile", "conversation", "handoff"]);

const BOUNDARIES = [
  "evidence-locker.mjs is offline and local-file only.",
  "It hashes and summarizes existing local artifacts; it does not prove live chain state.",
  "The generated verify script only re-checks local file hashes recorded in this locker.",
  "Any wallet action, Tool Pass bond, funding, deployment, public post, or on-chain write requires a separate explicit gate.",
];

const ARTIFACT_SPECS = [
  { kind: "owner-kit", dir: "owner-kits", command: t => `node src/agent-tools/owner-kit.mjs --token ${t}` },
  { kind: "agent-brief", dir: "agent-briefs", command: t => `node src/agent-tools/agent-brief.mjs ${t}` },
  { kind: "daily-brief", dir: "daily-briefs", command: t => `node src/agent-tools/daily-brief.mjs --token ${t}` },
  { kind: "proof-pack", dir: "proof-packs", command: t => `node src/agent-tools/proof-pack.mjs --token ${t}` },
  { kind: "share-card", dir: "share-cards", command: t => `node src/agent-tools/share-card.mjs --token ${t}` },
  { kind: "service-playbook", dir: "service-playbooks", command: t => `node src/agent-tools/service-playbook.mjs --token ${t}` },
  { kind: "eval-pack", dir: "eval-packs", command: t => `node src/agent-tools/eval-pack.mjs --token ${t}` },
  { kind: "conversation-kit", dir: "conversation-kits", command: t => `node src/agent-tools/conversation-kit.mjs --source ${t} --recent 5` },
  { kind: "relationship-map", dir: "relationship-maps", command: t => `node src/agent-tools/relationship-map.mjs --token ${t}` },
  { kind: "handoff-site", dir: "handoff-sites", command: t => `node src/agent-tools/handoff-site.mjs --token ${t}` },
  { kind: "owner-binder", dir: "owner-binders", command: t => `node src/agent-tools/owner-binder.mjs --token ${t} --goal handoff` },
  { kind: "owner-intake", dir: "owner-intakes", command: t => `node src/agent-tools/owner-intake.mjs --token ${t}` },
  { kind: "operator-briefing-room", dir: "operator-briefing-rooms", command: t => `node src/agent-tools/operator-briefing-room.mjs --token ${t}` },
  { kind: "handoff-audit", dir: "handoff-audits", command: t => `node src/agent-tools/handoff-audit.mjs --token ${t}` },
  { kind: "health-monitor", dir: "health-monitors", command: t => `node src/agent-tools/health-monitor.mjs --token ${t}` },
  { kind: "safe-command-center", dir: "safe-command-centers", command: t => `node src/agent-tools/safe-command-center.mjs --token ${t}` },
];

const GOAL_KINDS = {
  activation: new Set(["owner-kit", "daily-brief", "proof-pack", "owner-intake", "health-monitor", "safe-command-center"]),
  service: new Set(["service-playbook", "eval-pack", "proof-pack", "operator-briefing-room", "health-monitor", "safe-command-center"]),
  "public-profile": new Set(["share-card", "proof-pack", "public-surface-review", "health-monitor", "safe-command-center"]),
  conversation: new Set(["agent-brief", "conversation-kit", "relationship-map", "proof-pack", "health-monitor", "safe-command-center"]),
  handoff: new Set(["agent-brief", "handoff-site", "owner-binder", "owner-intake", "handoff-audit", "health-monitor", "safe-command-center"]),
};

const SAFE_TEXT_PATTERNS = [
  { id: "secret-material", severity: "block", re: /\b(private key|seed phrase|wallet\.env|wallet\.key|NET_PRIVATE_KEY|mnemonic)\b/i, why: "handoff evidence must never include secrets" },
  { id: "live-transaction", severity: "block", re: /\b(--send|--live|cast\s+send|forge\s+script\b.*--broadcast|submit bankr|bankr submit|broadcast this)\b/i, why: "live execution must stay outside the locker" },
  { id: "fund-movement", severity: "block", re: /\b(send funds|transfer funds|fund this wallet|swap now|claim now|bond tool pass now|move treasury)\b/i, why: "fund movement requires operator approval" },
  { id: "public-post", severity: "block", re: /\b(tweet now|post now|publish now|reply live|open composer and post)\b/i, why: "public posting requires the external content gate" },
  { id: "market-advice", severity: "block", re: /\b(100x|to the moon|buy now|sell now|ape in|price target|guaranteed yield|risk-free)\b/i, why: "financial promotion is not safe owner copy" },
  { id: "placeholder", severity: "warn", re: /\b(TODO|TBD|example\.com|0xYourWalletAddress|your_key|fill me in)\b/i, why: "placeholder evidence needs owner review" },
  { id: "dash-char", severity: "warn", re: /[—–]/, why: "dash characters can trip downstream public-content gates" },
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/evidence-locker.mjs --token <tokenId> [--goal activation|service|public-profile|conversation|handoff] [--out <dir>] [--json]
  node src/agent-tools/evidence-locker.mjs --tokens <id,id,...> [--goal <goal>] [--out <dir>] [--json]
  node src/agent-tools/evidence-locker.mjs --recent <N> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/evidence-locker.mjs --operator <0xWallet> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/evidence-locker.mjs --watchlist [--goal <goal>] [--limit N] [--out <dir>] [--json]

Creates an offline evidence locker with hashes, coverage, missing evidence,
review findings, safe repair commands, JSON, CSV, Markdown, HTML, and a local
verify-locker.sh script. No RPC. No APIs. No signing. No broadcasts.`);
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

function normalizeGoal(goal) { const g = String(goal).trim(); return g === "profile" || g === "public" ? "public-profile" : g; }
function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith("--")) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error("tokenId must be a number from 0 to 9999"); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error("tokenId must be a number from 0 to 9999"); return String(n); }
function parseTokenList(v) { const tokens = String(v).split(",").map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(tokens)]; if (!unique.length) throw new Error("--tokens requires at least one token id"); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } }
function readText(file, maxBytes = 350000) { try { const stat = fs.statSync(file); if (stat.size > maxBytes) return ""; return fs.readFileSync(file, "utf8"); } catch { return ""; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function esc(s) { return String(s ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c])); }
function csv(v) { return `"${String(v ?? "").replace(/"/g, '""')}"`; }
function hashText(text) { return createHash("sha256").update(text).digest("hex"); }
function hashFile(file) { return createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 90) || "evidence-locker"; }
function nowIso() { return new Date().toISOString(); }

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
    hasCard: Boolean(card),
    missingFromCensus: Boolean(row.missingFromCensus),
  };
}

function findTokenArtifacts(tokenId, spec) {
  const base = path.join(DATA_DIR, spec.dir);
  if (!fs.existsSync(base)) return [];
  const found = [];
  const stack = [base];
  const tokenRe = new RegExp(`(^|[^0-9])${tokenId}([^0-9]|$)`);
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".") && entry.name !== "node_modules") stack.push(full);
      } else if (entry.isFile()) {
        const rel = path.relative(ROOT, full);
        if (tokenRe.test(rel)) found.push(full);
      }
    }
  }
  return found.sort();
}

function scanSafety(text, source) {
  const findings = [];
  for (const p of SAFE_TEXT_PATTERNS) {
    if (p.re.test(text)) findings.push({ id: p.id, severity: p.severity, source, why: p.why });
  }
  return findings;
}

function inspectArtifactSet(tokenId, spec, goal) {
  const files = findTokenArtifacts(tokenId, spec);
  const wantedForGoal = GOAL_KINDS[goal]?.has(spec.kind) || false;
  const records = [];
  const findings = [];
  for (const file of files) {
    const stat = fs.statSync(file);
    const rel = path.relative(ROOT, file);
    const ext = path.extname(file).toLowerCase();
    const text = [".md", ".txt", ".json", ".csv", ".html", ".sh"].includes(ext) ? readText(file, 300000) : "";
    if (text) findings.push(...scanSafety(text, rel));
    records.push({ kind: spec.kind, path: rel, bytes: stat.size, mtime: stat.mtime.toISOString(), sha256: hashFile(file) });
  }
  return {
    kind: spec.kind,
    wantedForGoal,
    present: files.length > 0,
    fileCount: files.length,
    bytes: records.reduce((sum, r) => sum + r.bytes, 0),
    records,
    findings,
    suggestedCommand: spec.command(tokenId),
  };
}

function buildLocker(agents, opts, selector, censusMeta) {
  const lockedAt = nowIso();
  const agentReports = agents.map(agent => {
    const artifacts = ARTIFACT_SPECS.map(spec => inspectArtifactSet(agent.tokenId, spec, opts.goal));
    const wanted = artifacts.filter(a => a.wantedForGoal);
    const missing = wanted.filter(a => !a.present).map(a => a.kind);
    const findings = artifacts.flatMap(a => a.findings.map(f => ({ ...f, kind: a.kind, tokenId: agent.tokenId })));
    const blocks = findings.filter(f => f.severity === "block").length;
    const warns = findings.filter(f => f.severity === "warn").length;
    const files = artifacts.flatMap(a => a.records);
    const coverageScore = wanted.length ? Math.round((wanted.filter(a => a.present).length / wanted.length) * 100) : 0;
    const status = blocks > 0 ? "BLOCK" : missing.length > 0 || warns > 0 ? "REVIEW" : "READY";
    return { agent, status, coverageScore, missing, blocks, warns, artifacts, files };
  });
  const allFiles = agentReports.flatMap(r => r.files);
  const receipt = {
    tool: "evidence-locker.mjs",
    lockedAt,
    selector,
    goal: opts.goal,
    boundaries: BOUNDARIES,
    census: censusMeta,
    summary: summarize(agentReports, allFiles),
    agents: agentReports,
  };
  receipt.receiptHash = hashText(JSON.stringify(receipt, null, 2));
  return receipt;
}

function summarize(agentReports, files) {
  return {
    agents: agentReports.length,
    ready: agentReports.filter(r => r.status === "READY").length,
    review: agentReports.filter(r => r.status === "REVIEW").length,
    block: agentReports.filter(r => r.status === "BLOCK").length,
    files: files.length,
    totalBytes: files.reduce((sum, f) => sum + f.bytes, 0),
    blocks: agentReports.reduce((sum, r) => sum + r.blocks, 0),
    warnings: agentReports.reduce((sum, r) => sum + r.warns, 0),
  };
}

function renderMarkdown(locker) {
  const lines = [];
  lines.push(`# Normies evidence locker`);
  lines.push("");
  lines.push(`Locked at: ${locker.lockedAt}`);
  lines.push(`Selector: ${locker.selector}`);
  lines.push(`Goal: ${locker.goal}`);
  lines.push(`Receipt hash: ${locker.receiptHash}`);
  lines.push("");
  lines.push(`## Summary`);
  lines.push("");
  lines.push(`- Agents: ${locker.summary.agents}`);
  lines.push(`- Status: ${locker.summary.ready} READY, ${locker.summary.review} REVIEW, ${locker.summary.block} BLOCK`);
  lines.push(`- Locked files: ${locker.summary.files}`);
  lines.push(`- Safety findings: ${locker.summary.blocks} blocks, ${locker.summary.warnings} warnings`);
  lines.push("");
  lines.push(`## Boundaries`);
  lines.push("");
  for (const b of locker.boundaries) lines.push(`- ${b}`);
  lines.push("");
  lines.push(`## Agents`);
  lines.push("");
  for (const report of locker.agents) {
    lines.push(`### ${report.agent.name} (${report.agent.tokenId})`);
    lines.push("");
    lines.push(`- Status: ${report.status}`);
    lines.push(`- Coverage: ${report.coverageScore}%`);
    lines.push(`- Operator: ${report.agent.operator}`);
    lines.push(`- Agent ID: ${report.agent.agentId}`);
    lines.push(`- Files locked: ${report.files.length}`);
    if (report.missing.length) lines.push(`- Missing goal evidence: ${report.missing.join(", ")}`);
    else lines.push(`- Missing goal evidence: none`);
    lines.push("");
    lines.push(`| Artifact | Goal evidence | Files | Suggested safe command |`);
    lines.push(`|---|---:|---:|---|`);
    for (const a of report.artifacts.filter(x => x.wantedForGoal || x.present)) {
      lines.push(`| ${a.kind} | ${a.wantedForGoal ? "yes" : "no"} | ${a.fileCount} | ${a.present ? "already present" : a.suggestedCommand} |`);
    }
    lines.push("");
    const findings = report.artifacts.flatMap(a => a.findings.map(f => ({ ...f, kind: a.kind })));
    if (findings.length) {
      lines.push(`Safety review:`);
      for (const f of findings.slice(0, 25)) lines.push(`- ${f.severity.toUpperCase()} ${f.id} in ${f.source}: ${f.why}`);
      if (findings.length > 25) lines.push(`- ${findings.length - 25} more findings in JSON`);
      lines.push("");
    }
  }
  lines.push(`## Locked file hashes`);
  lines.push("");
  lines.push(`| sha256 | bytes | path |`);
  lines.push(`|---|---:|---|`);
  for (const f of locker.agents.flatMap(r => r.files).slice(0, 250)) lines.push(`| ${f.sha256} | ${f.bytes} | ${f.path} |`);
  return lines.join("\n") + "\n";
}

function renderCsv(locker) {
  const rows = [["tokenId", "name", "status", "coverageScore", "missing", "blocks", "warnings", "fileCount"]];
  for (const r of locker.agents) rows.push([r.agent.tokenId, r.agent.name, r.status, r.coverageScore, r.missing.join(";"), r.blocks, r.warns, r.files.length]);
  return rows.map(row => row.map(csv).join(",")).join("\n") + "\n";
}

function renderManifestCsv(locker) {
  const rows = [["tokenId", "kind", "path", "bytes", "mtime", "sha256"]];
  for (const r of locker.agents) for (const f of r.files) rows.push([r.agent.tokenId, f.kind, f.path, f.bytes, f.mtime, f.sha256]);
  return rows.map(row => row.map(csv).join(",")).join("\n") + "\n";
}

function renderSafeCommands(locker) {
  const lines = ["#!/usr/bin/env bash", "set -euo pipefail", "cd \"$(dirname \"$0\")/../../..\"", "", "echo \"Review these local-only commands before running.\"", ""];
  const seen = new Set();
  for (const report of locker.agents) {
    for (const a of report.artifacts.filter(x => x.wantedForGoal && !x.present)) {
      if (seen.has(a.suggestedCommand)) continue;
      seen.add(a.suggestedCommand);
      lines.push(`echo ${JSON.stringify(a.suggestedCommand)}`);
    }
  }
  if (seen.size === 0) lines.push("echo \"All goal evidence packets already present for this locker.\"");
  return lines.join("\n") + "\n";
}

function renderVerifyScript(locker) {
  const lines = ["#!/usr/bin/env bash", "set -euo pipefail", "cd \"$(dirname \"$0\")/../../..\"", "fail=0", "checked=0", ""];
  for (const f of locker.agents.flatMap(r => r.files)) {
    const rel = f.path.replace(/'/g, "'\\''");
    lines.push(`if [ ! -f '${rel}' ]; then echo 'MISSING ${rel}'; fail=1; else actual=$(shasum -a 256 '${rel}' | awk '{print $1}'); checked=$((checked+1)); if [ "$actual" != '${f.sha256}' ]; then echo 'HASH_MISMATCH ${rel}'; fail=1; fi; fi`);
  }
  lines.push("echo \"checked=$checked receiptHash=" + locker.receiptHash + "\"");
  lines.push("exit $fail");
  return lines.join("\n") + "\n";
}

function renderHtml(locker) {
  const cards = locker.agents.map(r => `<section><h2>${esc(r.agent.name)} #${esc(r.agent.tokenId)}</h2><p><b>Status:</b> ${esc(r.status)} <b>Coverage:</b> ${r.coverageScore}% <b>Files:</b> ${r.files.length}</p><p><b>Missing:</b> ${esc(r.missing.join(", ") || "none")}</p><table><thead><tr><th>Artifact</th><th>Goal evidence</th><th>Files</th><th>Suggested command</th></tr></thead><tbody>${r.artifacts.filter(a => a.wantedForGoal || a.present).map(a => `<tr><td>${esc(a.kind)}</td><td>${a.wantedForGoal ? "yes" : "no"}</td><td>${a.fileCount}</td><td><code>${esc(a.present ? "already present" : a.suggestedCommand)}</code></td></tr>`).join("")}</tbody></table></section>`).join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies evidence locker</title><style>body{font-family:ui-sans-serif,system-ui;background:#101112;color:#e7e3d8;margin:2rem;line-height:1.45}section{border:1px solid #333;padding:1rem;margin:1rem 0;background:#171819}table{border-collapse:collapse;width:100%}td,th{border:1px solid #333;padding:.45rem;text-align:left}code{color:#d8c78f}.muted{color:#aaa}</style></head><body><h1>Normies evidence locker</h1><p class="muted">${esc(locker.lockedAt)} | ${esc(locker.selector)} | ${esc(locker.goal)} | ${esc(locker.receiptHash)}</p><p>${locker.summary.ready} READY, ${locker.summary.review} REVIEW, ${locker.summary.block} BLOCK | ${locker.summary.files} files locked</p>${cards}</body></html>\n`;
}

function writeLocker(locker, opts, selector) {
  const dir = path.join(opts.out, `${new Date(locker.lockedAt).toISOString().replace(/[:.]/g, "-")}-${slug(selector)}-${slug(opts.goal)}`);
  write(path.join(dir, "evidence-locker.json"), JSON.stringify(locker, null, 2) + "\n");
  write(path.join(dir, "evidence-locker.md"), renderMarkdown(locker));
  write(path.join(dir, "locker-summary.csv"), renderCsv(locker));
  write(path.join(dir, "hash-manifest.csv"), renderManifestCsv(locker));
  write(path.join(dir, "safe-commands.sh"), renderSafeCommands(locker), 0o755);
  write(path.join(dir, "verify-locker.sh"), renderVerifyScript(locker), 0o755);
  write(path.join(dir, "index.html"), renderHtml(locker));
  return dir;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }
  const latest = latestJson(CENSUS_DIR);
  if (!latest) throw new Error("No local census snapshot found under data/census. Run census-snapshot.py first or use a repo with snapshots.");
  const rows = censusRows(latest.data);
  const cards = loadCards();
  const selected = selectRows(opts, rows);
  if (!selected.rows.length) throw new Error("Selector matched no Normies in local census/watchlist data");
  const agents = selected.rows.map(row => normalizeAgent(row, cards.get(String(row.tokenId))));
  const locker = buildLocker(agents, opts, selected.selector, { file: path.relative(ROOT, latest.path), rows: rows.length });
  const outDir = writeLocker(locker, opts, selected.selector);
  const result = { outDir: path.relative(ROOT, outDir), receiptHash: locker.receiptHash, summary: locker.summary, agents: locker.agents.map(r => ({ tokenId: r.agent.tokenId, name: r.agent.name, status: r.status, coverageScore: r.coverageScore, files: r.files.length, missing: r.missing })) };
  if (opts.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(`Evidence locker: ${result.outDir}`);
    console.log(`Receipt hash: ${result.receiptHash}`);
    console.log(`Summary: ${result.summary.ready} READY, ${result.summary.review} REVIEW, ${result.summary.block} BLOCK, ${result.summary.files} files locked`);
    for (const a of result.agents) console.log(`- #${a.tokenId} ${a.status} coverage=${a.coverageScore}% files=${a.files} missing=${a.missing.join(",") || "none"}`);
  }
}

try { main(); } catch (err) { console.error(`ERROR: ${err.message}`); process.exit(1); }
