#!/usr/bin/env node
/**
 * mission-pack.mjs - Generate an offline Normie agent mission pack.
 *
 * A no-network, no-signing launch packet for owners and agent builders. It turns
 * local census snapshots, cached persona cards, TBA census state, and optional
 * watchlist history into a portable bundle: mission brief, agent context, safe
 * first prompts, operator runbook, JSON manifest, and a small HTML console.
 *
 * Usage:
 *   node src/agent-tools/mission-pack.mjs --token 7593
 *   node src/agent-tools/mission-pack.mjs --operator 0x... --limit 5
 *   node src/agent-tools/mission-pack.mjs --recent 3 --json
 *   node src/agent-tools/mission-pack.mjs --watchlist --out data/mission-packs/run
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { computeTBA } from "./tba-resolver.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const CENSUS_DIR = path.join(ROOT, "data", "census");
const CARDS_DIR = path.join(ROOT, "data", "agent-cards");
const TBA_CENSUS_DIR = path.join(ROOT, "data", "tba-census");
const WATCHLIST_FILE = path.join(ROOT, "data", "watchlist", "watchlist.json");
const WATCHLIST_SNAPSHOT_DIR = path.join(ROOT, "data", "watchlist", "snapshots");
const DEFAULT_OUT = path.join(ROOT, "data", "mission-packs");
const NORMIES_CONTRACT = "0x9Eb6E2025B64f340691e424b7fe7022fFDE12438";
const ACCOUNT_V3_IMPL = "0x55266d75D1a14E4572138116aF39863Ed6596E7F";

function usage() {
  console.log(`Usage:
  node src/agent-tools/mission-pack.mjs --token <tokenId> [--out <dir>] [--json]
  node src/agent-tools/mission-pack.mjs --operator <0xWallet> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/mission-pack.mjs --recent <N> [--out <dir>] [--json]
  node src/agent-tools/mission-pack.mjs --watchlist [--out <dir>] [--json]

Generates an offline mission pack with mission brief, agent context, prompts,
runbook, JSON manifest, and HTML console. No RPC. No API calls. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, operator: null, recent: null, watchlist: false, limit: 10, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--token") opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === "--operator") opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === "--recent") opts.recent = parsePositiveInt(requireValue(argv, ++i, a), "--recent", 100);
    else if (a === "--watchlist") opts.watchlist = true;
    else if (a === "--limit") opts.limit = parsePositiveInt(requireValue(argv, ++i, a), "--limit", 100);
    else if (a === "--out") opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, Boolean(opts.operator), opts.recent !== null, opts.watchlist].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error("Choose exactly one selector: --token, --operator, --recent, or --watchlist");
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
  if (!Number.isInteger(n) || n < 0 || n > 9999) throw new Error("tokenId must be a number from 0 to 9999");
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

function loadLatestJson(dir, label, required = true) {
  if (!fs.existsSync(dir)) {
    if (required) throw new Error(`Missing ${label} directory: ${dir}`);
    return { file: null, data: null };
  }
  const files = fs.readdirSync(dir).filter(f => f.endsWith(".json")).sort();
  if (!files.length) {
    if (required) throw new Error(`No ${label} snapshots found in ${dir}`);
    return { file: null, data: null };
  }
  const file = files.at(-1);
  return { file, data: readJson(path.join(dir, file), {}) };
}

function loadCards() {
  const cards = new Map();
  if (!fs.existsSync(CARDS_DIR)) return cards;
  for (const file of fs.readdirSync(CARDS_DIR).filter(f => f.endsWith(".json"))) {
    const card = readJson(path.join(CARDS_DIR, file), null);
    if (card) cards.set(file.replace(/\.json$/, ""), card);
  }
  return cards;
}

function loadTbaMap() {
  const { file, data } = loadLatestJson(TBA_CENSUS_DIR, "TBA census", false);
  const rows = data?.agents || data?.tokens || [];
  return { file, byToken: new Map(rows.map(a => [String(a.tokenId), a])) };
}

function loadWatchlistTokens() {
  const raw = readJson(WATCHLIST_FILE, []);
  if (Array.isArray(raw)) return raw.map(String);
  if (Array.isArray(raw.tokens)) return raw.tokens.map(String);
  if (Array.isArray(raw.tokenIds)) return raw.tokenIds.map(String);
  return [];
}

function loadWatchHistory() {
  if (!fs.existsSync(WATCHLIST_SNAPSHOT_DIR)) return new Map();
  const files = fs.readdirSync(WATCHLIST_SNAPSHOT_DIR).filter(f => f.endsWith(".json")).sort().slice(-30);
  const byToken = new Map();
  for (const file of files) {
    const snap = readJson(path.join(WATCHLIST_SNAPSHOT_DIR, file), null);
    const rows = Array.isArray(snap) ? snap : snap?.agents || snap?.tokens || snap?.normies || snap?.results || [];
    for (const row of rows) {
      const tokenId = String(row.tokenId ?? row.token ?? row.id ?? "");
      if (!tokenId) continue;
      if (!byToken.has(tokenId)) byToken.set(tokenId, []);
      byToken.get(tokenId).push({
        file,
        owner: row.owner || row.operator || null,
        awakened: row.awakened ?? null,
        tbaDeployedL1: row.tbaDeployedL1 ?? row.deployedL1 ?? null,
        tbaDeployedBase: row.tbaDeployedBase ?? row.deployedBase ?? null,
        toolPassCount: Number(row.toolPassCount || 0),
      });
    }
  }
  return byToken;
}

function selectAgents(allAgents, opts) {
  const sorted = [...allAgents].sort((a, b) => Number(b.agentId || 0) - Number(a.agentId || 0));
  if (opts.token !== null) return sorted.filter(a => String(a.tokenId) === opts.token);
  if (opts.operator) return sorted.filter(a => (a.registeredBy || "").toLowerCase() === opts.operator).slice(0, opts.limit);
  if (opts.watchlist) {
    const wanted = new Set(loadWatchlistTokens());
    return sorted.filter(a => wanted.has(String(a.tokenId)));
  }
  return sorted.slice(0, opts.recent);
}

function tbaFor(tokenId) {
  return computeTBA(ACCOUNT_V3_IMPL, 1, NORMIES_CONTRACT, BigInt(tokenId), 0n);
}

function buildPack(agents, cards, tbaMap, watchHistory, sources, selectorLabel) {
  const normies = agents.map(agent => normalizeNormie(agent, cards, tbaMap, watchHistory));
  const generatedAt = new Date().toISOString();
  const summary = {
    selector: selectorLabel,
    normies: normies.length,
    readyForDelegation: normies.filter(n => n.delegationLevel === "handoff-ready").length,
    needsOwnerAction: normies.filter(n => n.delegationLevel === "owner-action-needed").length,
    needsIdentityCache: normies.filter(n => n.delegationLevel === "identity-cache-needed").length,
    generatedAt,
    mode: "offline-no-rpc-no-signing",
  };
  const pack = { summary, sources, normies, prompts: sharedPromptLibrary(), safety: safetyContract() };
  pack.receipt = sha256(JSON.stringify(pack, null, 2));
  return pack;
}

function normalizeNormie(agent, cards, tbaMap, watchHistory) {
  const tokenId = String(agent.tokenId);
  const card = cards.get(tokenId) || null;
  const tbaSnapshot = tbaMap.byToken.get(tokenId) || null;
  const watchRows = watchHistory.get(tokenId) || [];
  const checks = {
    awakened: Boolean(agent.agentId || card?.agentId),
    personaCached: Boolean(card),
    tbaL1Deployed: Boolean(tbaSnapshot?.deployedL1 ?? tbaSnapshot?.tbaDeployedL1),
    tbaBaseDeployed: Boolean(tbaSnapshot?.deployedBase ?? tbaSnapshot?.tbaDeployedBase),
    funded: Number(tbaSnapshot?.l1Eth || 0) > 0 || Number(tbaSnapshot?.baseEth || 0) > 0,
    toolPassBonded: Number(tbaSnapshot?.toolPassCount || 0) > 0,
    watched: watchRows.length > 0,
  };
  const mission = missionFor(card, agent, checks);
  return {
    tokenId,
    agentId: String(agent.agentId || card?.agentId || ""),
    name: agent.name || card?.name || `Normie #${tokenId}`,
    type: agent.type || card?.type || "unknown",
    operator: (agent.registeredBy || card?.registeredBy || "").toLowerCase(),
    registeredAt: agent.registeredAt || card?.registeredAt || null,
    tba: tbaSnapshot?.tba || tbaFor(tokenId),
    delegationLevel: delegationLevel(checks),
    checks,
    mission,
    publicBio: publicBio(card, agent),
    voiceCard: voiceCard(card),
    firstThirtyMinutes: firstThirtyMinutes(tokenId, checks),
    agentPrompts: agentPrompts(tokenId, card, mission),
    ownerApprovals: ownerApprovals(tokenId, checks),
    blockedActions: blockedActions(),
    handoffFiles: expectedFiles(tokenId),
    watchHistory: watchRows.slice(-5),
  };
}

function delegationLevel(checks) {
  if (!checks.personaCached) return "identity-cache-needed";
  if (!checks.tbaL1Deployed || !checks.tbaBaseDeployed || !checks.funded || !checks.toolPassBonded) return "owner-action-needed";
  return "handoff-ready";
}

function missionFor(card, agent, checks) {
  const name = card?.name || agent.name || `Normie #${agent.tokenId}`;
  const type = card?.type || agent.type || "Normie";
  const traits = Array.isArray(card?.personalityTraits) ? card.personalityTraits.slice(0, 4) : [];
  const gaps = [];
  if (!checks.personaCached) gaps.push("cache official persona card");
  if (!checks.tbaL1Deployed) gaps.push("deploy L1 TBA");
  if (!checks.tbaBaseDeployed) gaps.push("deploy Base TBA");
  if (!checks.funded) gaps.push("fund activation gas");
  if (!checks.toolPassBonded) gaps.push("bond Tool Pass");
  if (!checks.watched) gaps.push("add to watchlist");
  return {
    oneLine: `${name} should become a safe, inspectable ${type} agent before any live posting or wallet operation.`,
    stance: traits.length ? traits.join("; ") : "persona card not cached yet, keep the voice neutral until profiled",
    nextSafeOutcome: gaps.length ? `Resolve: ${gaps[0]}.` : "Prepare bounded delegation with current receipts.",
    readinessGaps: gaps,
  };
}

function publicBio(card, agent) {
  const name = card?.name || agent.name || `Normie #${agent.tokenId}`;
  const type = card?.type || agent.type || "Normie";
  const backstory = sentence(card?.backstory || "");
  const tagline = card?.tagline || card?.greeting || "";
  return [
    `${name} is a ${type} Normie agent identity tied to token #${agent.tokenId}.`,
    backstory || tagline || "Use the official agent card before publishing a richer public bio.",
  ].filter(Boolean).join(" ");
}

function voiceCard(card) {
  if (!card) {
    return {
      status: "uncached",
      guidance: ["Do not improvise a personality.", "Run profile.py first.", "Use neutral owner-facing language until the official card is cached."],
    };
  }
  return {
    status: "cached",
    greeting: card.greeting || "",
    communicationStyle: card.communicationStyle || "",
    traits: Array.isArray(card.personalityTraits) ? card.personalityTraits.slice(0, 8) : [],
    quirks: Array.isArray(card.quirks) ? card.quirks.slice(0, 6) : [],
    avoid: ["Do not promise autonomy before account readiness is verified.", "Do not give financial advice.", "Do not issue wallet or transfer instructions as if approved."],
  };
}

function firstThirtyMinutes(tokenId, checks) {
  const steps = [];
  steps.push(step("inspect", `node src/agent-tools/normie-dossier.mjs ${tokenId}`, "Read the full local dossier before delegating work."));
  if (!checks.personaCached) steps.push(step("profile", `python3 src/agent-tools/profile.py ${tokenId}`, "Cache the official persona card. This is a read-only API call."));
  steps.push(step("decide", `node src/agent-tools/decision-board.mjs --token ${tokenId}`, "Rank the next safe owner verb from local data."));
  steps.push(step("rehearse", `node src/agent-tools/activation-rehearsal.mjs --token ${tokenId}`, "Create the dry-run activation packet before wallets are touched."));
  if (!checks.watched) steps.push(step("watch", `node src/agent-tools/watchlist.mjs add ${tokenId}`, "Start future change detection."));
  steps.push(step("brief", `node src/agent-tools/agent-brief.mjs ${tokenId}`, "Generate a handoff packet for another agent."));
  return steps;
}

function step(id, command, reason) {
  return { id, command, reason, mode: "local-or-read-only", liveAllowed: false };
}

function agentPrompts(tokenId, card, mission) {
  const name = card?.name || `Normie #${tokenId}`;
  return [
    {
      name: "operator-scout",
      prompt: `You are helping ${name}. First inspect local files for token ${tokenId}, then propose exactly one safe next action. Do not sign, send, trade, bond, or post. Mission: ${mission.oneLine}`,
    },
    {
      name: "persona-drafter",
      prompt: `Draft owner-review-only copy for ${name}. Use only the cached card and this mission pack. If a fact is missing, write NEEDS_PROFILE instead of inventing it.`,
    },
    {
      name: "activation-safety-checker",
      prompt: `Audit the activation plan for token ${tokenId}. Return blocked live actions, required owner approvals, and dry-run commands only.`,
    },
  ];
}

function ownerApprovals(tokenId, checks) {
  const approvals = [];
  if (!checks.tbaL1Deployed) approvals.push(`Owner approval required before submitting L1 createAccount for token ${tokenId}.`);
  if (!checks.tbaBaseDeployed) approvals.push(`Owner approval required before submitting Base createAccount for token ${tokenId}.`);
  if (!checks.funded) approvals.push("Owner approval required before funding any TBA or paying gas.");
  if (!checks.toolPassBonded) approvals.push("Owner approval required before any irreversible Tool Pass bond or transfer.");
  approvals.push("Owner approval required before any public post, reply, agent claim, swap, token transfer, or on-chain message.");
  return approvals;
}

function blockedActions() {
  return [
    "No PRIVATE_KEY, NET_PRIVATE_KEY, wallet.env, or signer file access.",
    "No on-chain writes, swaps, claims, transfers, bonding, or live botchan posts.",
    "No public posting without the repo's gated publishing workflow and verified source.",
    "No financial advice, price targets, or buy/sell language.",
  ];
}

function sharedPromptLibrary() {
  return [
    "Start with receipts: cite the local JSON or Markdown file you read.",
    "Prefer dry-run commands that produce calldata or reports over live wallet actions.",
    "If a required fact is missing, run a read-only tool or mark the field unknown.",
    "Stop at owner approval boundaries instead of simulating consent.",
  ];
}

function safetyContract() {
  return {
    mode: "offline-first",
    noNetworkRequired: true,
    noSigning: true,
    noBroadcasts: true,
    ownerMustApprove: ["funding", "bonding", "posting", "agent registration", "on-chain messages", "token transfers"],
  };
}

function expectedFiles(tokenId) {
  return [
    `normie-${tokenId}/mission-brief.md`,
    `normie-${tokenId}/agent-context.md`,
    `normie-${tokenId}/safe-prompts.md`,
    `normie-${tokenId}/operator-runbook.md`,
    `normie-${tokenId}/mission-pack.json`,
    `normie-${tokenId}/index.html`,
  ];
}

function sentence(text) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const match = clean.match(/^.*?[.!?](\s|$)/);
  return (match ? match[0] : clean).trim();
}

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

function safeSlug(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "") || "normie";
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function writeOutputs(pack, outRoot) {
  fs.mkdirSync(outRoot, { recursive: true });
  const rootManifest = { summary: pack.summary, receipt: pack.receipt, normies: [] };
  for (const normie of pack.normies) {
    const dir = path.join(outRoot, `normie-${normie.tokenId}-${safeSlug(normie.name)}`);
    fs.mkdirSync(dir, { recursive: true });
    const files = {
      "mission-brief.md": renderMissionBrief(normie, pack),
      "agent-context.md": renderAgentContext(normie),
      "safe-prompts.md": renderPrompts(normie, pack),
      "operator-runbook.md": renderRunbook(normie),
      "mission-pack.json": JSON.stringify({ summary: pack.summary, sources: pack.sources, normie, prompts: pack.prompts, safety: pack.safety, receipt: pack.receipt }, null, 2) + "\n",
      "index.html": renderHtml(normie, pack),
    };
    for (const [file, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), content);
    rootManifest.normies.push({ tokenId: normie.tokenId, name: normie.name, directory: path.relative(outRoot, dir), delegationLevel: normie.delegationLevel });
  }
  fs.writeFileSync(path.join(outRoot, "mission-packs.json"), JSON.stringify(rootManifest, null, 2) + "\n");
  fs.writeFileSync(path.join(outRoot, "README.md"), renderIndex(pack, rootManifest));
  return { outRoot, manifest: path.join(outRoot, "mission-packs.json"), directories: rootManifest.normies.map(n => path.join(outRoot, n.directory)) };
}

function renderMissionBrief(n, pack) {
  return `# Mission pack: ${n.name} (#${n.tokenId})

Generated: ${pack.summary.generatedAt}  
Mode: ${pack.summary.mode}  
Receipt: ${pack.receipt}

## Mission

${n.mission.oneLine}

**Voice stance:** ${n.mission.stance}

**Next safe outcome:** ${n.mission.nextSafeOutcome}

## Readiness gaps

${list(n.mission.readinessGaps.length ? n.mission.readinessGaps : ["No local readiness gaps in this pack. Keep owner approval gates in place."])}

## Public bio draft

${n.publicBio}

## First 30 minutes

${n.firstThirtyMinutes.map(s => `- **${s.id}:** \`${s.command}\`  
  ${s.reason}`).join("\n")}

## Safety boundary

${list(n.blockedActions)}
`;
}

function renderAgentContext(n) {
  return `# Agent context: ${n.name}

- Token: ${n.tokenId}
- Agent ID: ${n.agentId || "unknown"}
- Type: ${n.type}
- Operator: ${n.operator || "unknown"}
- TBA: ${n.tba}
- Delegation level: ${n.delegationLevel}

## Checks

${Object.entries(n.checks).map(([k, v]) => `- ${k}: ${v ? "yes" : "no"}`).join("\n")}

## Voice card

Status: ${n.voiceCard.status}

${n.voiceCard.greeting ? `Greeting: ${n.voiceCard.greeting}\n` : ""}
${n.voiceCard.communicationStyle ? `Communication style: ${n.voiceCard.communicationStyle}\n` : ""}

### Traits and guidance

${list(n.voiceCard.traits || n.voiceCard.guidance || [])}

### Quirks

${list(n.voiceCard.quirks || [])}

### Avoid

${list(n.voiceCard.avoid || [])}
`;
}

function renderPrompts(n, pack) {
  return `# Safe prompts for ${n.name}

These prompts are for local agent handoff. They do not authorize signing, funding,
bonding, posting, or on-chain messages.

${n.agentPrompts.map(p => `## ${p.name}\n\n${p.prompt}\n`).join("\n")}

## Shared rules

${list(pack.prompts)}
`;
}

function renderRunbook(n) {
  return `# Operator runbook: ${n.name}

## Required approvals

${list(n.ownerApprovals)}

## Dry-run command sequence

${n.firstThirtyMinutes.map(s => `${s.command}`).join("\n")}

## Verification checklist

- Confirm every command writes a local report or prints JSON before acting.
- Confirm no command asks for PRIVATE_KEY, NET_PRIVATE_KEY, wallet.env, or a signer.
- Confirm any public copy is run through the content gate before posting.
- Confirm owner approval before any irreversible Tool Pass bond or TBA funding.

## Expected files

${list(n.handoffFiles)}
`;
}

function renderHtml(n, pack) {
  const gaps = n.mission.readinessGaps.map(g => `<li>${escapeHtml(g)}</li>`).join("") || "<li>No local readiness gaps in this pack.</li>";
  const steps = n.firstThirtyMinutes.map(s => `<li><code>${escapeHtml(s.command)}</code><p>${escapeHtml(s.reason)}</p></li>`).join("");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(n.name)} mission pack</title>
  <style>
    :root { color-scheme: dark; --bg:#111; --panel:#1b1b1b; --text:#e7e0d6; --muted:#a99f92; --line:#38322d; --accent:#c7b38a; }
    body { margin:0; background:var(--bg); color:var(--text); font:16px/1.5 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif; }
    main { max-width:960px; margin:0 auto; padding:40px 20px; }
    section { background:var(--panel); border:1px solid var(--line); border-radius:14px; padding:22px; margin:16px 0; }
    h1, h2 { line-height:1.1; }
    .muted { color:var(--muted); }
    code { background:#0b0b0b; border:1px solid var(--line); border-radius:6px; padding:2px 5px; }
    .pill { display:inline-block; border:1px solid var(--accent); color:var(--accent); border-radius:999px; padding:4px 10px; margin-right:8px; }
  </style>
</head>
<body><main>
  <p class="muted">Offline Normies mission pack</p>
  <h1>${escapeHtml(n.name)} <span class="muted">#${escapeHtml(n.tokenId)}</span></h1>
  <p><span class="pill">${escapeHtml(n.delegationLevel)}</span><span class="pill">${escapeHtml(pack.summary.mode)}</span></p>
  <section><h2>Mission</h2><p>${escapeHtml(n.mission.oneLine)}</p><p>${escapeHtml(n.mission.nextSafeOutcome)}</p></section>
  <section><h2>Public bio draft</h2><p>${escapeHtml(n.publicBio)}</p></section>
  <section><h2>Readiness gaps</h2><ul>${gaps}</ul></section>
  <section><h2>First 30 minutes</h2><ol>${steps}</ol></section>
  <section><h2>Safety</h2><ul>${n.blockedActions.map(a => `<li>${escapeHtml(a)}</li>`).join("")}</ul></section>
  <p class="muted">Receipt ${escapeHtml(pack.receipt)}</p>
</main></body></html>
`;
}

function renderIndex(pack, rootManifest) {
  return `# Mission packs

Generated: ${pack.summary.generatedAt}  
Mode: ${pack.summary.mode}  
Receipt: ${pack.receipt}

${rootManifest.normies.map(n => `- [${n.name} #${n.tokenId}](${n.directory}/mission-brief.md) - ${n.delegationLevel}`).join("\n")}
`;
}

function list(items) {
  if (!items || !items.length) return "- none";
  return items.map(x => `- ${x}`).join("\n");
}

function selectorLabel(opts) {
  if (opts.token !== null) return `token-${opts.token}`;
  if (opts.operator) return `operator-${opts.operator.slice(0, 10)}`;
  if (opts.watchlist) return "watchlist";
  return `recent-${opts.recent}`;
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const census = loadLatestJson(CENSUS_DIR, "census");
    const allAgents = census.data?.agents || [];
    const selected = selectAgents(allAgents, opts);
    if (!selected.length) throw new Error("No Normies matched the selector in the latest census snapshot");
    const cards = loadCards();
    const tbaMap = loadTbaMap();
    const watchHistory = loadWatchHistory();
    const sources = { census: census.file, tbaCensus: tbaMap.file, agentCards: cards.size, watchlistSnapshots: fs.existsSync(WATCHLIST_SNAPSHOT_DIR) ? fs.readdirSync(WATCHLIST_SNAPSHOT_DIR).filter(f => f.endsWith(".json")).length : 0 };
    const pack = buildPack(selected, cards, tbaMap, watchHistory, sources, selectorLabel(opts));
    const outDir = path.join(opts.out, selectorLabel(opts));
    const written = writeOutputs(pack, outDir);
    const result = { status: "ok", selector: pack.summary.selector, normies: pack.summary.normies, outDir: written.outRoot, manifest: written.manifest, receipt: pack.receipt, mode: pack.summary.mode };
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(`Mission pack generated for ${pack.summary.normies} Normie(s)`);
      console.log(`Output: ${written.outRoot}`);
      console.log(`Manifest: ${written.manifest}`);
      console.log(`Receipt: ${pack.receipt}`);
    }
  } catch (err) {
    console.error(`mission-pack error: ${err.message}`);
    process.exit(1);
  }
}

main();
