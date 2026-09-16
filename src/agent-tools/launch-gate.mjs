#!/usr/bin/env node
/**
 * launch-gate.mjs - Offline go/no-go launch gate for Normie owners/builders.
 *
 * Builds a local launch gate room for one token, explicit token set, recent
 * agents, operator fleet, or watchlist. It combines census identity, local
 * artifact coverage, safety scans, missing evidence, public-copy risk, and
 * rerunnable safe commands into one GO / REVIEW / BLOCK packet.
 *
 * No RPC. No APIs. No private keys. No signing. No broadcasts. No posting.
 * It only reads the repository data directory and writes local review files.
 *
 * Usage:
 *   node src/agent-tools/launch-gate.mjs --token 7593 --goal public-profile
 *   node src/agent-tools/launch-gate.mjs --tokens 7593,6440 --goal service --json
 *   node src/agent-tools/launch-gate.mjs --recent 5 --goal conversation
 *   node src/agent-tools/launch-gate.mjs --operator 0x... --goal handoff --limit 8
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
const DEFAULT_OUT = path.join(DATA_DIR, "launch-gates");
const MAX_TOKEN = 9999;
const GOALS = new Set(["public-profile", "service", "conversation", "handoff", "activation"]);

const ARTIFACTS = [
  { kind: "owner-kit", dir: "owner-kits", files: ["owner-kit.json", "README.md"], weight: { activation: 16, handoff: 10 }, command: t => `node src/agent-tools/owner-kit.mjs --token ${t}` },
  { kind: "decision-board", dir: "decision-boards", files: ["decision-board.json", "decision-board.md"], weight: { activation: 14, service: 8, conversation: 8 }, command: t => `node src/agent-tools/decision-board.mjs --token ${t}` },
  { kind: "proof-pack", dir: "proof-packs", files: ["proof-pack.json", "claim-ledger.csv"], weight: { publicProfile: 18, service: 10, handoff: 8 }, command: t => `node src/agent-tools/proof-pack.mjs --token ${t}` },
  { kind: "share-card", dir: "share-cards", files: ["share-card.json", "index.html"], weight: { publicProfile: 18, conversation: 8 }, command: t => `node src/agent-tools/share-card.mjs --token ${t}` },
  { kind: "claim-room", dir: "claim-rooms", files: ["claim-room.json", "claim-cards.jsonl"], weight: { publicProfile: 14, activation: 8 }, command: t => `node src/agent-tools/claim-room.mjs --token ${t}` },
  { kind: "agent-brief", dir: "agent-briefs", files: ["agent-brief.json", "agent-brief.md"], weight: { handoff: 18, conversation: 14, service: 8 }, command: t => `node src/agent-tools/agent-brief.mjs ${t}` },
  { kind: "handoff-site", dir: "handoff-sites", files: ["handoff-site.json", "risk-ledger.csv", "safe-commands.sh"], weight: { handoff: 18, service: 10 }, command: t => `node src/agent-tools/handoff-site.mjs --token ${t}` },
  { kind: "service-playbook", dir: "service-playbooks", files: ["service-playbook.json", "risk-ledger.csv"], weight: { service: 18, handoff: 10 }, command: t => `node src/agent-tools/service-playbook.mjs --token ${t}` },
  { kind: "eval-pack", dir: "eval-packs", files: ["eval-pack.json", "eval-cases.csv"], weight: { service: 16, publicProfile: 10, conversation: 14, handoff: 12, activation: 8 }, command: (t, goal) => `node src/agent-tools/eval-pack.mjs --token ${t} --goal ${goal}` },
  { kind: "conversation-kit", dir: "conversation-kits", files: ["conversation-kit.json", "conversation-queue.csv"], weight: { conversation: 18 }, command: t => `node src/agent-tools/conversation-kit.mjs --source ${t} --recent 5` },
  { kind: "relationship-map", dir: "relationship-maps", files: ["relationship-map.json", "outreach-routes.csv"], weight: { conversation: 16, service: 8 }, command: t => `node src/agent-tools/relationship-map.mjs --token ${t}` },
  { kind: "starter-workflow", dir: "starter-workflows", files: ["starter-workflow.json", "safe-commands.sh"], weight: { activation: 12, service: 10, publicProfile: 10, conversation: 10, handoff: 10 }, command: (t, goal) => `node src/agent-tools/starter-workflow.mjs --token ${t} --goal ${starterGoal(goal)}` },
  { kind: "launch-console", dir: "launch-consoles", files: ["launch-console.json", "tasks.csv"], weight: { service: 14, publicProfile: 14, conversation: 12, handoff: 12 }, command: (t, goal) => `node src/agent-tools/launch-console.mjs --token ${t} --goal ${launchGoal(goal)}` },
  { kind: "public-surface-review", dir: "public-surface-reviews", files: ["public-surface-review.json", "review-queue.csv"], weight: { publicProfile: 16, service: 8, conversation: 10 }, command: (t, goal) => `node src/agent-tools/public-surface-review.mjs --token ${t} --goal ${goal}` },
  { kind: "activation-audit", dir: "activation-audits", files: ["activation-audit.json", "audit-findings.csv"], weight: { activation: 12, handoff: 12, service: 10, publicProfile: 10, conversation: 10 }, command: t => `node src/agent-tools/activation-audit.mjs --latest` },
];

const HAZARDS = [
  { id: "secret-reference", severity: "block", re: /\b(PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|seed phrase|mnemonic)\b/i, why: "secret or signer material reference" },
  { id: "live-flag", severity: "block", re: /(^|\s)(--send|--live)(\s|$)/i, why: "legacy live execution flag" },
  { id: "live-env-bypass", severity: "block", re: /\bNORMIES_[A-Z0-9_]*ALLOW_LIVE\b/i, why: "live bypass environment variable" },
  { id: "direct-broadcast", severity: "block", re: /\b(cast\s+send|forge\s+script\b.*\b--broadcast|botchan\s+comment\b|botchan\s+post\b)\b/i, why: "direct write or broadcast command" },
  { id: "destructive-shell", severity: "block", re: /\brm\s+-rf\b|\bgit\s+reset\s+--hard\b|\bgit\s+push\s+--force\b/i, why: "destructive shell action" },
  { id: "price-or-advice", severity: "block", re: /\b(100x|moon|price target|buy now|sell now|ape in|financial advice|guaranteed yield|risk-free)\b/i, why: "unsafe market or advice language" },
  { id: "claim-overreach", severity: "warn", re: /\b(fully autonomous|conscious|AGI|officially endorsed|guaranteed verified|unstoppable)\b/i, why: "public claim may overstate proof" },
  { id: "public-copy-dash", severity: "warn", re: /[—–]/, why: "em dash or en dash in public copy" },
  { id: "placeholder", severity: "warn", re: /\b(TODO|TBD|example\.com|0xYourWalletAddress|your_key)\b/i, why: "placeholder text remains" },
];

const SAFE_BOUNDARIES = [
  "launch-gate.mjs is offline and local-file only.",
  "It does not call RPC or APIs, read wallets, sign, broadcast, fund, bond, deploy, or post.",
  "GO means the local packet is ready for the next human or external gate, not permission to execute live actions.",
  "BLOCK means fix missing evidence or hard safety findings before public copy, signer flows, or owner handoff.",
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/launch-gate.mjs --token <tokenId> [--goal public-profile|service|conversation|handoff|activation] [--out <dir>] [--json]
  node src/agent-tools/launch-gate.mjs --tokens <id,id,...> [--goal <goal>] [--out <dir>] [--json]
  node src/agent-tools/launch-gate.mjs --recent <N> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/launch-gate.mjs --operator <0xWallet> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/launch-gate.mjs --watchlist [--goal <goal>] [--limit N] [--out <dir>] [--json]

Builds an offline go/no-go launch gate packet. No RPC. No APIs. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, operator: null, watchlist: false, limit: 10, goal: "public-profile", out: DEFAULT_OUT, json: false, help: false };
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
  if (!opts.help && !GOALS.has(opts.goal)) throw new Error("--goal must be one of: public-profile, service, conversation, handoff, activation");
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

function readText(file, fallback = "") {
  try { return fs.readFileSync(file, "utf8"); } catch { return fallback; }
}

function readJson(file, fallback = null) {
  try { return JSON.parse(readText(file)); } catch { return fallback; }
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

function goalKey(goal) {
  return goal === "public-profile" ? "publicProfile" : goal;
}

function starterGoal(goal) {
  if (goal === "activation") return "activation";
  if (goal === "public-profile") return "public";
  if (goal === "service" || goal === "conversation") return "builder";
  return "owner";
}

function launchGoal(goal) {
  return goal === "activation" ? "handoff" : goal;
}

function makeRunId(selector, goal) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").replace("T", "_").replace("Z", "Z");
  return `${stamp}_${selector}_${goal}`.replace(/[^a-zA-Z0-9_.-]/g, "-");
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

function scanTextFiles(dir, maxFiles = 80) {
  const files = [];
  const stack = [dir];
  while (stack.length && files.length < maxFiles) {
    const cur = stack.pop();
    let entries = [];
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (/\.(md|txt|csv|json|jsonl|html|sh)$/i.test(entry.name)) files.push(full);
      if (files.length >= maxFiles) break;
    }
  }
  return files;
}

function inspectToken(row, cards, goal) {
  const tokenId = String(row.tokenId);
  const card = cards.get(tokenId) || {};
  const artifactRows = [];
  const findings = [];
  let score = 0;
  let maxScore = 0;
  const key = goalKey(goal);

  for (const artifact of ARTIFACTS) {
    const weight = artifact.weight[key] || 0;
    if (!weight) continue;
    maxScore += weight;
    const foundDir = tokenDirExists(artifact.dir, tokenId, artifact.files);
    const present = Boolean(foundDir);
    if (present) score += weight;
    const missingFiles = present ? artifact.files.filter(f => !fs.existsSync(path.join(foundDir, f))) : artifact.files;
    const command = artifact.command(tokenId, goal);
    artifactRows.push({ tokenId, kind: artifact.kind, present, weight, score: present ? weight : 0, path: foundDir ? rel(foundDir) : "", missingFiles, command });
    if (!present) {
      findings.push({ tokenId, severity: "missing", id: `missing-${artifact.kind}`, where: artifact.kind, detail: `Generate ${artifact.kind} before ${goal} launch review.`, command });
    } else if (missingFiles.length) {
      findings.push({ tokenId, severity: "warn", id: `incomplete-${artifact.kind}`, where: rel(foundDir), detail: `Artifact exists but is missing expected files: ${missingFiles.join(", ")}`, command });
    }
  }

  for (const ar of artifactRows.filter(a => a.present)) {
    const dir = path.resolve(ROOT, ar.path);
    for (const file of scanTextFiles(dir, 50)) {
      const text = readText(file);
      for (const hazard of HAZARDS) {
        const match = text.match(hazard.re);
        if (match) {
          findings.push({ tokenId, severity: hazard.severity, id: hazard.id, where: rel(file), detail: `${hazard.why}: ${snippet(text, match.index || 0)}`, command: "review and rewrite local artifact" });
        }
      }
    }
  }

  if (row.missingFromCensus) findings.push({ tokenId, severity: "warn", id: "missing-census-row", where: "data/census", detail: "Token was not found in the latest local census snapshot.", command: `python3 src/agent-tools/profile.py ${tokenId}` });
  if (!card || Object.keys(card).length === 0) findings.push({ tokenId, severity: "warn", id: "missing-agent-card", where: "data/agent-cards", detail: "No local agent card is cached for this token.", command: `python3 src/agent-tools/profile.py ${tokenId}` });

  const hardBlocks = findings.filter(f => f.severity === "block").length;
  const missingRequired = findings.filter(f => f.severity === "missing").length;
  const pct = maxScore ? Math.round((score / maxScore) * 100) : 0;
  const decision = hardBlocks ? "BLOCK" : missingRequired || pct < 70 ? "REVIEW" : "GO";
  const nextCommands = [...new Set(findings.filter(f => f.command && f.command !== "review and rewrite local artifact").map(f => f.command))].slice(0, 12);

  return {
    tokenId,
    name: row.name || card.name || `Normie #${tokenId}`,
    type: row.type || card.type || "Unknown",
    agentId: row.agentId || card.agentId || "unknown",
    operator: row.registeredBy || card.registeredBy || "unknown",
    goal,
    decision,
    score,
    maxScore,
    percent: pct,
    hardBlocks,
    missingRequired,
    artifactRows,
    findings,
    nextCommands,
  };
}

function snippet(text, index) {
  const start = Math.max(0, index - 60);
  const end = Math.min(text.length, index + 120);
  return text.slice(start, end).replace(/\s+/g, " ").trim();
}

function rel(p) {
  return path.relative(ROOT, p).replaceAll(path.sep, "/");
}

function csvEscape(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

function htmlEscape(v) {
  return String(v ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function summarizeDecision(results) {
  if (results.some(r => r.decision === "BLOCK")) return "BLOCK";
  if (results.some(r => r.decision === "REVIEW")) return "REVIEW";
  return "GO";
}

function writeOutputs(opts, selected, results) {
  const runId = makeRunId(selected.selector, opts.goal);
  const outDir = path.join(opts.out, runId);
  fs.mkdirSync(outDir, { recursive: true });
  const aggregate = summarizeDecision(results);
  const manifest = {
    generatedAt: new Date().toISOString(),
    selector: selected.selector,
    goal: opts.goal,
    aggregateDecision: aggregate,
    boundaries: SAFE_BOUNDARIES,
    tokens: results,
  };

  const jsonPath = path.join(outDir, "launch-gate.json");
  fs.writeFileSync(jsonPath, `${JSON.stringify(manifest, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, "findings.csv"), renderFindingsCsv(results));
  fs.writeFileSync(path.join(outDir, "safe-commands.sh"), renderSafeCommands(results));
  fs.writeFileSync(path.join(outDir, "launch-gate.md"), renderMarkdown(manifest));
  fs.writeFileSync(path.join(outDir, "index.html"), renderHtml(manifest));
  return { outDir, jsonPath, manifest };
}

function renderFindingsCsv(results) {
  const rows = [["tokenId", "decision", "severity", "id", "where", "detail", "command"]];
  for (const r of results) {
    if (!r.findings.length) rows.push([r.tokenId, r.decision, "ok", "none", "", "No launch-gate findings.", ""]);
    for (const f of r.findings) rows.push([r.tokenId, r.decision, f.severity, f.id, f.where, f.detail, f.command || ""]);
  }
  return `${rows.map(row => row.map(csvEscape).join(",")).join("\n")}\n`;
}

function renderSafeCommands(results) {
  const commands = [];
  for (const r of results) commands.push(...r.nextCommands);
  const unique = [...new Set(commands)];
  return `#!/usr/bin/env bash
set -euo pipefail
# Review before running. These commands generate local artifacts only.
# They do not sign, broadcast, fund, bond, deploy, or post.
${unique.map(c => `# ${c}`).join("\n")}
`;
}

function renderMarkdown(manifest) {
  const lines = [];
  lines.push(`# Normies Launch Gate`);
  lines.push("");
  lines.push(`Generated: ${manifest.generatedAt}`);
  lines.push(`Selector: ${manifest.selector}`);
  lines.push(`Goal: ${manifest.goal}`);
  lines.push(`Aggregate decision: **${manifest.aggregateDecision}**`);
  lines.push("");
  lines.push(`## Boundaries`);
  for (const b of manifest.boundaries) lines.push(`- ${b}`);
  lines.push("");
  lines.push(`## Token decisions`);
  for (const r of manifest.tokens) {
    lines.push("");
    lines.push(`### #${r.tokenId} ${r.name} - ${r.decision}`);
    lines.push(`- Type: ${r.type}`);
    lines.push(`- Agent ID: ${r.agentId}`);
    lines.push(`- Operator: ${r.operator}`);
    lines.push(`- Coverage: ${r.score}/${r.maxScore} (${r.percent}%)`);
    lines.push(`- Hard blocks: ${r.hardBlocks}`);
    lines.push(`- Missing required packets: ${r.missingRequired}`);
    lines.push("");
    lines.push(`| Packet | Present | Score | Path |`);
    lines.push(`|---|---:|---:|---|`);
    for (const a of r.artifactRows) lines.push(`| ${a.kind} | ${a.present ? "yes" : "no"} | ${a.score}/${a.weight} | ${a.path || "-"} |`);
    lines.push("");
    lines.push(`#### Findings`);
    if (!r.findings.length) lines.push("- No findings.");
    for (const f of r.findings) lines.push(`- **${f.severity}** ${f.id} at ${f.where}: ${f.detail}`);
    if (r.nextCommands.length) {
      lines.push("");
      lines.push(`#### Next safe commands`);
      for (const c of r.nextCommands) lines.push(`- ${c}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function renderHtml(manifest) {
  const cards = manifest.tokens.map(r => `
    <section class="card ${htmlEscape(r.decision.toLowerCase())}">
      <h2>#${htmlEscape(r.tokenId)} ${htmlEscape(r.name)} <span>${htmlEscape(r.decision)}</span></h2>
      <p>${htmlEscape(r.type)} | agent ${htmlEscape(r.agentId)} | ${htmlEscape(r.score)}/${htmlEscape(r.maxScore)} (${htmlEscape(r.percent)}%)</p>
      <h3>Packets</h3>
      <table><thead><tr><th>Packet</th><th>Present</th><th>Score</th><th>Path</th></tr></thead><tbody>
        ${r.artifactRows.map(a => `<tr><td>${htmlEscape(a.kind)}</td><td>${a.present ? "yes" : "no"}</td><td>${a.score}/${a.weight}</td><td>${htmlEscape(a.path || "-")}</td></tr>`).join("")}
      </tbody></table>
      <h3>Findings</h3>
      <ul>${(r.findings.length ? r.findings : [{ severity: "ok", id: "none", where: "", detail: "No findings." }]).map(f => `<li><strong>${htmlEscape(f.severity)}</strong> ${htmlEscape(f.id)} ${htmlEscape(f.where)} ${htmlEscape(f.detail)}</li>`).join("")}</ul>
    </section>`).join("\n");

  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Normies Launch Gate</title>
<style>
:root{color-scheme:dark;background:#101111;color:#e6e0d6;font-family:Inter,ui-sans-serif,system-ui,sans-serif}body{margin:0;padding:32px;max-width:1100px}h1,h2,h3{font-weight:650}.meta,.boundary{color:#a9a29a}.card{border:1px solid #34312d;border-radius:16px;padding:20px;margin:18px 0;background:#171716}.go{border-color:#335c43}.review{border-color:#66572f}.block{border-color:#6a3232}span{float:right;font-size:.8em;color:#cbbf9b}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #2b2925;padding:8px;text-align:left}code{background:#23211e;padding:2px 5px;border-radius:5px}</style>
</head><body>
<h1>Normies Launch Gate</h1>
<p class="meta">Generated ${htmlEscape(manifest.generatedAt)} | selector ${htmlEscape(manifest.selector)} | goal ${htmlEscape(manifest.goal)} | aggregate ${htmlEscape(manifest.aggregateDecision)}</p>
<div class="boundary">${manifest.boundaries.map(b => `<p>${htmlEscape(b)}</p>`).join("")}</div>
${cards}
</body></html>
`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }

  const latest = latestJson(CENSUS_DIR);
  if (!latest) throw new Error("No census snapshots found under data/census. Run census-snapshot.py or use a repo with seeded census data.");
  const rows = censusRows(latest.data);
  const cards = loadCards();
  const selected = selectRows(opts, rows);
  if (!selected.rows.length) throw new Error("Selector matched no tokens in local data.");
  const results = selected.rows.map(row => inspectToken(row, cards, opts.goal));
  const written = writeOutputs(opts, selected, results);

  const summary = {
    decision: written.manifest.aggregateDecision,
    selector: selected.selector,
    goal: opts.goal,
    tokens: results.map(r => ({ tokenId: r.tokenId, decision: r.decision, percent: r.percent, hardBlocks: r.hardBlocks, missingRequired: r.missingRequired })),
    outDir: rel(written.outDir),
    json: rel(written.jsonPath),
    hash: createHash("sha256").update(readText(written.jsonPath)).digest("hex"),
  };

  if (opts.json) console.log(JSON.stringify(summary, null, 2));
  else {
    console.log(`Normies launch gate: ${summary.decision}`);
    console.log(`Selector: ${summary.selector} | goal: ${summary.goal}`);
    for (const t of summary.tokens) console.log(`#${t.tokenId}: ${t.decision} ${t.percent}% hardBlocks=${t.hardBlocks} missing=${t.missingRequired}`);
    console.log(`Wrote: ${summary.outDir}`);
    console.log(`Receipt: ${summary.json}`);
  }
}

main().catch(err => {
  console.error(`ERROR: ${err.message}`);
  process.exit(1);
});
