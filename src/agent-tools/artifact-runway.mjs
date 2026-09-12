#!/usr/bin/env node
/**
 * artifact-runway.mjs - Offline artifact repair runway for Normie owners/builders.
 *
 * Builds a local coverage map for one or more Normies, checks which generated
 * packets already exist, ranks the missing packets by activation goal, and writes
 * a rerunnable safe command script plus Markdown/HTML/JSON/CSV review files.
 *
 * No RPC. No APIs. No private keys. No signing. No broadcasts. It only reads the
 * repository data directory and writes a local planning packet.
 *
 * Usage:
 *   node src/agent-tools/artifact-runway.mjs --token 7593 --goal activation
 *   node src/agent-tools/artifact-runway.mjs --tokens 7593,6440,8874 --goal handoff --json
 *   node src/agent-tools/artifact-runway.mjs --recent 5 --goal service
 *   node src/agent-tools/artifact-runway.mjs --operator 0x... --goal conversation --limit 8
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
const DEFAULT_OUT = path.join(DATA_DIR, "artifact-runways");
const MAX_TOKEN = 9999;

const GOALS = new Set(["activation", "service", "public-profile", "conversation", "handoff"]);

const ARTIFACTS = [
  { kind: "owner-kit", dir: "owner-kits", fileHints: ["owner-kit.json", "README.md"], weight: { activation: 100, handoff: 80 }, command: t => `node src/agent-tools/owner-kit.mjs --token ${t}` },
  { kind: "daily-brief", dir: "daily-briefs", fileHints: ["daily-brief.json", "daily-brief.md"], weight: { activation: 95, service: 80, handoff: 60 }, command: t => `node src/agent-tools/daily-brief.mjs --token ${t}` },
  { kind: "decision-board", dir: "decision-boards", fileHints: ["decision-board.json", "decision-board.md"], weight: { activation: 90, service: 55, conversation: 45 }, command: t => `node src/agent-tools/decision-board.mjs --token ${t}` },
  { kind: "activation-review-room", dir: "activation-review-rooms", fileHints: ["activation-review-room.json", "review-checklist.md"], weight: { activation: 88, publicProfile: 50, handoff: 65 }, command: (t, goal) => `node src/agent-tools/activation-review-room.mjs --token ${t} --focus ${goal}` },
  { kind: "proof-pack", dir: "proof-packs", fileHints: ["proof-pack.json", "claim-ledger.csv"], weight: { publicProfile: 100, service: 80, activation: 70, handoff: 60 }, command: t => `node src/agent-tools/proof-pack.mjs --token ${t}` },
  { kind: "share-card", dir: "share-cards", fileHints: ["share-card.json", "index.html"], weight: { publicProfile: 95, conversation: 50 }, command: t => `node src/agent-tools/share-card.mjs --token ${t}` },
  { kind: "claim-room", dir: "claim-rooms", fileHints: ["claim-room.json", "claim-cards.jsonl"], weight: { publicProfile: 90, activation: 50 }, command: t => `node src/agent-tools/claim-room.mjs --token ${t}` },
  { kind: "agent-brief", dir: "agent-briefs", fileHints: ["agent-brief.json", "agent-brief.md"], weight: { handoff: 100, conversation: 80, service: 65 }, command: t => `node src/agent-tools/agent-brief.mjs ${t}` },
  { kind: "handoff-site", dir: "handoff-sites", fileHints: ["index.html", "safe-commands.sh"], weight: { handoff: 95, service: 65 }, command: t => `node src/agent-tools/handoff-site.mjs --token ${t}` },
  { kind: "service-playbook", dir: "service-playbooks", fileHints: ["service-playbook.json", "risk-ledger.csv"], weight: { service: 100, handoff: 70 }, command: t => `node src/agent-tools/service-playbook.mjs --token ${t}` },
  { kind: "eval-pack", dir: "eval-packs", fileHints: ["eval-pack.json", "eval-cases.csv"], weight: { service: 94, publicProfile: 70, conversation: 80, handoff: 75, activation: 65 }, command: (t, goal) => `node src/agent-tools/eval-pack.mjs --token ${t} --goal ${goal}` },
  { kind: "conversation-kit", dir: "conversation-kits", fileHints: ["conversation-kit.json", "conversation-queue.csv"], weight: { conversation: 100 }, command: t => `node src/agent-tools/conversation-kit.mjs --source ${t} --recent 5` },
  { kind: "relationship-map", dir: "relationship-maps", fileHints: ["relationship-map.json", "outreach-routes.csv"], weight: { conversation: 95, service: 55 }, command: t => `node src/agent-tools/relationship-map.mjs --token ${t}` },
  { kind: "starter-workflow", dir: "starter-workflows", fileHints: ["starter-workflow.json", "safe-commands.sh"], weight: { activation: 84, service: 75, publicProfile: 75, conversation: 75, handoff: 75 }, command: (t, goal) => `node src/agent-tools/starter-workflow.mjs --token ${t} --goal ${starterGoal(goal)}` },
  { kind: "launch-console", dir: "launch-consoles", fileHints: ["launch-console.json", "tasks.csv"], weight: { service: 88, publicProfile: 86, conversation: 75, handoff: 82 }, command: (t, goal) => `node src/agent-tools/launch-console.mjs --token ${t} --goal ${launchGoal(goal)}` },
];

const BOUNDARIES = [
  "artifact-runway.mjs reads local files and writes a local plan only.",
  "It does not run generated commands, call RPC/APIs, read wallets, sign, broadcast, fund, bond, deploy, or post.",
  "safe-commands.sh is a reviewable dry command queue. Run commands manually after checking scope.",
  "Any funding, Tool Pass bonding, deployment, public posting, or on-chain action remains outside this tool and requires its own gate.",
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/artifact-runway.mjs --token <tokenId> [--goal activation|service|public-profile|conversation|handoff] [--out <dir>] [--json]
  node src/agent-tools/artifact-runway.mjs --tokens <id,id,...> [--goal <goal>] [--out <dir>] [--json]
  node src/agent-tools/artifact-runway.mjs --recent <N> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/artifact-runway.mjs --operator <0xWallet> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/artifact-runway.mjs --watchlist [--goal <goal>] [--limit N] [--out <dir>] [--json]

Creates a local artifact coverage report and safe command runway. No RPC. No APIs. No signing. No broadcasts.`);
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
  if (g === "profile") return "public-profile";
  return g;
}

function starterGoal(goal) {
  if (goal === "activation") return "activation";
  if (goal === "public-profile") return "public";
  if (goal === "service") return "builder";
  if (goal === "conversation") return "builder";
  return "owner";
}

function launchGoal(goal) {
  if (goal === "activation") return "handoff";
  return goal;
}

function goalKey(goal) {
  return goal === "public-profile" ? "publicProfile" : goal;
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
    if (/^\d+$/.test(tokenId)) cards.set(tokenId, card);
  }
  return cards;
}

function loadWatchlistTokens() {
  const raw = readJson(WATCHLIST_FILE, []);
  if (Array.isArray(raw)) return raw.map(String);
  if (raw && Array.isArray(raw.tokens)) return raw.tokens.map(String);
  if (raw && Array.isArray(raw.tokenIds)) return raw.tokenIds.map(String);
  return [];
}

function selectRows(opts, rows) {
  if (opts.token !== null) return { rows: [rows.find(r => String(r.tokenId) === opts.token) || fallbackRow(opts.token)], selector: `token-${opts.token}` };
  if (opts.tokens) {
    const wanted = new Set(opts.tokens);
    const found = rows.filter(r => wanted.has(String(r.tokenId)));
    const missing = opts.tokens.filter(t => !found.some(r => String(r.tokenId) === t));
    return { rows: [...found, ...missing.map(fallbackRow)], selector: `tokens-${opts.tokens.join("-")}` };
  }
  if (opts.recent !== null) return { rows: rows.slice(0, opts.recent), selector: `recent-${opts.recent}` };
  if (opts.operator) return { rows: rows.filter(r => String(r.registeredBy || "").toLowerCase() === opts.operator).slice(0, opts.limit), selector: `operator-${opts.operator.slice(0, 8)}` };
  const watchTokens = new Set(loadWatchlistTokens());
  return { rows: rows.filter(r => watchTokens.has(String(r.tokenId))).slice(0, opts.limit), selector: "watchlist" };
}

function fallbackRow(token) {
  return { tokenId: String(token), name: `Normie #${token}`, type: "Unknown", registeredBy: "unknown", missingFromCensus: true };
}

function normalizeAgent(row, card) {
  return {
    tokenId: String(row.tokenId ?? card?.tokenId),
    name: String(card?.name || row.name || `Normie #${row.tokenId}`),
    type: String(card?.type || row.type || card?.traits?.attributes?.Type || "Unknown"),
    operator: String(row.registeredBy || card?.registeredBy || "unknown"),
    agentId: row.agentId ? String(row.agentId) : (card?.agentId ? String(card.agentId) : null),
    tagline: card?.tagline || "No local profile card yet",
    hasCard: Boolean(card),
    missingFromCensus: Boolean(row.missingFromCensus),
  };
}

function walkFiles(dir, maxFiles = 2000) {
  const out = [];
  function walk(current) {
    if (out.length >= maxFiles) return;
    let ents = [];
    try { ents = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const ent of ents) {
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) walk(full);
      else out.push(full);
      if (out.length >= maxFiles) return;
    }
  }
  walk(dir);
  return out.sort();
}

function rel(file) {
  return path.relative(ROOT, file).replaceAll(path.sep, "/") || ".";
}

function containsToken(file, token) {
  const p = rel(file).toLowerCase();
  const base = path.basename(file).toLowerCase();
  if (new RegExp(`(?:^|[^0-9])${token}(?:[^0-9]|$)`).test(p)) return true;
  if ([`.json`, `.md`, `.csv`, `.txt`].some(ext => base.endsWith(ext))) {
    const text = readText(file).slice(0, 100000);
    return new RegExp(`(?:tokenId|token|Normie #|normie-|token-)\\D{0,20}${token}\\b`, "i").test(text);
  }
  return false;
}

function existingArtifacts(token) {
  const byKind = new Map();
  for (const artifact of ARTIFACTS) {
    const root = path.join(DATA_DIR, artifact.dir);
    const files = walkFiles(root).filter(file => containsToken(file, token));
    const hinted = files.filter(file => artifact.fileHints.includes(path.basename(file)));
    if (files.length) {
      byKind.set(artifact.kind, {
        exists: true,
        files: files.slice(0, 8).map(rel),
        hintedFiles: hinted.slice(0, 8).map(rel),
        newest: newestFile(files),
      });
    } else {
      byKind.set(artifact.kind, { exists: false, files: [], hintedFiles: [], newest: null });
    }
  }
  return byKind;
}

function newestFile(files) {
  let best = null;
  for (const file of files) {
    const stat = fs.statSync(file);
    if (!best || stat.mtimeMs > best.mtimeMs) best = { path: rel(file), mtimeMs: stat.mtimeMs, mtime: stat.mtime.toISOString() };
  }
  return best;
}

function scoreArtifact(artifact, goal) {
  return artifact.weight[goalKey(goal)] ?? 30;
}

function commandFor(artifact, token, goal) {
  return artifact.command.length >= 2 ? artifact.command(token, goal) : artifact.command(token);
}

function buildRunway(agents, opts, selector, census) {
  return agents.map(agent => {
    const existing = existingArtifacts(agent.tokenId);
    const rows = ARTIFACTS.map(artifact => {
      const state = existing.get(artifact.kind) || { exists: false, files: [], hintedFiles: [], newest: null };
      return {
        tokenId: agent.tokenId,
        kind: artifact.kind,
        status: state.exists ? "present" : "missing",
        priority: scoreArtifact(artifact, opts.goal),
        command: commandFor(artifact, agent.tokenId, opts.goal),
        files: state.files,
        hintedFiles: state.hintedFiles,
        newest: state.newest,
      };
    }).sort((a, b) => b.priority - a.priority || a.kind.localeCompare(b.kind));
    const missing = rows.filter(r => r.status === "missing");
    const present = rows.filter(r => r.status === "present");
    return {
      ...agent,
      goal: opts.goal,
      selector,
      censusSnapshot: census?.file || null,
      coverage: {
        present: present.length,
        missing: missing.length,
        total: rows.length,
        percent: Math.round((present.length / rows.length) * 100),
      },
      nextCommands: missing.slice(0, 6).map(r => r.command),
      artifacts: rows,
    };
  });
}

function sha256(v) {
  return createHash("sha256").update(v).digest("hex");
}

function esc(v) {
  return String(v ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function csv(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

function slug(v) {
  return String(v).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "runway";
}

function makeOutputDir(opts, selector) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dir = path.join(opts.out, `${slug(selector)}-${slug(opts.goal)}-${stamp}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function renderMarkdown(packet) {
  const lines = [];
  lines.push(`# Normies Artifact Runway`);
  lines.push("");
  lines.push(`Selector: \`${packet.selector}\``);
  lines.push(`Goal: \`${packet.goal}\``);
  lines.push(`Generated: ${packet.generatedAt}`);
  lines.push(`Census snapshot: ${packet.censusSnapshot || "none"}`);
  lines.push(`Receipt hash: \`${packet.receiptHash}\``);
  lines.push("");
  lines.push(`## Safety boundary`);
  lines.push("");
  for (const b of BOUNDARIES) lines.push(`- ${b}`);
  lines.push("");
  lines.push(`## Coverage summary`);
  lines.push("");
  lines.push(`| Token | Name | Type | Coverage | Next missing command |`);
  lines.push(`|---|---|---|---:|---|`);
  for (const agent of packet.agents) {
    lines.push(`| ${agent.tokenId} | ${agent.name} | ${agent.type} | ${agent.coverage.present}/${agent.coverage.total} (${agent.coverage.percent}%) | \`${agent.nextCommands[0] || "none"}\` |`);
  }
  lines.push("");
  for (const agent of packet.agents) {
    lines.push(`## Normie #${agent.tokenId}: ${agent.name}`);
    lines.push("");
    lines.push(`- Type: ${agent.type}`);
    lines.push(`- Operator: ${agent.operator}`);
    lines.push(`- Local profile card: ${agent.hasCard ? "yes" : "no"}`);
    lines.push(`- Coverage: ${agent.coverage.present}/${agent.coverage.total} packets present`);
    lines.push("");
    lines.push(`### First commands to repair the runway`);
    lines.push("");
    if (agent.nextCommands.length) for (const cmd of agent.nextCommands) lines.push(`- \`${cmd}\``);
    else lines.push("- All tracked artifacts are present locally.");
    lines.push("");
    lines.push(`### Artifact matrix`);
    lines.push("");
    lines.push(`| Priority | Kind | Status | Newest file | Command |`);
    lines.push(`|---:|---|---|---|---|`);
    for (const row of agent.artifacts) {
      lines.push(`| ${row.priority} | ${row.kind} | ${row.status} | ${row.newest?.path || ""} | \`${row.command}\` |`);
    }
    lines.push("");
  }
  return lines.join("\n") + "\n";
}

function renderCsv(packet) {
  const lines = ["tokenId,name,goal,kind,status,priority,command,newestFile,files"];
  for (const agent of packet.agents) {
    for (const row of agent.artifacts) {
      lines.push([agent.tokenId, agent.name, packet.goal, row.kind, row.status, row.priority, row.command, row.newest?.path || "", row.files.join(" ")].map(csv).join(","));
    }
  }
  return lines.join("\n") + "\n";
}

function renderSafeCommands(packet) {
  const lines = [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    "# Generated by artifact-runway.mjs.",
    "# Review before running. These commands generate local files only.",
    "# No RPC, API, signer, broadcast, funding, bonding, deployment, or posting command is included.",
    "",
  ];
  const seen = new Set();
  for (const agent of packet.agents) {
    lines.push(`echo '== Normie #${agent.tokenId} artifact runway =='`);
    for (const cmd of agent.nextCommands) {
      if (seen.has(cmd)) continue;
      seen.add(cmd);
      lines.push(cmd);
    }
    lines.push("");
  }
  return lines.join("\n") + "\n";
}

function renderHtml(packet) {
  const agentCards = packet.agents.map(agent => `
    <section>
      <h2>Normie #${esc(agent.tokenId)}: ${esc(agent.name)}</h2>
      <p><strong>Goal:</strong> ${esc(packet.goal)} · <strong>Coverage:</strong> ${agent.coverage.present}/${agent.coverage.total} (${agent.coverage.percent}%) · <strong>Type:</strong> ${esc(agent.type)}</p>
      <h3>Next safe commands</h3>
      <ol>${(agent.nextCommands.length ? agent.nextCommands : ["All tracked artifacts are present locally."]).map(cmd => `<li><code>${esc(cmd)}</code></li>`).join("")}</ol>
      <table><thead><tr><th>Priority</th><th>Kind</th><th>Status</th><th>Newest</th><th>Command</th></tr></thead><tbody>
        ${agent.artifacts.map(row => `<tr class="${row.status}"><td>${row.priority}</td><td>${esc(row.kind)}</td><td>${esc(row.status)}</td><td>${esc(row.newest?.path || "")}</td><td><code>${esc(row.command)}</code></td></tr>`).join("")}
      </tbody></table>
    </section>`).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Normies Artifact Runway</title>
  <style>
    body { background:#111; color:#e8e0d0; font:15px/1.55 ui-monospace, SFMono-Regular, Menlo, monospace; margin:0; padding:32px; }
    main { max-width:1180px; margin:0 auto; }
    h1,h2,h3 { color:#f5efe0; }
    section { border:1px solid #3a342b; background:#181713; margin:18px 0; padding:18px; border-radius:10px; }
    table { border-collapse:collapse; width:100%; margin-top:12px; }
    th,td { border-bottom:1px solid #333; padding:8px; text-align:left; vertical-align:top; }
    th { color:#cdbb91; }
    code { color:#f0d28a; white-space:pre-wrap; }
    .missing td:nth-child(3) { color:#ffbf80; }
    .present td:nth-child(3) { color:#9fd49f; }
    .boundary { color:#b7ad9a; }
  </style>
</head>
<body><main>
  <h1>Normies Artifact Runway</h1>
  <p>Selector <code>${esc(packet.selector)}</code> · Goal <code>${esc(packet.goal)}</code> · Generated ${esc(packet.generatedAt)}</p>
  <p class="boundary">${BOUNDARIES.map(esc).join(" ")}</p>
  ${agentCards}
</main></body></html>
`;
}

function writePacket(runway, opts, selector, census) {
  const outDir = makeOutputDir(opts, selector);
  const base = {
    tool: "artifact-runway.mjs",
    generatedAt: new Date().toISOString(),
    selector,
    goal: opts.goal,
    censusSnapshot: census?.file || null,
    boundaries: BOUNDARIES,
    agents: runway,
  };
  const hashPayload = JSON.stringify({ selector, goal: opts.goal, agents: runway.map(a => ({ tokenId: a.tokenId, coverage: a.coverage, nextCommands: a.nextCommands })) });
  const packet = { ...base, receiptHash: sha256(hashPayload) };
  const json = JSON.stringify(packet, null, 2) + "\n";
  fs.writeFileSync(path.join(outDir, "artifact-runway.json"), json);
  fs.writeFileSync(path.join(outDir, "artifact-runway.md"), renderMarkdown(packet));
  fs.writeFileSync(path.join(outDir, "coverage.csv"), renderCsv(packet));
  fs.writeFileSync(path.join(outDir, "safe-commands.sh"), renderSafeCommands(packet), { mode: 0o755 });
  fs.writeFileSync(path.join(outDir, "index.html"), renderHtml(packet));
  return { outDir, packet };
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const census = latestJson(CENSUS_DIR);
    const rows = censusRows(census?.data);
    const cards = loadCards();
    const { rows: selectedRows, selector } = selectRows(opts, rows);
    if (!selectedRows.length) throw new Error("Selector matched no Normies in local census/watchlist data");
    const agents = selectedRows.map(row => normalizeAgent(row, cards.get(String(row.tokenId))));
    const runway = buildRunway(agents, opts, selector, census);
    const { outDir, packet } = writePacket(runway, opts, selector, census);
    if (opts.json) console.log(JSON.stringify({ outDir: rel(outDir), receiptHash: packet.receiptHash, agents: packet.agents.map(a => ({ tokenId: a.tokenId, coverage: a.coverage, nextCommands: a.nextCommands })) }, null, 2));
    else {
      console.log(`Artifact runway written: ${rel(outDir)}`);
      console.log(`Goal: ${opts.goal}`);
      console.log(`Receipt hash: ${packet.receiptHash}`);
      for (const agent of packet.agents) console.log(`#${agent.tokenId} ${agent.name}: ${agent.coverage.present}/${agent.coverage.total} present, next: ${agent.nextCommands[0] || "none"}`);
    }
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

main();
