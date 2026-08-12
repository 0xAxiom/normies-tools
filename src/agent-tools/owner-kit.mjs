#!/usr/bin/env node
/**
 * owner-kit.mjs - Build a local first-use kit for a Normie owner or operator.
 *
 * This is an offline owner-facing bundle generator. It turns local census,
 * agent-card, and TBA census snapshots into a concrete action kit:
 *   - fleet overview
 *   - per-Normie activation status
 *   - watchlist seed
 *   - agent prompt cards when cached
 *   - next command plan
 *
 * Usage:
 *   node src/agent-tools/owner-kit.mjs --operator 0x523Eff3dB03938eaa31a5a6FBd41E3B9d23edde5
 *   node src/agent-tools/owner-kit.mjs --token 7593
 *   node src/agent-tools/owner-kit.mjs --recent 5 --out data/owner-kits/recent
 *   node src/agent-tools/owner-kit.mjs --operator 0x... --json
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { computeTBA } from "./tba-resolver.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const CENSUS_DIR = path.join(ROOT, "data", "census");
const CARDS_DIR = path.join(ROOT, "data", "agent-cards");
const TBA_CENSUS_DIR = path.join(ROOT, "data", "tba-census");
const DEFAULT_OUT = path.join(ROOT, "data", "owner-kits");
const NORMIES_CONTRACT = "0x9Eb6E2025B64f340691e424b7fe7022fFDE12438";
const TOOL_PASS_CONTRACT = "0xfc9ce3990f85fA1A3a0eE51a710642396a6Cad82";

function usage() {
  console.log(`Usage:
  node src/agent-tools/owner-kit.mjs --operator <0xWallet> [--out <dir>] [--json]
  node src/agent-tools/owner-kit.mjs --token <tokenId> [--out <dir>] [--json]
  node src/agent-tools/owner-kit.mjs --recent <N> [--out <dir>] [--json]

Builds a local owner kit from existing snapshots. No RPC, no API calls, no signing.`);
}

function parseArgs(argv) {
  const opts = { operator: null, token: null, recent: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--operator") opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === "--token") opts.token = String(parseInt(requireValue(argv, ++i, a), 10));
    else if (a === "--recent") opts.recent = parseInt(requireValue(argv, ++i, a), 10);
    else if (a === "--out") opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.operator, opts.token, Number.isFinite(opts.recent) ? opts.recent : null].filter(v => v !== null);
  if (!opts.help && selectors.length !== 1) {
    throw new Error("Choose exactly one selector: --operator, --token, or --recent");
  }
  if (opts.operator && !/^0x[a-f0-9]{40}$/.test(opts.operator)) {
    throw new Error("--operator must be a full EVM address");
  }
  if (opts.token && (!/^\d+$/.test(opts.token) || Number(opts.token) < 0 || Number(opts.token) > 9999)) {
    throw new Error("--token must be a Normies token id between 0 and 9999");
  }
  if (opts.recent !== null && (!Number.isInteger(opts.recent) || opts.recent < 1 || opts.recent > 100)) {
    throw new Error("--recent must be an integer from 1 to 100");
  }
  return opts;
}

function requireValue(argv, idx, flag) {
  const v = argv[idx];
  if (!v || v.startsWith("--")) throw new Error(`${flag} requires a value`);
  return v;
}

function loadLatestJson(dir, label) {
  if (!fs.existsSync(dir)) throw new Error(`Missing ${label} directory: ${dir}`);
  const files = fs.readdirSync(dir).filter(f => f.endsWith(".json")).sort();
  if (!files.length) throw new Error(`No ${label} snapshots found in ${dir}`);
  const file = files[files.length - 1];
  const data = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
  return { file, data };
}

function loadCard(tokenId) {
  const p = path.join(CARDS_DIR, `${tokenId}.json`);
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; }
}

function loadTbaMap() {
  if (!fs.existsSync(TBA_CENSUS_DIR)) return { file: null, byToken: new Map() };
  const files = fs.readdirSync(TBA_CENSUS_DIR).filter(f => f.endsWith(".json")).sort();
  if (!files.length) return { file: null, byToken: new Map() };
  const file = files[files.length - 1];
  const data = JSON.parse(fs.readFileSync(path.join(TBA_CENSUS_DIR, file), "utf8"));
  return {
    file,
    byToken: new Map((data.agents || []).map(a => [String(a.tokenId), a])),
  };
}

function formatDate(ts) {
  if (!ts) return "unknown";
  return new Date(Number(ts) * 1000).toISOString().slice(0, 10);
}

function short(addr) {
  if (!addr || addr.length < 12) return addr || "unknown";
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

function slugForSelection(opts, agents) {
  if (opts.operator) return `operator-${opts.operator.slice(0, 8)}-${opts.operator.slice(-4)}`;
  if (opts.token) return `normie-${opts.token}`;
  return `recent-${agents.length}`;
}

function selectAgents(allAgents, opts) {
  const sorted = [...allAgents].sort((a, b) => Number(b.agentId || 0) - Number(a.agentId || 0));
  if (opts.operator) return sorted.filter(a => (a.registeredBy || "").toLowerCase() === opts.operator);
  if (opts.token) return sorted.filter(a => String(a.tokenId) === opts.token);
  return sorted.slice(0, opts.recent);
}

function enrichAgents(agents, tbaMap) {
  return agents.map(agent => {
    const tokenId = String(agent.tokenId);
    const card = loadCard(tokenId);
    const tbaSnapshot = tbaMap.byToken.get(tokenId) || null;
    const tba = tbaSnapshot?.tba || computeTBA(
      "0x55266d75D1a14E4572138116aF39863Ed6596E7F",
      1,
      NORMIES_CONTRACT,
      BigInt(tokenId),
      0n
    );
    const deployedL1 = Boolean(tbaSnapshot?.deployedL1);
    const deployedBase = Boolean(tbaSnapshot?.deployedBase);
    const funded = Number(tbaSnapshot?.l1Eth || 0) > 0 || Number(tbaSnapshot?.baseEth || 0) > 0;
    const toolPassCount = Number(tbaSnapshot?.toolPassCount || 0);
    const score = [true, deployedL1, deployedBase, funded, toolPassCount > 0, Boolean(card)].filter(Boolean).length;
    return {
      tokenId,
      agentId: String(agent.agentId || ""),
      name: agent.name || card?.name || `Normie #${tokenId}`,
      type: agent.type || card?.type || "unknown",
      operator: (agent.registeredBy || agent.operator || "").toLowerCase(),
      registeredAt: agent.registeredAt || null,
      registeredDate: formatDate(agent.registeredAt),
      txHash: agent.txHash || null,
      tba,
      cardCached: Boolean(card),
      tagline: card?.tagline || null,
      traits: card?.personalityTraits || [],
      readiness: {
        score,
        max: 6,
        deployedL1,
        deployedBase,
        funded,
        toolPassCount,
        hasPersonaCard: Boolean(card),
      },
      commands: buildCommands(tokenId, tba),
    };
  });
}

function buildCommands(tokenId, tba) {
  return [
    `node src/agent-tools/normie-dossier.mjs ${tokenId}`,
    `node src/agent-tools/readiness-check.mjs ${tokenId}`,
    `node src/agent-tools/activation-planner.mjs ${tokenId}`,
    `node src/agent-tools/toolpass-bond.mjs ${tokenId}`,
    `node src/agent-tools/watchlist.mjs add ${tokenId}`,
    `node src/agent-tools/tba-inventory.mjs ${tokenId}`,
    `TBA address: ${tba}`,
  ];
}

function summarize(enriched, censusFile, tbaFile) {
  const operators = new Set(enriched.map(a => a.operator).filter(Boolean));
  const withCards = enriched.filter(a => a.cardCached).length;
  const deployedAny = enriched.filter(a => a.readiness.deployedL1 || a.readiness.deployedBase).length;
  const funded = enriched.filter(a => a.readiness.funded).length;
  const toolPass = enriched.filter(a => a.readiness.toolPassCount > 0).length;
  return {
    generatedAt: new Date().toISOString(),
    censusFile,
    tbaCensusFile: tbaFile,
    count: enriched.length,
    operators: operators.size,
    withCards,
    deployedAny,
    funded,
    toolPass,
  };
}

function renderOverview(summary, agents) {
  const lines = [];
  lines.push("# Normies Owner Kit");
  lines.push("");
  lines.push(`Generated: ${summary.generatedAt}`);
  lines.push(`Census: ${summary.censusFile}`);
  lines.push(`TBA census: ${summary.tbaCensusFile || "not available"}`);
  lines.push("");
  lines.push("## Fleet summary");
  lines.push("");
  lines.push(`- Normies included: ${summary.count}`);
  lines.push(`- Operators represented: ${summary.operators}`);
  lines.push(`- Cached persona cards: ${summary.withCards}`);
  lines.push(`- Any TBA deployed: ${summary.deployedAny}`);
  lines.push(`- Funded TBAs: ${summary.funded}`);
  lines.push(`- Tool Pass bonded: ${summary.toolPass}`);
  lines.push("");
  lines.push("## Included Normies");
  lines.push("");
  lines.push("| Token | Agent | Name | Type | Operator | TBA | Ready | Next verb |");
  lines.push("|---|---:|---|---|---|---|---:|---|");
  for (const a of agents) {
    lines.push(`| #${a.tokenId} | ${a.agentId || "?"} | ${escapeMd(a.name)} | ${escapeMd(a.type)} | ${short(a.operator)} | ${short(a.tba)} | ${a.readiness.score}/${a.readiness.max} | ${nextVerb(a)} |`);
  }
  lines.push("");
  lines.push("## Safe rule");
  lines.push("");
  lines.push("This kit is read-only. It prepares commands and checklists. It does not sign, transfer, awaken, bond, post, or submit transactions.");
  lines.push("");
  return lines.join("\n");
}

function renderChecklist(agents) {
  const lines = ["# Activation checklist", ""];
  for (const a of agents) {
    lines.push(`## Normie #${a.tokenId} ${a.name}`);
    lines.push("");
    lines.push(`- [x] ERC-8004 agent discovered: agentId ${a.agentId || "unknown"}`);
    lines.push(`- [${a.readiness.hasPersonaCard ? "x" : " "}] Persona card cached locally`);
    lines.push(`- [${a.readiness.deployedL1 ? "x" : " "}] L1 TBA deployed`);
    lines.push(`- [${a.readiness.deployedBase ? "x" : " "}] Base TBA deployed`);
    lines.push(`- [${a.readiness.funded ? "x" : " "}] TBA funded on at least one chain`);
    lines.push(`- [${a.readiness.toolPassCount > 0 ? "x" : " "}] Tool Pass bonded to Base TBA`);
    lines.push("");
    lines.push("### Next commands");
    lines.push("");
    for (const cmd of a.commands) lines.push(`- ${cmd}`);
    lines.push("");
  }
  return lines.join("\n");
}

function renderAgentCards(agents) {
  const lines = ["# Agent cards", ""];
  for (const a of agents) {
    lines.push(`## #${a.tokenId} ${a.name}`);
    lines.push("");
    lines.push(`- Type: ${a.type}`);
    lines.push(`- Agent ID: ${a.agentId || "unknown"}`);
    lines.push(`- Registered: ${a.registeredDate}`);
    lines.push(`- Operator: ${a.operator || "unknown"}`);
    lines.push(`- TBA: ${a.tba}`);
    if (a.tagline) lines.push(`- Tagline: ${a.tagline}`);
    if (a.traits.length) lines.push(`- Traits: ${a.traits.join(", ")}`);
    lines.push("");
  }
  return lines.join("\n");
}

function renderWatchlist(agents) {
  return JSON.stringify({
    generatedAt: new Date().toISOString(),
    tokenIds: agents.map(a => a.tokenId),
    commands: agents.map(a => `node src/agent-tools/watchlist.mjs add ${a.tokenId}`),
  }, null, 2) + "\n";
}

function nextVerb(agent) {
  if (!agent.readiness.hasPersonaCard) return "profile agent";
  if (!agent.readiness.deployedL1) return "deploy L1 TBA dry-run";
  if (!agent.readiness.deployedBase) return "deploy Base TBA dry-run";
  if (!agent.readiness.funded) return "plan funding";
  if (agent.readiness.toolPassCount === 0) return "plan Tool Pass bond";
  return "run dossier";
}

function escapeMd(value) {
  return String(value || "").replaceAll("|", "\\|").replaceAll("\n", " ");
}

function writeKit(outDir, slug, summary, agents) {
  const dir = path.join(outDir, slug);
  fs.mkdirSync(dir, { recursive: true });
  const files = {
    "README.md": renderOverview(summary, agents),
    "activation-checklist.md": renderChecklist(agents),
    "agent-cards.md": renderAgentCards(agents),
    "watchlist-seed.json": renderWatchlist(agents),
    "owner-kit.json": JSON.stringify({ summary, agents }, null, 2) + "\n",
  };
  for (const [name, body] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), body);
  }
  return { dir, files: Object.keys(files).map(name => path.join(dir, name)) };
}

function printHuman(summary, agents, kit) {
  console.log(`Normies owner kit built: ${kit.dir}`);
  console.log(`Included ${summary.count} Normies from ${summary.censusFile}`);
  console.log(`Persona cards: ${summary.withCards}, deployed TBAs: ${summary.deployedAny}, funded: ${summary.funded}, tool passes: ${summary.toolPass}`);
  console.log("");
  for (const a of agents.slice(0, 10)) {
    console.log(`#${a.tokenId} ${a.name} (${a.type}) ready ${a.readiness.score}/${a.readiness.max} next: ${nextVerb(a)} tba=${a.tba}`);
  }
  if (agents.length > 10) console.log(`...${agents.length - 10} more`);
  console.log("");
  console.log("Files:");
  for (const f of kit.files) console.log(`- ${path.relative(ROOT, f)}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }

  const census = loadLatestJson(CENSUS_DIR, "census");
  const allAgents = census.data.agents || [];
  const selected = selectAgents(allAgents, opts);
  if (!selected.length) throw new Error("No Normies matched the selected owner/token/recent query");

  const tbaMap = loadTbaMap();
  const agents = enrichAgents(selected, tbaMap);
  const summary = summarize(agents, census.file, tbaMap.file);
  const slug = slugForSelection(opts, agents);
  const kit = writeKit(opts.out, slug, summary, agents);

  if (opts.json) {
    console.log(JSON.stringify({ kitDir: kit.dir, files: kit.files, summary, agents }, null, 2));
  } else {
    printHuman(summary, agents, kit);
  }
}

main().catch(err => {
  console.error(`owner-kit failed: ${err.message}`);
  process.exit(1);
});
