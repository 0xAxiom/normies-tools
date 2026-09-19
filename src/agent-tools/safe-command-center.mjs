#!/usr/bin/env node
/**
 * safe-command-center.mjs - Offline Normies safe command center.
 *
 * Scans repository-local Normies census data and generated artifact packets,
 * then writes one reviewable command center with only safe local commands. It
 * helps owners and agent builders move from scattered packet files to an
 * ordered next-command queue before any wallet, signer, funding, Tool Pass,
 * deployment, public posting, or on-chain action.
 *
 * No RPC. No APIs. No private keys. No signing. No broadcasts. No social posts.
 * It reads local files and writes local Markdown, HTML, JSON, CSV, and a shell
 * script that contains dry-run/local commands only.
 *
 * Usage:
 *   node src/agent-tools/safe-command-center.mjs --token 7593 --goal activation
 *   node src/agent-tools/safe-command-center.mjs --tokens 7593,6440 --goal handoff --json
 *   node src/agent-tools/safe-command-center.mjs --recent 5 --goal service
 *   node src/agent-tools/safe-command-center.mjs --operator 0x... --limit 8
 *   node src/agent-tools/safe-command-center.mjs --watchlist --goal conversation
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
const DEFAULT_OUT = path.join(DATA_DIR, "safe-command-centers");
const MAX_TOKEN = 9999;
const GOALS = new Set(["activation", "service", "public-profile", "conversation", "handoff"]);

const BOUNDARIES = [
  "safe-command-center.mjs is offline and reads only local repository files.",
  "The generated shell script contains review/local generation commands only.",
  "It never calls RPC or APIs, reads wallets, signs, broadcasts, funds, bonds, deploys, transfers, or posts.",
  "Any wallet action, Tool Pass bond, deployment, public post, or on-chain write requires a separate explicit operator gate.",
];

const GOAL_PACKETS = {
  activation: [
    { kind: "owner-kit", dir: "owner-kits", files: ["owner-kit.json", "README.md"], command: t => `node src/agent-tools/owner-kit.mjs --token ${t}` },
    { kind: "daily-brief", dir: "daily-briefs", files: ["daily-brief.json", "daily-brief.md"], command: t => `node src/agent-tools/daily-brief.mjs --token ${t}` },
    { kind: "activation-rehearsal", dir: "activation-rehearsals", files: ["activation-rehearsal.json", "activation-rehearsal.md"], command: t => `node src/agent-tools/activation-rehearsal.mjs --token ${t}` },
    { kind: "health-monitor", dir: "health-monitors", files: ["health-monitor.json", "health-monitor.md"], command: t => `node src/agent-tools/health-monitor.mjs --token ${t} --goal activation` },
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
    { kind: "handoff-simulator", dir: "handoff-simulations", files: ["handoff-simulation.json", "handoff-simulation.md"], command: t => `node src/agent-tools/handoff-simulator.mjs --token ${t} --goal handoff` },
  ],
};

const SAFETY_PATTERNS = [
  { id: "secret-material", severity: "block", re: /\b(private key|seed phrase|wallet\.env|wallet\.key|NET_PRIVATE_KEY|mnemonic)\b/i, why: "command centers must not expose or request secrets" },
  { id: "live-transaction", severity: "block", re: /\b(--send|--live|cast\s+send|forge\s+script\b.*--broadcast|submit bankr|bankr submit|broadcast this)\b/i, why: "live execution belongs outside this packet" },
  { id: "fund-movement", severity: "block", re: /\b(send funds|transfer funds|fund this wallet|swap now|claim now|bond tool pass now|move treasury)\b/i, why: "fund movement requires operator approval" },
  { id: "public-post", severity: "block", re: /\b(tweet now|post now|publish now|reply live|open composer and post)\b/i, why: "public posting requires a separate gate" },
  { id: "market-advice", severity: "block", re: /\b(100x|to the moon|buy now|sell now|ape in|price target|guaranteed yield|risk-free)\b/i, why: "financial promotion is not safe owner copy" },
  { id: "placeholder", severity: "warn", re: /\b(TODO|TBD|example\.com|0xYourWalletAddress|your_key|fill me in)\b/i, why: "placeholder weakens a rerunnable command center" },
  { id: "dash-char", severity: "warn", re: /[—–]/, why: "dash characters can trip downstream public-content gates" },
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/safe-command-center.mjs --token <tokenId> [--goal activation|service|public-profile|conversation|handoff] [--out <dir>] [--json]
  node src/agent-tools/safe-command-center.mjs --tokens <id,id,...> [--goal <goal>] [--out <dir>] [--json]
  node src/agent-tools/safe-command-center.mjs --recent <N> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/safe-command-center.mjs --operator <0xWallet> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/safe-command-center.mjs --watchlist [--goal <goal>] [--limit N] [--out <dir>] [--json]

Creates an offline command center with prioritized safe local commands, missing
packet repairs, safety findings, JSON, CSV, Markdown, HTML, and a reviewable shell
script. No RPC. No APIs. No signing. No broadcasts. No public posting.`);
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

function normalizeGoal(goal) { const g = String(goal).trim(); return g === "profile" || g === "public" ? "public-profile" : g; }
function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith("--")) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error("tokenId must be a number from 0 to 9999"); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error("tokenId must be a number from 0 to 9999"); return String(n); }
function parseTokenList(v) { const tokens = String(v).split(",").map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(tokens)]; if (!unique.length) throw new Error("--tokens requires at least one token id"); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } }
function readText(file, maxBytes = 450000) { try { const stat = fs.statSync(file); if (stat.size > maxBytes) return ""; return fs.readFileSync(file, "utf8"); } catch { return ""; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function esc(s) { return String(s ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c])); }
function csv(v) { return `"${String(v ?? "").replace(/"/g, '""')}"`; }
function hash(text) { return createHash("sha256").update(text).digest("hex").slice(0, 12); }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 90) || "command-center"; }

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

function findPacketFiles(tokenId, spec) {
  const base = path.join(DATA_DIR, spec.dir);
  if (!fs.existsSync(base)) return [];
  const matches = [];
  const stack = [base];
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
        stack.push(full);
      } else if (entry.isFile()) {
        const rel = path.relative(base, full);
        const tokenish = new RegExp(`(^|[^0-9])${tokenId}([^0-9]|$)`).test(rel);
        const expected = spec.files.some(f => entry.name === f);
        if (tokenish && expected) matches.push(full);
      }
    }
  }
  return matches.sort();
}

function scanSafety(text, source) {
  const findings = [];
  for (const p of SAFETY_PATTERNS) {
    if (p.re.test(text)) findings.push({ id: p.id, severity: p.severity, source, why: p.why });
  }
  return findings;
}

function inspectPacket(tokenId, spec) {
  const files = findPacketFiles(tokenId, spec);
  const texts = files.map(f => readText(f, 250000)).filter(Boolean);
  const joined = texts.join("\n");
  const safety = texts.flatMap((text, idx) => scanSafety(text, path.relative(ROOT, files[idx])));
  const blocks = safety.filter(f => f.severity === "block").length;
  const warns = safety.filter(f => f.severity === "warn").length;
  return {
    kind: spec.kind,
    present: files.length > 0,
    files: files.map(f => path.relative(ROOT, f)),
    safety,
    blocks,
    warns,
    evidenceHash: joined ? hash(joined) : null,
    repairCommand: spec.command(tokenId),
  };
}

function buildAgentPlan(agent, goal) {
  const specs = GOAL_PACKETS[goal];
  const packets = specs.map(spec => inspectPacket(agent.tokenId, spec));
  const missing = packets.filter(p => !p.present);
  const blocked = packets.filter(p => p.blocks > 0);
  const warnCount = packets.reduce((sum, p) => sum + p.warns, 0);
  const coverage = specs.length ? Math.round(((specs.length - missing.length) / specs.length) * 100) : 0;
  let status = "READY";
  if (blocked.length || missing.length >= Math.ceil(specs.length / 2) || agent.missingFromCensus) status = "BLOCK";
  else if (missing.length || warnCount || !agent.hasCard) status = "REVIEW";

  const commands = [];
  if (agent.missingFromCensus) commands.push({ priority: 1, kind: "identity", command: `node src/agent-tools/agent-search.mjs --json ${agent.tokenId}`, why: "confirm identity locally or refresh census before owner-facing work" });
  if (!agent.hasCard) commands.push({ priority: 2, kind: "profile", command: `python3 src/agent-tools/profile.py ${agent.tokenId}`, why: "optional profile card improves prompts, but this may call the Normies API" , requiresNetwork: true });
  missing.forEach((p, i) => commands.push({ priority: 10 + i, kind: p.kind, command: p.repairCommand, why: `generate missing ${p.kind} packet`, requiresNetwork: false }));
  blocked.forEach((p, i) => commands.push({ priority: 50 + i, kind: `${p.kind}-review`, command: `node src/agent-tools/public-surface-review.mjs --token ${agent.tokenId} --goal ${goal}`, why: `review blocked language found in ${p.kind}`, requiresNetwork: false }));
  commands.push({ priority: 90, kind: "checkpoint", command: `node src/agent-tools/safe-command-center.mjs --token ${agent.tokenId} --goal ${goal}`, why: "rerun this command center after repairs", requiresNetwork: false });

  return { agent, goal, status, coverage, packets, missingKinds: missing.map(p => p.kind), blockedKinds: blocked.map(p => p.kind), warningCount: warnCount, commands: commands.sort((a, b) => a.priority - b.priority) };
}

function commandAllowed(command) {
  if (/\b(--send|--live|cast\s+send|forge\s+script\b.*--broadcast|bankr|tweet|reply\s+live)\b/i.test(command)) return false;
  if (/\b(wallet\.env|wallet\.key|NET_PRIVATE_KEY|PRIVATE_KEY)\b/.test(command)) return false;
  return true;
}

function makeScript(plans) {
  const lines = [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    "cd \"$(dirname \"$0\")/../../..\"",
    "",
    "echo 'Normies safe command center: review/local commands only'",
    "echo 'No signing, broadcasts, funding, Tool Pass bonds, deployments, or posts.'",
    "",
  ];
  for (const plan of plans) {
    lines.push(`echo ''`, `echo '## Normie #${plan.agent.tokenId} ${plan.goal} status ${plan.status}'`);
    for (const item of plan.commands.filter(c => !c.requiresNetwork && commandAllowed(c.command))) {
      lines.push(`echo '+ ${item.command.replace(/'/g, "'\\''")}'`, item.command, "");
    }
  }
  lines.push("echo 'Done. Re-run safe-command-center after generated packets are reviewed.'", "");
  return lines.join("\n");
}

function renderMarkdown(packet) {
  const lines = [
    `# Normies Safe Command Center`,
    "",
    `Generated: ${packet.generatedAt}`,
    `Selector: ${packet.selector}`,
    `Goal: ${packet.goal}`,
    `Overall status: ${packet.status}`,
    "",
    "## Safety boundary",
    ...BOUNDARIES.map(x => `- ${x}`),
    "",
    "## Agents",
  ];
  for (const plan of packet.plans) {
    lines.push("", `### ${plan.agent.name} (#${plan.agent.tokenId})`, "", `Status: ${plan.status}`, `Coverage: ${plan.coverage}%`, `Missing packets: ${plan.missingKinds.length ? plan.missingKinds.join(", ") : "none"}`, `Blocked packets: ${plan.blockedKinds.length ? plan.blockedKinds.join(", ") : "none"}`, `Warnings: ${plan.warningCount}`, "", "#### Next safe commands");
    for (const cmd of plan.commands) lines.push(`- ${cmd.requiresNetwork ? "Review before network use" : "Local"}: ${cmd.command} (${cmd.why})`);
    lines.push("", "#### Packet coverage", "", "| Packet | Present | Blocks | Warnings | Evidence |", "|---|---:|---:|---:|---|");
    for (const p of plan.packets) lines.push(`| ${p.kind} | ${p.present ? "yes" : "no"} | ${p.blocks} | ${p.warns} | ${p.evidenceHash || "missing"} |`);
  }
  lines.push("", "## Files", "", ...Object.entries(packet.files).map(([k, v]) => `- ${k}: ${v}`), "");
  return lines.join("\n");
}

function renderCsv(plans) {
  const rows = [["tokenId", "name", "goal", "status", "coverage", "missingPackets", "blockedPackets", "warningCount", "nextCommand"]];
  for (const plan of plans) {
    rows.push([plan.agent.tokenId, plan.agent.name, plan.goal, plan.status, plan.coverage, plan.missingKinds.join(";"), plan.blockedKinds.join(";"), plan.warningCount, plan.commands[0]?.command || ""]);
  }
  return rows.map(r => r.map(csv).join(",")).join("\n") + "\n";
}

function renderHtml(packet) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies Safe Command Center</title><style>
body{font-family:ui-sans-serif,system-ui;background:#111;color:#e7e0d2;margin:32px;line-height:1.5}a{color:#d8c48f}.card{border:1px solid #40392f;border-radius:14px;padding:18px;margin:16px 0;background:#181511}.status{font-weight:700}.READY{color:#9bd18b}.REVIEW{color:#e0bf71}.BLOCK{color:#e18472}code,pre{background:#0b0a08;border:1px solid #2c261f;border-radius:8px;padding:2px 5px}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #332c25;padding:8px;text-align:left}small{color:#b5aa99}
</style></head><body><h1>Normies Safe Command Center</h1><p><small>${esc(packet.generatedAt)} | ${esc(packet.selector)} | ${esc(packet.goal)}</small></p><p class="status ${packet.status}">Overall: ${esc(packet.status)}</p><h2>Boundary</h2><ul>${BOUNDARIES.map(x => `<li>${esc(x)}</li>`).join("")}</ul>${packet.plans.map(plan => `<section class="card"><h2>${esc(plan.agent.name)} (#${esc(plan.agent.tokenId)})</h2><p class="status ${plan.status}">${esc(plan.status)} | ${plan.coverage}% coverage</p><h3>Next safe commands</h3><ol>${plan.commands.map(c => `<li><code>${esc(c.command)}</code><br><small>${esc(c.why)}${c.requiresNetwork ? " | review before network use" : " | local"}</small></li>`).join("")}</ol><h3>Packet coverage</h3><table><tr><th>Packet</th><th>Present</th><th>Blocks</th><th>Warnings</th><th>Evidence</th></tr>${plan.packets.map(p => `<tr><td>${esc(p.kind)}</td><td>${p.present ? "yes" : "no"}</td><td>${p.blocks}</td><td>${p.warns}</td><td>${esc(p.evidenceHash || "missing")}</td></tr>`).join("")}</table></section>`).join("")}<h2>Files</h2><ul>${Object.entries(packet.files).map(([k,v]) => `<li>${esc(k)}: <code>${esc(v)}</code></li>`).join("")}</ul></body></html>`;
}

function summarizeStatus(plans) {
  if (plans.some(p => p.status === "BLOCK")) return "BLOCK";
  if (plans.some(p => p.status === "REVIEW")) return "REVIEW";
  return "READY";
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }
  const census = latestJson(CENSUS_DIR);
  if (!census) throw new Error(`No census snapshots found in ${CENSUS_DIR}`);
  const rows = censusRows(census.data);
  const cards = loadCards();
  const selected = selectRows(opts, rows);
  if (!selected.rows.length) throw new Error("Selector returned no Normies");
  const agents = selected.rows.map(row => normalizeAgent(row, cards.get(String(row.tokenId))));
  const plans = agents.map(agent => buildAgentPlan(agent, opts.goal));
  const status = summarizeStatus(plans);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = path.join(opts.out, `${stamp}-${slug(selected.selector)}-${opts.goal}`);
  const files = {
    json: path.relative(ROOT, path.join(outDir, "safe-command-center.json")),
    markdown: path.relative(ROOT, path.join(outDir, "safe-command-center.md")),
    html: path.relative(ROOT, path.join(outDir, "index.html")),
    csv: path.relative(ROOT, path.join(outDir, "command-center.csv")),
    script: path.relative(ROOT, path.join(outDir, "run-safe-commands.sh")),
  };
  const packet = { generatedAt: new Date().toISOString(), selector: selected.selector, goal: opts.goal, status, boundaries: BOUNDARIES, census: path.relative(ROOT, census.path), plans, files };
  write(path.join(outDir, "safe-command-center.json"), JSON.stringify(packet, null, 2) + "\n");
  write(path.join(outDir, "safe-command-center.md"), renderMarkdown(packet));
  write(path.join(outDir, "index.html"), renderHtml(packet));
  write(path.join(outDir, "command-center.csv"), renderCsv(plans));
  write(path.join(outDir, "run-safe-commands.sh"), makeScript(plans), 0o755);
  const summary = { status, selector: selected.selector, goal: opts.goal, agents: plans.map(p => ({ tokenId: p.agent.tokenId, status: p.status, coverage: p.coverage, firstCommand: p.commands[0]?.command })), files };
  if (opts.json) console.log(JSON.stringify(summary, null, 2));
  else {
    console.log(`Safe command center: ${status}`);
    console.log(`Selector: ${selected.selector}`);
    console.log(`Goal: ${opts.goal}`);
    console.log(`Agents: ${plans.length}`);
    console.log(`Markdown: ${files.markdown}`);
    console.log(`Script: ${files.script}`);
  }
}

try { main(); } catch (err) { console.error(`ERROR: ${err.message}`); process.exit(1); }
