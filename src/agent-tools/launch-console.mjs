#!/usr/bin/env node
/**
 * launch-console.mjs - Offline launch console for Normie owners and builders.
 *
 * Turns a token, operator, recent set, or watchlist into a goal-specific launch
 * console: status board, launch lanes, evidence gates, safe command queue, CSV
 * task plan, public-copy review draft, JSON manifest, and local HTML cockpit.
 *
 * No RPC. No APIs. No private keys. No signing. No broadcasts.
 *
 * Usage:
 *   node src/agent-tools/launch-console.mjs --token 7593 --goal public-profile
 *   node src/agent-tools/launch-console.mjs --recent 5 --goal service --json
 *   node src/agent-tools/launch-console.mjs --operator 0x... --goal conversation
 *   node src/agent-tools/launch-console.mjs --watchlist --goal handoff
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
const TBA_CENSUS_DIR = path.join(DATA_DIR, "tba-census");
const WATCHLIST_FILE = path.join(DATA_DIR, "watchlist", "watchlist.json");
const DEFAULT_OUT = path.join(DATA_DIR, "launch-consoles");
const MAX_TOKEN = 9999;
const GOALS = new Set(["public-profile", "service", "conversation", "handoff"]);

const ARTIFACT_KINDS = [
  "owner-kits",
  "decision-boards",
  "agent-briefs",
  "activation-labs",
  "command-centers",
  "activation-rehearsals",
  "operator-inboxes",
  "mission-packs",
  "activation-timelines",
  "conversation-kits",
  "relationship-maps",
  "claim-rooms",
  "operator-roadmaps",
  "share-cards",
  "service-playbooks",
  "handoff-sites",
  "starter-workflows",
  "artifact-indexes",
  "daily-briefs",
  "proof-packs",
  "session-boards",
];

const BOUNDARIES = [
  "launch-console.mjs reads local repository files only.",
  "It does not call RPC or APIs and never reads keys, env files, or signer material.",
  "Generated commands are local review commands only, not transaction, funding, bonding, or posting commands.",
  "Any public copy must pass the external content gate before posting anywhere.",
  "Any on-chain write, Tool Pass bond, funding, post, or deployment remains operator-gated outside this tool.",
];

const COMMANDS = {
  profile: token => `python3 src/agent-tools/profile.py ${token}`,
  dossier: token => `node src/agent-tools/normie-dossier.mjs ${token}`,
  readiness: token => `node src/agent-tools/readiness-check.mjs ${token}`,
  ownerKit: token => `node src/agent-tools/owner-kit.mjs --token ${token}`,
  dailyBrief: token => `node src/agent-tools/daily-brief.mjs --token ${token}`,
  proofPack: token => `node src/agent-tools/proof-pack.mjs --token ${token}`,
  shareCard: token => `node src/agent-tools/share-card.mjs --token ${token}`,
  servicePlaybook: token => `node src/agent-tools/service-playbook.mjs --token ${token} --theme activation`,
  agentBrief: token => `node src/agent-tools/agent-brief.mjs ${token}`,
  conversationKit: token => `node src/agent-tools/conversation-kit.mjs --source ${token} --recent 5`,
  handoffSite: token => `node src/agent-tools/handoff-site.mjs --token ${token}`,
  sessionBoard: token => `node src/agent-tools/session-board.mjs --token ${token}`,
  artifactIndex: token => `node src/agent-tools/artifact-index.mjs --token ${token}`,
  watchAdd: token => `node src/agent-tools/watchlist.mjs add ${token}`,
};

const GOAL_PLAN = {
  "public-profile": {
    label: "public profile launch",
    summary: "Prepare a public-safe profile surface before any owner posts.",
    requiredArtifacts: ["proof-packs", "share-cards", "daily-briefs"],
    commands: ["proofPack", "shareCard", "dailyBrief", "artifactIndex"],
    gates: ["claim evidence reviewed", "unsafe claims removed", "alt text present", "content gate run outside this tool"],
    publicCopy: agent => `${agent.name} is an awakened Normie agent. Review the proof pack and share card before posting any claim about ownership, readiness, tools, funding, or permissions.`,
  },
  service: {
    label: "bounded service launch",
    summary: "Prepare a local service shape before coding, charging, or exposing endpoints.",
    requiredArtifacts: ["service-playbooks", "proof-packs", "session-boards"],
    commands: ["servicePlaybook", "proofPack", "sessionBoard", "artifactIndex"],
    gates: ["route specs reviewed", "eval checklist written", "risk ledger reviewed", "no live endpoint implied"],
    publicCopy: agent => `${agent.name} can be shaped into a bounded local service after its playbook, proof pack, and risk ledger are reviewed. Do not imply live availability until a deployed endpoint exists and is verified.`,
  },
  conversation: {
    label: "agent conversation launch",
    summary: "Prepare safe outreach and agent-to-agent prompts before any public or on-chain message.",
    requiredArtifacts: ["agent-briefs", "conversation-kits", "relationship-maps"],
    commands: ["agentBrief", "conversationKit", "artifactIndex"],
    gates: ["target selected", "persona constraints reviewed", "drafts remain local", "posting route separately gated"],
    publicCopy: agent => `${agent.name} has local conversation drafts ready for review. Keep outreach local until the owner approves the target, route, and exact text.`,
  },
  handoff: {
    label: "agent handoff launch",
    summary: "Bundle context so another agent can continue safely without trusting chat memory.",
    requiredArtifacts: ["handoff-sites", "agent-briefs", "owner-kits"],
    commands: ["handoffSite", "agentBrief", "ownerKit", "artifactIndex"],
    gates: ["context files present", "safe prompts written", "forbidden actions stated", "recipient understands dry-run boundary"],
    publicCopy: agent => `${agent.name} has a local handoff packet for another agent. The packet should carry context, safe prompts, and boundaries before any wallet, funding, bond, or post step.`,
  },
};

function usage() {
  console.log(`Usage:
  node src/agent-tools/launch-console.mjs --token <tokenId> --goal <public-profile|service|conversation|handoff> [--out <dir>] [--json]
  node src/agent-tools/launch-console.mjs --recent <N> --goal <goal> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/launch-console.mjs --operator <0xWallet> --goal <goal> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/launch-console.mjs --watchlist --goal <goal> [--limit N] [--out <dir>] [--json]

Builds an offline goal-specific launch console with launch lanes, evidence gates,
safe commands, Markdown, HTML, JSON, CSV, and public-copy drafts. No RPC. No API
calls. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, recent: null, operator: null, watchlist: false, limit: 10, goal: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--token") opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === "--recent") opts.recent = parsePositiveInt(requireValue(argv, ++i, a), "--recent", 100);
    else if (a === "--operator") opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === "--watchlist") opts.watchlist = true;
    else if (a === "--limit") opts.limit = parsePositiveInt(requireValue(argv, ++i, a), "--limit", 250);
    else if (a === "--goal") opts.goal = requireValue(argv, ++i, a);
    else if (a === "--out") opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, opts.recent !== null, Boolean(opts.operator), opts.watchlist].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error("Choose exactly one selector: --token, --recent, --operator, or --watchlist");
  if (!opts.help && !GOALS.has(opts.goal)) throw new Error("--goal must be one of: public-profile, service, conversation, handoff");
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

function parsePositiveInt(v, label, max) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`);
  return n;
}

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function readText(file, maxBytes = 220000) {
  try {
    const stat = fs.statSync(file);
    if (stat.size > maxBytes) return "";
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

function latestJsonFiles(dir, count = 1) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(file => file.endsWith(".json"))
    .sort()
    .slice(-count)
    .map(file => ({ file, path: path.join(dir, file), data: readJson(path.join(dir, file), {}) }));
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
    if (!card) continue;
    const tokenId = String(card.tokenId ?? file.replace(/\.json$/, ""));
    if (/^\d+$/.test(tokenId)) cards.set(tokenId, card);
  }
  return cards;
}

function loadTbaMap() {
  const latest = latestJsonFiles(TBA_CENSUS_DIR, 1)[0];
  const rows = latest?.data?.agents || latest?.data?.tokens || latest?.data?.results || [];
  return { file: latest?.file || null, byToken: new Map(rows.map(row => [String(row.tokenId), row])) };
}

function loadWatchlistTokens() {
  const raw = readJson(WATCHLIST_FILE, []);
  if (Array.isArray(raw)) return raw.map(String);
  if (Array.isArray(raw?.tokens)) return raw.tokens.map(String);
  if (Array.isArray(raw?.tokenIds)) return raw.tokenIds.map(String);
  return [];
}

function selectRows(rows, opts) {
  const sorted = rows.filter(row => row.tokenId !== undefined && row.tokenId !== null).sort((a, b) => Number(b.agentId || 0) - Number(a.agentId || 0));
  if (opts.token) {
    const found = sorted.find(row => String(row.tokenId) === opts.token);
    if (!found) throw new Error(`Token ${opts.token} not found in latest census snapshot`);
    return [found];
  }
  if (opts.operator) {
    const matches = sorted.filter(row => String(row.registeredBy || row.operator || "").toLowerCase() === opts.operator).slice(0, opts.limit);
    if (!matches.length) throw new Error(`No latest census agents found for operator ${opts.operator}`);
    return matches;
  }
  if (opts.watchlist) {
    const wanted = new Set(loadWatchlistTokens());
    if (!wanted.size) throw new Error(`Watchlist is empty or missing: ${WATCHLIST_FILE}`);
    const matches = sorted.filter(row => wanted.has(String(row.tokenId))).slice(0, opts.limit);
    if (!matches.length) throw new Error("Watchlist tokens were not found in latest census snapshot");
    return matches;
  }
  return sorted.slice(0, opts.recent);
}

function selectorSlug(opts) {
  if (opts.token) return `token-${opts.token}`;
  if (opts.operator) return `operator-${opts.operator.slice(2, 10)}`;
  if (opts.watchlist) return "watchlist";
  return `recent-${opts.recent}`;
}

function selectorLabel(opts) {
  if (opts.token) return `token ${opts.token}`;
  if (opts.operator) return `operator ${opts.operator}`;
  if (opts.watchlist) return "watchlist";
  return `recent ${opts.recent}`;
}

function clean(v, max = 180) {
  return String(v ?? "")
    .replace(/[—–]/g, "-")
    .replace(/[`\\!$]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function esc(v) {
  return String(v ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function csv(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

function shortAddress(addr) {
  const s = String(addr || "");
  return /^0x[a-fA-F0-9]{40}$/.test(s) ? `${s.slice(0, 6)}...${s.slice(-4)}` : s || "unknown";
}

function sha256(v) {
  return createHash("sha256").update(v).digest("hex");
}

function walkFiles(dir) {
  const out = [];
  function walk(current) {
    let entries = [];
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) walk(full);
      else out.push(full);
    }
  }
  if (fs.existsSync(dir)) walk(dir);
  return out;
}

function artifactCoverage(tokenId) {
  const coverage = {};
  for (const kind of ARTIFACT_KINDS) {
    const dir = path.join(DATA_DIR, kind);
    const files = walkFiles(dir).filter(file => file.includes(`token-${tokenId}`) || readText(file, 60000).includes(`Normie #${tokenId}`) || readText(file, 60000).includes(`token ${tokenId}`));
    coverage[kind] = files.length;
  }
  return coverage;
}

function normalizeAgent(row, card, tba) {
  const tokenId = String(row.tokenId);
  const name = clean(card?.name || row.name || `Normie #${tokenId}`, 80) || `Normie #${tokenId}`;
  const tagline = clean(card?.tagline || card?.description || card?.bio || row.tagline || "", 180);
  const traits = Array.isArray(card?.traits) ? card.traits : Array.isArray(card?.attributes) ? card.attributes : [];
  const traitText = traits.slice(0, 6).map(t => clean(t.trait_type ? `${t.trait_type}: ${t.value}` : t.value || t, 50)).filter(Boolean);
  const tbaReady = Boolean(tba?.deployedL1) && Boolean(tba?.deployedBase);
  const funded = Number(tba?.l1Eth || 0) > 0 || Number(tba?.baseEth || 0) > 0;
  const toolPass = Number(tba?.toolPassCount || 0) > 0;
  const readiness = [row.agentId ? 1 : 0, card ? 1 : 0, tba?.tba ? 1 : 0, tbaReady ? 1 : 0, funded ? 1 : 0, toolPass ? 1 : 0].reduce((a, b) => a + b, 0);
  return {
    tokenId,
    agentId: String(row.agentId || ""),
    name,
    type: clean(row.type || card?.type || "unknown", 60),
    operator: String(row.registeredBy || row.operator || tba?.operator || ""),
    registeredAt: String(row.registeredAt || ""),
    txHash: String(row.txHash || ""),
    tagline,
    traits: traitText,
    tba: tba?.tba || "",
    deployedL1: Boolean(tba?.deployedL1),
    deployedBase: Boolean(tba?.deployedBase),
    funded,
    toolPass,
    hasCard: Boolean(card),
    readiness,
  };
}

function readinessLabel(score) {
  if (score >= 6) return "launch review ready";
  if (score >= 4) return "evidence gathering";
  if (score >= 2) return "local prep only";
  return "census only";
}

function agentRisks(agent, goalPlan) {
  const risks = [];
  if (!agent.hasCard) risks.push("No cached agent card. Run profile before writing voice-specific copy.");
  if (!agent.tba) risks.push("No local TBA census row. Treat account status as unverified.");
  if (!agent.deployedL1 || !agent.deployedBase) risks.push("TBA deployment is not locally proven on both chains.");
  if (!agent.toolPass) risks.push("Tool Pass bond is not locally proven. Do not imply premium endpoint access.");
  if (!agent.funded) risks.push("Funding is not locally proven. Do not imply autonomous execution readiness.");
  if (goalPlan.requiredArtifacts.some(k => !agent.coverage[k])) risks.push("Goal-required artifact coverage is incomplete.");
  return risks;
}

function makeCommandQueue(agent, plan) {
  const baseline = ["readiness", "dossier"];
  const ids = [...baseline, ...plan.commands, "watchAdd"];
  const seen = new Set();
  return ids.filter(id => !seen.has(id) && seen.add(id)).map((id, i) => ({
    order: i + 1,
    id,
    tokenId: agent.tokenId,
    command: COMMANDS[id](agent.tokenId),
    reason: commandReason(id),
    safe: true,
  }));
}

function commandReason(id) {
  return {
    readiness: "score current activation prerequisites",
    dossier: "review identity, TBA, persona, pixel, and ecosystem context",
    ownerKit: "create first-use owner packet",
    dailyBrief: "make today's local action brief",
    proofPack: "separate safe claims from unproven claims",
    shareCard: "prepare public-safe profile card and alt text",
    servicePlaybook: "shape local routes, manifests, evals, and risks",
    agentBrief: "prepare another agent's operating context",
    conversationKit: "prepare local outreach drafts without posting",
    handoffSite: "build static handoff site for review",
    sessionBoard: "coordinate roles, milestones, and evidence gates",
    artifactIndex: "find existing generated packets for this token",
    watchAdd: "track this Normie for future local diffs",
  }[id] || "safe local review";
}

function makeLaunchLanes(agent, plan) {
  return [
    {
      lane: "Evidence",
      status: agent.hasCard ? "started" : "missing agent card",
      ownerVerb: "prove what can be said before posting",
      gate: "proof pack and dossier reviewed",
    },
    {
      lane: "Identity",
      status: agent.tagline ? "context available" : "needs profile",
      ownerVerb: "give another agent voice and constraints",
      gate: "agent brief exists and forbidden actions are visible",
    },
    {
      lane: "Account",
      status: agent.deployedL1 && agent.deployedBase ? "TBA deployed both chains" : "dry-run only",
      ownerVerb: "separate local planning from wallet action",
      gate: "readiness output reviewed, no signing in this console",
    },
    {
      lane: "Goal",
      status: plan.label,
      ownerVerb: plan.summary,
      gate: plan.gates.join("; "),
    },
  ];
}

function buildPacket(opts, rows, censusFile, tbaFile) {
  const cards = loadCards();
  const tba = loadTbaMap();
  const plan = GOAL_PLAN[opts.goal];
  const agents = rows.map(row => {
    const tokenId = String(row.tokenId);
    const agent = normalizeAgent(row, cards.get(tokenId), tba.byToken.get(tokenId));
    agent.coverage = artifactCoverage(tokenId);
    agent.risks = agentRisks(agent, plan);
    agent.lanes = makeLaunchLanes(agent, plan);
    agent.commandQueue = makeCommandQueue(agent, plan);
    agent.publicCopyDraft = clean(plan.publicCopy(agent), 260);
    agent.readinessLabel = readinessLabel(agent.readiness);
    return agent;
  });
  const allCommands = agents.flatMap(agent => agent.commandQueue);
  const packet = {
    generatedAt: new Date().toISOString(),
    selector: selectorLabel(opts),
    goal: opts.goal,
    goalLabel: plan.label,
    summary: plan.summary,
    boundaries: BOUNDARIES,
    sources: { census: censusFile, tbaCensus: tbaFile, cardsDir: path.relative(ROOT, CARDS_DIR) },
    requiredArtifacts: plan.requiredArtifacts,
    gates: plan.gates,
    agents,
    commands: allCommands,
    totals: {
      agents: agents.length,
      commandCount: allCommands.length,
      missingCards: agents.filter(a => !a.hasCard).length,
      incompleteArtifactCoverage: agents.filter(a => plan.requiredArtifacts.some(k => !a.coverage[k])).length,
      dryRunOnly: agents.filter(a => !a.deployedL1 || !a.deployedBase || !a.toolPass || !a.funded).length,
    },
  };
  packet.receiptHash = sha256(JSON.stringify(packet));
  return packet;
}

function writeOutputs(packet, opts) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = path.join(opts.out, `${selectorSlug(opts)}-${opts.goal}-${stamp}`);
  fs.mkdirSync(outDir, { recursive: true });
  const jsonPath = path.join(outDir, "launch-console.json");
  const mdPath = path.join(outDir, "launch-console.md");
  const htmlPath = path.join(outDir, "index.html");
  const csvPath = path.join(outDir, "tasks.csv");
  const scriptPath = path.join(outDir, "safe-commands.sh");
  const publicCopyPath = path.join(outDir, "public-copy-drafts.txt");
  fs.writeFileSync(jsonPath, JSON.stringify(packet, null, 2) + "\n");
  fs.writeFileSync(mdPath, renderMarkdown(packet));
  fs.writeFileSync(htmlPath, renderHtml(packet));
  fs.writeFileSync(csvPath, renderCsv(packet));
  fs.writeFileSync(scriptPath, renderSafeCommands(packet), { mode: 0o755 });
  fs.writeFileSync(publicCopyPath, renderPublicCopy(packet));
  return { outDir, jsonPath, mdPath, htmlPath, csvPath, scriptPath, publicCopyPath };
}

function renderMarkdown(packet) {
  const lines = [];
  lines.push(`# Normies launch console: ${packet.goalLabel}`);
  lines.push("");
  lines.push(`Generated: ${packet.generatedAt}`);
  lines.push(`Selector: ${packet.selector}`);
  lines.push(`Receipt hash: ${packet.receiptHash}`);
  lines.push("");
  lines.push(`## What this gives you`);
  lines.push("");
  lines.push(`${packet.summary} This is an offline console for deciding the next safe launch verb before wallets, funding, Tool Pass bonds, live endpoints, public posts, or on-chain messages.`);
  lines.push("");
  lines.push(`## Boundaries`);
  for (const b of packet.boundaries) lines.push(`- ${b}`);
  lines.push("");
  lines.push(`## Sources`);
  lines.push(`- Census: ${packet.sources.census || "missing"}`);
  lines.push(`- TBA census: ${packet.sources.tbaCensus || "missing"}`);
  lines.push(`- Cards: ${packet.sources.cardsDir}`);
  lines.push("");
  lines.push(`## Totals`);
  lines.push(`- Agents: ${packet.totals.agents}`);
  lines.push(`- Safe commands: ${packet.totals.commandCount}`);
  lines.push(`- Missing cards: ${packet.totals.missingCards}`);
  lines.push(`- Incomplete goal artifact coverage: ${packet.totals.incompleteArtifactCoverage}`);
  lines.push(`- Dry-run-only account state: ${packet.totals.dryRunOnly}`);
  lines.push("");
  for (const agent of packet.agents) {
    lines.push(`## ${agent.name} - Normie #${agent.tokenId}`);
    lines.push("");
    lines.push(`- Agent ID: ${agent.agentId || "unknown"}`);
    lines.push(`- Type: ${agent.type}`);
    lines.push(`- Operator: ${shortAddress(agent.operator)}`);
    lines.push(`- Readiness: ${agent.readiness}/6, ${agent.readinessLabel}`);
    lines.push(`- TBA: ${agent.tba || "not in local TBA census"}`);
    if (agent.tagline) lines.push(`- Tagline: ${agent.tagline}`);
    if (agent.traits.length) lines.push(`- Traits: ${agent.traits.join(", ")}`);
    lines.push("");
    lines.push(`### Launch lanes`);
    lines.push("| Lane | Status | Owner verb | Gate |");
    lines.push("|---|---|---|---|");
    for (const lane of agent.lanes) lines.push(`| ${lane.lane} | ${lane.status} | ${lane.ownerVerb} | ${lane.gate} |`);
    lines.push("");
    lines.push(`### Risks`);
    for (const r of agent.risks) lines.push(`- ${r}`);
    if (!agent.risks.length) lines.push("- No local blocker found, but public/on-chain steps still require their own gates.");
    lines.push("");
    lines.push(`### Safe command queue`);
    for (const cmd of agent.commandQueue) lines.push(`${cmd.order}. \`${cmd.command}\` - ${cmd.reason}`);
    lines.push("");
    lines.push(`### Public-copy draft for review`);
    lines.push("");
    lines.push(agent.publicCopyDraft);
    lines.push("");
  }
  return lines.join("\n") + "\n";
}

function renderHtml(packet) {
  const cards = packet.agents.map(agent => `
    <section class="card">
      <h2>${esc(agent.name)} <span>Normie #${esc(agent.tokenId)}</span></h2>
      <p>${esc(agent.tagline || "No cached tagline. Profile before voice-specific copy.")}</p>
      <div class="meta">
        <b>Agent</b> ${esc(agent.agentId || "unknown")}<br>
        <b>Operator</b> ${esc(shortAddress(agent.operator))}<br>
        <b>Readiness</b> ${agent.readiness}/6, ${esc(agent.readinessLabel)}<br>
        <b>TBA</b> ${esc(agent.tba || "not in local census")}
      </div>
      <h3>Launch lanes</h3>
      <ul>${agent.lanes.map(l => `<li><b>${esc(l.lane)}</b>: ${esc(l.status)}. Gate: ${esc(l.gate)}</li>`).join("")}</ul>
      <h3>Risks</h3>
      <ul>${(agent.risks.length ? agent.risks : ["No local blocker found, but public/on-chain steps still require their own gates."]).map(r => `<li>${esc(r)}</li>`).join("")}</ul>
      <h3>Safe commands</h3>
      <ol>${agent.commandQueue.map(c => `<li><code>${esc(c.command)}</code><br><small>${esc(c.reason)}</small></li>`).join("")}</ol>
      <h3>Public-copy draft</h3>
      <blockquote>${esc(agent.publicCopyDraft)}</blockquote>
    </section>`).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Normies launch console</title>
<style>
:root { color-scheme: dark; --bg:#111; --panel:#181818; --text:#e7e0d4; --muted:#a89f91; --line:#35302a; --accent:#d0b58a; }
* { box-sizing:border-box; }
body { margin:0; font:15px/1.55 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; background:var(--bg); color:var(--text); }
main { max-width:1120px; margin:0 auto; padding:36px 18px 64px; }
h1 { font-size:28px; margin:0 0 8px; }
h2 { font-size:20px; margin:0 0 10px; } h2 span { color:var(--muted); font-weight:400; }
h3 { margin:22px 0 8px; color:var(--accent); }
.kicker, small, .meta { color:var(--muted); }
.grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(260px,1fr)); gap:14px; margin:20px 0; }
.stat, .card { border:1px solid var(--line); background:var(--panel); padding:16px; border-radius:12px; }
.card { margin-top:18px; }
code { color:#f3d8a7; word-break:break-word; }
blockquote { border-left:3px solid var(--accent); margin:12px 0; padding:8px 12px; color:#f1eadf; background:#131313; }
a { color:var(--accent); }
</style>
</head>
<body><main>
<p class="kicker">Offline Normies launch console. No RPC, API calls, signing, broadcasts, funding, bonds, or posts.</p>
<h1>${esc(packet.goalLabel)}</h1>
<p>${esc(packet.summary)}</p>
<div class="grid">
  <div class="stat"><b>Selector</b><br>${esc(packet.selector)}</div>
  <div class="stat"><b>Agents</b><br>${packet.totals.agents}</div>
  <div class="stat"><b>Safe commands</b><br>${packet.totals.commandCount}</div>
  <div class="stat"><b>Receipt</b><br>${esc(packet.receiptHash.slice(0, 16))}</div>
</div>
<section class="card"><h2>Hard boundaries</h2><ul>${packet.boundaries.map(b => `<li>${esc(b)}</li>`).join("")}</ul></section>
${cards}
</main></body></html>\n`;
}

function renderCsv(packet) {
  const lines = ["tokenId,name,goal,order,command,reason,riskCount,readiness"];
  for (const agent of packet.agents) {
    for (const cmd of agent.commandQueue) {
      lines.push([agent.tokenId, agent.name, packet.goal, cmd.order, cmd.command, cmd.reason, agent.risks.length, agent.readiness].map(csv).join(","));
    }
  }
  return lines.join("\n") + "\n";
}

function renderSafeCommands(packet) {
  const lines = ["#!/usr/bin/env bash", "set -euo pipefail", "", "# Safe local review commands generated by launch-console.mjs.", "# No signing, no broadcasts, no live posting, no funding, no Tool Pass bonding.", ""];
  for (const agent of packet.agents) {
    lines.push(`echo "== Normie #${agent.tokenId} ${agent.name.replaceAll('"', "")} =="`);
    for (const cmd of agent.commandQueue) lines.push(cmd.command);
    lines.push("");
  }
  return lines.join("\n") + "\n";
}

function renderPublicCopy(packet) {
  const lines = ["# Public-copy drafts for external content gate review", "", "Do not post from this file directly. Run the configured content gate and verify every claim first.", ""];
  for (const agent of packet.agents) {
    lines.push(`## Normie #${agent.tokenId} - ${agent.name}`);
    lines.push(agent.publicCopyDraft);
    lines.push("");
  }
  return lines.join("\n");
}

function main() {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); }
  catch (err) { console.error(`ERROR: ${err.message}`); usage(); process.exit(1); }
  if (opts.help) { usage(); return; }
  const latest = latestJsonFiles(CENSUS_DIR, 1)[0];
  if (!latest) throw new Error(`No census snapshots found in ${CENSUS_DIR}`);
  const rows = selectRows(censusRows(latest.data), opts);
  const tbaLatest = latestJsonFiles(TBA_CENSUS_DIR, 1)[0];
  const packet = buildPacket(opts, rows, latest.file, tbaLatest?.file || null);
  const outputs = writeOutputs(packet, opts);
  const rel = Object.fromEntries(Object.entries(outputs).map(([k, v]) => [k, path.relative(ROOT, v)]));
  if (opts.json) {
    console.log(JSON.stringify({ ok: true, goal: packet.goal, selector: packet.selector, totals: packet.totals, receiptHash: packet.receiptHash, outputs: rel }, null, 2));
  } else {
    console.log(`Launch console written: ${rel.outDir}`);
    console.log(`Goal: ${packet.goalLabel}`);
    console.log(`Agents: ${packet.totals.agents}`);
    console.log(`Safe commands: ${packet.totals.commandCount}`);
    console.log(`Missing cards: ${packet.totals.missingCards}`);
    console.log(`Incomplete goal artifact coverage: ${packet.totals.incompleteArtifactCoverage}`);
    console.log(`Receipt hash: ${packet.receiptHash}`);
  }
}

try { main(); }
catch (err) { console.error(`ERROR: ${err.message}`); process.exit(1); }
