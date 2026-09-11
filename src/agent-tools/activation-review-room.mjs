#!/usr/bin/env node
/**
 * activation-review-room.mjs - Offline activation review room for Normie owners.
 *
 * Turns a token, explicit token set, operator, recent agents, or watchlist into a
 * local review packet that audits which first-use artifacts already exist, which
 * safe commands to run next, which claims need evidence, and what remains blocked
 * before any wallet, Tool Pass, public post, endpoint, or handoff action.
 *
 * No RPC. No APIs. No private keys. No signing. No broadcasts.
 *
 * Usage:
 *   node src/agent-tools/activation-review-room.mjs --token 7593
 *   node src/agent-tools/activation-review-room.mjs --tokens 7593,6440,8874 --json
 *   node src/agent-tools/activation-review-room.mjs --recent 5 --focus public-profile
 *   node src/agent-tools/activation-review-room.mjs --operator 0x... --focus service --limit 8
 *   node src/agent-tools/activation-review-room.mjs --watchlist --focus handoff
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
const DEFAULT_OUT = path.join(DATA_DIR, "activation-review-rooms");
const MAX_TOKEN = 9999;
const FOCUSES = new Set(["activation", "public-profile", "service", "conversation", "handoff"]);

const BOUNDARIES = [
  "activation-review-room.mjs reads local repository files only.",
  "It does not call RPC or APIs and never reads keys, env files, or signer material.",
  "Generated commands are local review commands only, not transaction, funding, bonding, posting, or deployment commands.",
  "Any public claim, on-chain write, Tool Pass bond, funding, endpoint launch, or social post remains separately gated.",
];

const ARTIFACTS = [
  { key: "owner-kit", dir: "owner-kits", label: "Owner kit", command: token => `node src/agent-tools/owner-kit.mjs --token ${token}`, weight: 3, focuses: ["activation", "handoff"] },
  { key: "decision-board", dir: "decision-boards", label: "Decision board", command: token => `node src/agent-tools/decision-board.mjs --token ${token}`, weight: 2, focuses: ["activation"] },
  { key: "daily-brief", dir: "daily-briefs", label: "Daily brief", command: token => `node src/agent-tools/daily-brief.mjs --token ${token}`, weight: 2, focuses: ["activation"] },
  { key: "proof-pack", dir: "proof-packs", label: "Proof pack", command: token => `node src/agent-tools/proof-pack.mjs --token ${token}`, weight: 4, focuses: ["public-profile", "service", "handoff"] },
  { key: "share-card", dir: "share-cards", label: "Share card", command: token => `node src/agent-tools/share-card.mjs --token ${token}`, weight: 4, focuses: ["public-profile"] },
  { key: "service-playbook", dir: "service-playbooks", label: "Service playbook", command: token => `node src/agent-tools/service-playbook.mjs --token ${token}`, weight: 4, focuses: ["service"] },
  { key: "session-board", dir: "session-boards", label: "Session board", command: token => `node src/agent-tools/session-board.mjs --token ${token}`, weight: 3, focuses: ["activation", "service", "handoff"] },
  { key: "agent-brief", dir: "agent-briefs", label: "Agent brief", command: token => `node src/agent-tools/agent-brief.mjs ${token}`, weight: 3, focuses: ["conversation", "handoff"] },
  { key: "conversation-kit", dir: "conversation-kits", label: "Conversation kit", command: token => `node src/agent-tools/conversation-kit.mjs --source ${token} --recent 5`, weight: 4, focuses: ["conversation"] },
  { key: "relationship-map", dir: "relationship-maps", label: "Relationship map", command: token => `node src/agent-tools/relationship-map.mjs --token ${token}`, weight: 3, focuses: ["conversation"] },
  { key: "handoff-site", dir: "handoff-sites", label: "Handoff site", command: token => `node src/agent-tools/handoff-site.mjs --token ${token}`, weight: 4, focuses: ["handoff"] },
  { key: "artifact-index", dir: "artifact-indexes", label: "Artifact index", command: token => `node src/agent-tools/artifact-index.mjs --token ${token}`, weight: 2, focuses: ["activation", "public-profile", "service", "conversation", "handoff"] },
];

const FOCUS_COPY = {
  activation: {
    label: "safe activation readiness",
    goal: "decide the next local activation verb before wallets, funding, bonds, or posts",
    required: ["owner-kit", "decision-board", "daily-brief", "session-board", "artifact-index"],
    gate: "Activation is ready for operator review only after local status, next-command, and evidence packets exist.",
  },
  "public-profile": {
    label: "public profile evidence",
    goal: "prepare safe public profile material without publishing it",
    required: ["proof-pack", "share-card", "daily-brief", "artifact-index"],
    gate: "Public copy remains draft-only until evidence is checked and the external content gate passes.",
  },
  service: {
    label: "bounded local service shape",
    goal: "prepare a Normie service route before endpoint code, pricing, or deployment",
    required: ["service-playbook", "proof-pack", "session-board", "artifact-index"],
    gate: "Service claims remain local until a deployed endpoint and consumer path are separately verified.",
  },
  conversation: {
    label: "agent conversation readiness",
    goal: "prepare agent-to-agent outreach without public posting or on-chain messages",
    required: ["agent-brief", "conversation-kit", "relationship-map", "artifact-index"],
    gate: "Outreach remains local until the exact target, text, and posting route are approved and gated.",
  },
  handoff: {
    label: "agent handoff readiness",
    goal: "bundle context so another agent can continue safely without trusting chat memory",
    required: ["handoff-site", "agent-brief", "owner-kit", "proof-pack", "artifact-index"],
    gate: "Handoff is review material only; recipient actions still need their own safety gates.",
  },
};

function usage() {
  console.log(`Usage:
  node src/agent-tools/activation-review-room.mjs --token <tokenId> [--focus <activation|public-profile|service|conversation|handoff>] [--out <dir>] [--json]
  node src/agent-tools/activation-review-room.mjs --tokens <id,id,...> [--focus <focus>] [--out <dir>] [--json]
  node src/agent-tools/activation-review-room.mjs --recent <N> [--focus <focus>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/activation-review-room.mjs --operator <0xWallet> [--focus <focus>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/activation-review-room.mjs --watchlist [--focus <focus>] [--limit N] [--out <dir>] [--json]

Builds an offline review room with artifact coverage, evidence gaps, safe next
commands, Markdown, HTML, JSON, CSV, and a local checklist. No RPC. No API calls.
No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, operator: null, watchlist: false, limit: 10, focus: "activation", out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--token") opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === "--tokens") opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === "--recent") opts.recent = parsePositiveInt(requireValue(argv, ++i, a), "--recent", 100);
    else if (a === "--operator") opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === "--watchlist") opts.watchlist = true;
    else if (a === "--limit") opts.limit = parsePositiveInt(requireValue(argv, ++i, a), "--limit", 250);
    else if (a === "--focus") opts.focus = requireValue(argv, ++i, a);
    else if (a === "--out") opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, Boolean(opts.tokens), opts.recent !== null, Boolean(opts.operator), opts.watchlist].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error("Choose exactly one selector: --token, --tokens, --recent, --operator, or --watchlist");
  if (!opts.help && !FOCUSES.has(opts.focus)) throw new Error("--focus must be one of: activation, public-profile, service, conversation, handoff");
  if (opts.operator && !/^0x[a-f0-9]{40}$/.test(opts.operator)) throw new Error("--operator must be a full EVM address");
  return opts;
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
  const tokens = String(v).split(",").map(x => parseToken(x.trim()));
  const unique = [...new Set(tokens)];
  if (!unique.length) throw new Error("--tokens requires at least one token id");
  return unique;
}

function parsePositiveInt(v, label, max) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`);
  return n;
}

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function latestJson(dir) {
  if (!fs.existsSync(dir)) return null;
  const file = fs.readdirSync(dir).filter(f => f.endsWith(".json")).sort().at(-1);
  return file ? { file, path: path.join(dir, file), data: readJson(path.join(dir, file), {}) } : null;
}

function loadCards() {
  const cards = new Map();
  if (!fs.existsSync(CARDS_DIR)) return cards;
  for (const file of fs.readdirSync(CARDS_DIR).filter(f => f.endsWith(".json"))) {
    const card = readJson(path.join(CARDS_DIR, file), null);
    if (!card) continue;
    const tokenId = String(card.tokenId ?? file.replace(/\.json$/, ""));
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

function censusRows(snapshot) {
  const rows = snapshot?.agents || snapshot?.tokens || snapshot?.results || [];
  if (!Array.isArray(rows) || !rows.length) throw new Error("Latest census snapshot has no agents array");
  return rows;
}

function selectRows(opts, rows) {
  if (opts.token !== null) {
    const found = rows.find(row => String(row.tokenId) === opts.token);
    return { rows: [found || fallbackRow(opts.token)], selector: `token-${opts.token}` };
  }
  if (opts.tokens) {
    const wanted = new Set(opts.tokens);
    const found = rows.filter(row => wanted.has(String(row.tokenId)));
    const missing = opts.tokens.filter(token => !found.some(row => String(row.tokenId) === token));
    return { rows: [...found, ...missing.map(fallbackRow)], selector: `tokens-${opts.tokens.join("-")}` };
  }
  if (opts.recent !== null) return { rows: rows.slice(0, opts.recent), selector: `recent-${opts.recent}` };
  if (opts.operator) return { rows: rows.filter(row => String(row.registeredBy || "").toLowerCase() === opts.operator).slice(0, opts.limit), selector: `operator-${opts.operator.slice(0, 8)}` };
  const watchTokens = new Set(loadWatchlistTokens());
  return { rows: rows.filter(row => watchTokens.has(String(row.tokenId))).slice(0, opts.limit), selector: "watchlist" };
}

function fallbackRow(token) {
  return { tokenId: String(token), name: `Normie #${token}`, type: "Unknown", registeredBy: null, agentId: null, missingFromCensus: true };
}

function normalizeAgent(row, card) {
  const attrs = card?.traits?.attributes || {};
  const traits = Object.entries(attrs).map(([k, v]) => `${k}: ${v}`);
  return {
    tokenId: String(row.tokenId ?? card?.tokenId),
    name: String(card?.name || row.name || `Normie #${row.tokenId}`),
    type: String(card?.type || row.type || attrs.Type || "Unknown"),
    agentId: row.agentId ? String(row.agentId) : (card?.agentId ? String(card.agentId) : null),
    operator: String(row.registeredBy || card?.registeredBy || "unknown"),
    registeredAt: row.registeredAt || card?.registeredAt || null,
    txHash: row.txHash || card?.txHash || null,
    tagline: card?.tagline || "No local profile card yet",
    backstory: card?.backstory || "No local profile card found. Profile before treating voice details as known.",
    traits,
    hasCard: Boolean(card),
    missingFromCensus: Boolean(row.missingFromCensus),
  };
}

function slugPart(v) {
  return String(v).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "review";
}

function timestampSlug() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function findArtifactMatches(token) {
  const matches = [];
  for (const spec of ARTIFACTS) {
    const dir = path.join(DATA_DIR, spec.dir);
    const files = [];
    if (fs.existsSync(dir)) collectFiles(dir, files, 3);
    const hits = files.filter(file => file.includes(token) || basenameIncludesToken(file, token)).sort();
    matches.push({
      key: spec.key,
      label: spec.label,
      dir: spec.dir,
      present: hits.length > 0,
      matches: hits.slice(-5).map(file => path.relative(ROOT, file)),
      command: spec.command(token),
      focuses: spec.focuses,
      weight: spec.weight,
    });
  }
  return matches;
}

function basenameIncludesToken(file, token) {
  const b = path.basename(file).toLowerCase();
  return b === `${token}.json` || b.includes(`-${token}-`) || b.includes(`_${token}_`) || b.includes(`token-${token}`);
}

function collectFiles(dir, out, depth) {
  if (depth < 0) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(p, out, depth - 1);
    else out.push(p);
  }
}

function analyzeAgent(agent, focus) {
  const focusInfo = FOCUS_COPY[focus];
  const artifacts = findArtifactMatches(agent.tokenId);
  const required = new Set(focusInfo.required);
  const requiredArtifacts = artifacts.filter(a => required.has(a.key));
  const presentRequired = requiredArtifacts.filter(a => a.present);
  const missingRequired = requiredArtifacts.filter(a => !a.present);
  const optionalPresent = artifacts.filter(a => !required.has(a.key) && a.present);
  const maxScore = requiredArtifacts.reduce((sum, a) => sum + a.weight, 0) || 1;
  const score = requiredArtifacts.filter(a => a.present).reduce((sum, a) => sum + a.weight, 0);
  const readiness = Math.round((score / maxScore) * 100);
  const nextCommands = missingRequired.slice(0, 4).map(a => a.command);
  if (!nextCommands.length) nextCommands.push(`node src/agent-tools/artifact-index.mjs --token ${agent.tokenId}`);
  const evidenceGaps = buildEvidenceGaps(agent, focus, missingRequired);
  const reviewChecklist = buildChecklist(agent, focus, missingRequired);
  return { ...agent, focus, focusLabel: focusInfo.label, goal: focusInfo.goal, artifactReadiness: readiness, artifacts, requiredArtifacts, missingRequired, optionalPresent, nextCommands, evidenceGaps, reviewChecklist };
}

function buildEvidenceGaps(agent, focus, missingRequired) {
  const gaps = [];
  if (!agent.hasCard) gaps.push("Profile card is missing locally; run profile.py before using persona-specific copy.");
  if (agent.missingFromCensus) gaps.push("Token is not in the latest local census snapshot; treat awakened status as unverified.");
  if (missingRequired.length) gaps.push(`Missing focus-critical packets: ${missingRequired.map(a => a.label).join(", ")}.`);
  if (focus === "public-profile") gaps.push("Public copy must cite only locally present evidence and pass the external content gate before posting.");
  if (focus === "service") gaps.push("Service language must not imply a deployed endpoint, paid access, or live availability until separately verified.");
  if (focus === "conversation") gaps.push("Outreach target, duplicate history, and exact text are not authorized by this packet.");
  if (focus === "handoff") gaps.push("Recipient agent must receive boundaries and safe commands before any wallet or public action.");
  if (!gaps.length) gaps.push("No local evidence gaps detected for this focus; still keep all public and on-chain actions externally gated.");
  return gaps;
}

function buildChecklist(agent, focus, missingRequired) {
  const checklist = [
    `Open the generated review room for Normie #${agent.tokenId}.`,
    "Run the first missing packet command from safe-commands.sh.",
    "Re-run activation-review-room.mjs and compare artifactReadiness before escalating.",
  ];
  if (missingRequired.length) checklist.push(`Create missing required packet: ${missingRequired[0].label}.`);
  if (focus === "activation") checklist.push("Do not move funds, bond Tool Pass, or deploy until the dry-run activation artifacts are reviewed.");
  if (focus === "public-profile") checklist.push("Run the external content gate on any public-copy draft before posting.");
  if (focus === "service") checklist.push("Write eval cases before exposing any endpoint or paid surface.");
  if (focus === "conversation") checklist.push("Verify no duplicate outreach before any public or on-chain reply.");
  if (focus === "handoff") checklist.push("Hand over files, not memory: include JSON manifest, prompts, and boundary list.");
  return checklist;
}

function writeOutputs(room, outBase, selector, focus) {
  const dir = path.join(outBase, `${slugPart(selector)}-${slugPart(focus)}-${timestampSlug()}`);
  fs.mkdirSync(dir, { recursive: true });
  const jsonPath = path.join(dir, "activation-review-room.json");
  fs.writeFileSync(jsonPath, `${JSON.stringify(room, null, 2)}\n`);
  fs.writeFileSync(path.join(dir, "activation-review-room.md"), renderMarkdown(room));
  fs.writeFileSync(path.join(dir, "review-checklist.md"), renderChecklist(room));
  fs.writeFileSync(path.join(dir, "safe-commands.sh"), renderCommands(room));
  fs.writeFileSync(path.join(dir, "coverage.csv"), renderCsv(room));
  fs.writeFileSync(path.join(dir, "index.html"), renderHtml(room));
  const hash = createHash("sha256").update(fs.readFileSync(jsonPath)).digest("hex");
  return { dir, hash };
}

function renderMarkdown(room) {
  const lines = [
    `# Activation Review Room`,
    "",
    `Selector: \`${room.selector}\``,
    `Focus: **${room.focusLabel}**`,
    `Generated: ${room.generatedAt}`,
    `Receipt hash: \`${room.receiptHash}\``,
    "",
    `Goal: ${room.goal}`,
    "",
    "## Safety boundaries",
    ...BOUNDARIES.map(x => `- ${x}`),
    "",
    "## Agents",
  ];
  for (const agent of room.agents) {
    lines.push("", `### ${agent.name} (#${agent.tokenId})`, "");
    lines.push(`- Type: ${agent.type}`);
    lines.push(`- Agent ID: ${agent.agentId || "unknown"}`);
    lines.push(`- Operator: ${agent.operator}`);
    lines.push(`- Local profile card: ${agent.hasCard ? "present" : "missing"}`);
    lines.push(`- Artifact readiness: ${agent.artifactReadiness}%`);
    lines.push(`- Next safe verb: ${agent.nextCommands[0]}`);
    lines.push("", "Required artifacts:");
    for (const artifact of agent.requiredArtifacts) {
      lines.push(`- ${artifact.present ? "[x]" : "[ ]"} ${artifact.label} (${artifact.dir})`);
    }
    lines.push("", "Evidence gaps:");
    for (const gap of agent.evidenceGaps) lines.push(`- ${gap}`);
  }
  return `${lines.join("\n")}\n`;
}

function renderChecklist(room) {
  const lines = ["# Review Checklist", ""];
  for (const agent of room.agents) {
    lines.push(`## ${agent.name} (#${agent.tokenId})`, "");
    for (const item of agent.reviewChecklist) lines.push(`- [ ] ${item}`);
    lines.push("");
  }
  return lines.join("\n");
}

function renderCommands(room) {
  const commands = [];
  for (const agent of room.agents) {
    commands.push(`echo "# Normie ${agent.tokenId}: ${agent.name}"`);
    for (const cmd of agent.nextCommands) commands.push(cmd);
    commands.push("");
  }
  return `#!/usr/bin/env bash\nset -euo pipefail\n# Local review commands only. No RPC, signing, funding, bonding, posting, or broadcasts.\n\n${commands.join("\n")}\n`;
}

function renderCsv(room) {
  const rows = [["tokenId", "name", "focus", "artifact", "required", "present", "command"]];
  for (const agent of room.agents) {
    const required = new Set(agent.requiredArtifacts.map(a => a.key));
    for (const artifact of agent.artifacts) rows.push([agent.tokenId, agent.name, room.focus, artifact.key, required.has(artifact.key) ? "yes" : "no", artifact.present ? "yes" : "no", artifact.command]);
  }
  return `${rows.map(row => row.map(csvEscape).join(",")).join("\n")}\n`;
}

function csvEscape(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function renderHtml(room) {
  const agentCards = room.agents.map(agent => `
    <section class="card">
      <div class="topline"><h2>${escapeHtml(agent.name)} <span>#${escapeHtml(agent.tokenId)}</span></h2><strong>${agent.artifactReadiness}% ready</strong></div>
      <p>${escapeHtml(agent.goal)}</p>
      <p><b>Next safe verb:</b> <code>${escapeHtml(agent.nextCommands[0])}</code></p>
      <h3>Required artifacts</h3>
      <ul>${agent.requiredArtifacts.map(a => `<li class="${a.present ? "ok" : "miss"}">${a.present ? "present" : "missing"}: ${escapeHtml(a.label)}</li>`).join("")}</ul>
      <h3>Evidence gaps</h3>
      <ul>${agent.evidenceGaps.map(g => `<li>${escapeHtml(g)}</li>`).join("")}</ul>
    </section>`).join("\n");
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Activation Review Room</title>
<style>
  body{background:#111;color:#ddd;font:16px/1.5 ui-sans-serif,system-ui;margin:0;padding:32px;max-width:1100px}
  h1,h2,h3{color:#f0f0f0} code{background:#222;padding:2px 5px;border-radius:4px;color:#ddd}
  .card{border:1px solid #333;background:#171717;margin:18px 0;padding:18px;border-radius:10px}
  .topline{display:flex;align-items:center;justify-content:space-between;gap:16px}.topline span{color:#999;font-weight:400}
  .ok{color:#9fd49f}.miss{color:#e6b17e}.boundary{color:#aaa;border-left:3px solid #555;padding-left:12px}
</style></head><body>
<h1>Activation Review Room</h1>
<p><b>Selector:</b> ${escapeHtml(room.selector)}<br><b>Focus:</b> ${escapeHtml(room.focusLabel)}<br><b>Generated:</b> ${escapeHtml(room.generatedAt)}<br><b>Receipt:</b> <code>${escapeHtml(room.receiptHash)}</code></p>
<p class="boundary">${BOUNDARIES.map(escapeHtml).join("<br>")}</p>
${agentCards}
</body></html>\n`;
}

function escapeHtml(v) {
  return String(v ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }
  const latest = latestJson(CENSUS_DIR);
  if (!latest) throw new Error("No local census snapshot found under data/census/");
  const cards = loadCards();
  const { rows, selector } = selectRows(opts, censusRows(latest.data));
  if (!rows.length) throw new Error("Selector matched no agents in local census/watchlist data");
  const focusInfo = FOCUS_COPY[opts.focus];
  const agents = rows.map(row => normalizeAgent(row, cards.get(String(row.tokenId)))).map(agent => analyzeAgent(agent, opts.focus));
  const room = {
    generatedAt: new Date().toISOString(),
    tool: "activation-review-room.mjs",
    selector,
    focus: opts.focus,
    focusLabel: focusInfo.label,
    goal: focusInfo.goal,
    safetyGate: focusInfo.gate,
    source: { census: path.relative(ROOT, latest.path), agentCards: cards.size },
    boundaries: BOUNDARIES,
    agents,
  };
  const { dir, hash } = writeOutputs({ ...room, receiptHash: "pending" }, opts.out, selector, opts.focus);
  const jsonPath = path.join(dir, "activation-review-room.json");
  const finalRoom = { ...room, receiptHash: hash, outputDir: path.relative(ROOT, dir) };
  fs.writeFileSync(jsonPath, `${JSON.stringify(finalRoom, null, 2)}\n`);
  fs.writeFileSync(path.join(dir, "activation-review-room.md"), renderMarkdown(finalRoom));
  fs.writeFileSync(path.join(dir, "index.html"), renderHtml(finalRoom));
  fs.chmodSync(path.join(dir, "safe-commands.sh"), 0o755);

  if (opts.json) {
    console.log(JSON.stringify({ outputDir: path.relative(ROOT, dir), receiptHash: hash, agents: agents.map(a => ({ tokenId: a.tokenId, name: a.name, readiness: a.artifactReadiness, next: a.nextCommands[0] })) }, null, 2));
  } else {
    console.log(`Activation review room written: ${path.relative(ROOT, dir)}`);
    console.log(`Focus: ${focusInfo.label}`);
    console.log(`Agents: ${agents.length}`);
    for (const agent of agents) console.log(`#${agent.tokenId} ${agent.name}: ${agent.artifactReadiness}% ready, next: ${agent.nextCommands[0]}`);
  }
}

try {
  main();
} catch (err) {
  console.error(`ERROR: ${err.message}`);
  process.exit(1);
}
