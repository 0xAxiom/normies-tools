#!/usr/bin/env node
/**
 * agent-brief.mjs - Build a local Normie agent handoff brief.
 *
 * Turns local census snapshots plus cached agent cards into a runnable handoff
 * packet for an agent builder or operator. No RPC, no API calls, no signing.
 * The packet answers: who is this Normie, how should another agent talk to it,
 * what files/prompts can be handed to a local LLM, and what safe commands come
 * next before any on-chain action.
 *
 * Usage:
 *   node src/agent-tools/agent-brief.mjs 7593
 *   node src/agent-tools/agent-brief.mjs --token 866 --out data/agent-briefs/run --json
 *   node src/agent-tools/agent-brief.mjs --operator 0x... --limit 5
 *   node src/agent-tools/agent-brief.mjs --recent 3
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
const DEFAULT_OUT = path.join(ROOT, "data", "agent-briefs");
const NORMIES_CONTRACT = "0x9Eb6E2025B64f340691e424b7fe7022fFDE12438";
const ACCOUNT_V3_IMPL = "0x55266d75D1a14E4572138116aF39863Ed6596E7F";

function usage() {
  console.log(`Usage:
  node src/agent-tools/agent-brief.mjs <tokenId> [--out <dir>] [--json]
  node src/agent-tools/agent-brief.mjs --token <tokenId> [--out <dir>] [--json]
  node src/agent-tools/agent-brief.mjs --operator <0xWallet> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/agent-brief.mjs --recent <N> [--out <dir>] [--json]

Builds local handoff packets for agent builders. No RPC. No API calls. No signing.`);
}

function parseArgs(argv) {
  const opts = { token: null, operator: null, recent: null, limit: 10, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--token") opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === "--operator") opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === "--recent") opts.recent = parsePositiveInt(requireValue(argv, ++i, a), "--recent", 100);
    else if (a === "--limit") opts.limit = parsePositiveInt(requireValue(argv, ++i, a), "--limit", 100);
    else if (a === "--out") opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else if (!a.startsWith("--") && opts.token === null) opts.token = parseToken(a);
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, Boolean(opts.operator), opts.recent !== null].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error("Choose exactly one selector: <tokenId>, --token, --operator, or --recent");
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
    const tokenId = file.replace(/\.json$/, "");
    const card = readJson(path.join(CARDS_DIR, file), null);
    if (card) cards.set(tokenId, card);
  }
  return cards;
}

function loadTbaMap() {
  const { file, data } = loadLatestJson(TBA_CENSUS_DIR, "TBA census", false);
  return { file, byToken: new Map((data?.agents || []).map(a => [String(a.tokenId), a])) };
}

function selectAgents(allAgents, opts) {
  const sorted = [...allAgents].sort((a, b) => Number(b.agentId || 0) - Number(a.agentId || 0));
  if (opts.token !== null) return sorted.filter(a => String(a.tokenId) === opts.token);
  if (opts.operator) return sorted.filter(a => (a.registeredBy || "").toLowerCase() === opts.operator).slice(0, opts.limit);
  return sorted.slice(0, opts.recent);
}

function tbaFor(tokenId) {
  return computeTBA(ACCOUNT_V3_IMPL, 1, NORMIES_CONTRACT, BigInt(tokenId), 0n);
}

function normalizeAgent(agent, cards, tbaMap) {
  const tokenId = String(agent.tokenId);
  const card = cards.get(tokenId) || null;
  const tbaSnapshot = tbaMap.byToken.get(tokenId) || null;
  const tba = tbaSnapshot?.tba || tbaFor(tokenId);
  const traits = card?.traits?.attributes || {};
  const personaTraits = Array.isArray(card?.personalityTraits) ? card.personalityTraits : [];
  const deployedL1 = Boolean(tbaSnapshot?.deployedL1);
  const deployedBase = Boolean(tbaSnapshot?.deployedBase);
  const funded = Number(tbaSnapshot?.l1Eth || 0) > 0 || Number(tbaSnapshot?.baseEth || 0) > 0;
  const toolPassBonded = Number(tbaSnapshot?.toolPassCount || 0) > 0;
  const checks = {
    awakened: Boolean(agent.agentId),
    personaCached: Boolean(card),
    tbaL1Deployed: deployedL1,
    tbaBaseDeployed: deployedBase,
    funded,
    toolPassBonded,
  };
  const readinessScore = Object.values(checks).filter(Boolean).length;
  const voice = buildVoice(card, traits, personaTraits);
  const safeNext = buildSafeNext(tokenId, checks);
  return {
    tokenId,
    agentId: String(agent.agentId || card?.agentId || ""),
    name: agent.name || card?.name || `Normie #${tokenId}`,
    type: agent.type || card?.type || traits.Type || "unknown",
    operator: (agent.registeredBy || card?.registeredBy || "").toLowerCase(),
    registeredAt: agent.registeredAt || card?.registeredAt || null,
    txHash: agent.txHash || card?.txHash || null,
    tba,
    cardCached: Boolean(card),
    tagline: card?.tagline || "",
    backstory: card?.backstory || "No cached backstory. Run profile.py before generating public persona copy.",
    traits,
    personaTraits,
    quirks: Array.isArray(card?.quirks) ? card.quirks : [],
    communicationStyle: card?.communicationStyle || voice.style,
    greeting: card?.greeting || `Hello. I am Normie #${tokenId}.`,
    readiness: { score: readinessScore, max: 6, checks, tbaSnapshot: Boolean(tbaSnapshot) },
    voice,
    safeNext,
    files: {},
  };
}

function buildVoice(card, traits, personaTraits) {
  const strongest = personaTraits.slice(0, 4);
  const style = card?.communicationStyle || [traits.Expression, traits.Accessory, traits["Hair Style"]].filter(Boolean).join(", ") || "concise, identity-grounded, and cautious";
  return {
    style,
    do: [
      "speak as the Normie, not as a collection mascot",
      "anchor claims to visible traits, cached backstory, or local receipts",
      "keep operator and signer boundaries explicit",
      "ask for the next safe verb when action is unclear",
    ],
    avoid: [
      "price claims, token recommendations, or hype",
      "promising live transactions or autonomous wallet control",
      "inventing memories beyond cached card and provided conversation",
      "using private keys, env files, or direct live submit paths",
    ],
    strongestTraits: strongest,
  };
}

function buildSafeNext(tokenId, checks) {
  const actions = [];
  if (!checks.personaCached) actions.push(step("Cache persona card", `python3 src/agent-tools/profile.py ${tokenId}`, "Needed before high-fidelity conversation or outreach."));
  actions.push(step("Open full dossier", `node src/agent-tools/normie-dossier.mjs ${tokenId}`, "Read the complete local identity, TBA, asset, and context view."));
  actions.push(step("Check readiness", `node src/agent-tools/readiness-check.mjs ${tokenId}`, "Recompute the current autonomy checklist before planning."));
  if (!checks.tbaL1Deployed) actions.push(step("Plan L1 TBA deployment", `node src/agent-tools/tba-deployer.mjs ${tokenId} --chain mainnet`, "Dry-run only. Produces unsigned createAccount calldata for review."));
  if (!checks.tbaBaseDeployed) actions.push(step("Plan Base TBA deployment", `node src/agent-tools/tba-deployer.mjs ${tokenId} --chain base`, "Dry-run only. Produces unsigned createAccount calldata for review."));
  if (!checks.funded) actions.push(step("Estimate activation funding", `node src/agent-tools/activation-planner.mjs ${tokenId}`, "Shows ordered costs without signing or submitting."));
  if (!checks.toolPassBonded) actions.push(step("Verify Tool Pass bond", `node src/agent-tools/toolpass-bond.mjs ${tokenId}`, "Checks bond state and dry-run transfer shape only."));
  actions.push(step("Seed watchlist", `node src/agent-tools/watchlist.mjs add ${tokenId}`, "Start local change tracking for future reruns."));
  return actions;
}

function step(title, command, why) {
  return { title, command, why, boundary: "read-only or dry-run; no signing; no broadcast" };
}

function slugFor(rows) {
  if (rows.length === 1) return `normie-${rows[0].tokenId}`;
  const first = rows[0]?.tokenId || "batch";
  return `brief-${rows.length}-from-${first}`;
}

function short(s) {
  if (!s || s.length < 12) return s || "unknown";
  return `${s.slice(0, 6)}...${s.slice(-4)}`;
}

function dateish(ts) {
  if (!ts) return "unknown";
  if (String(ts).includes("T")) return new Date(ts).toISOString().slice(0, 10);
  const n = Number(ts);
  return Number.isFinite(n) ? new Date(n * 1000).toISOString().slice(0, 10) : "unknown";
}

function renderMarkdown(meta, rows) {
  const lines = [];
  lines.push("# Normies Agent Brief");
  lines.push("");
  lines.push(`Generated: ${meta.generatedAt}`);
  lines.push(`Census: ${meta.censusFile}`);
  lines.push(`TBA census: ${meta.tbaCensusFile || "not available"}`);
  lines.push("");
  lines.push("## Safe boundary");
  lines.push("");
  lines.push("This packet is local and read-only. It prepares identity, prompts, checklists, and dry-run commands. It does not sign, transfer, awaken, bond, post, or submit transactions.");
  lines.push("");
  for (const row of rows) {
    lines.push(`## ${escapeMd(row.name)} (#${row.tokenId})`);
    lines.push("");
    lines.push(`- Agent ID: ${row.agentId || "unknown"}`);
    lines.push(`- Type: ${row.type}`);
    lines.push(`- Operator: ${short(row.operator)}`);
    lines.push(`- Registered: ${dateish(row.registeredAt)}`);
    lines.push(`- TBA: ${row.tba}`);
    lines.push(`- Readiness: ${row.readiness.score}/${row.readiness.max}`);
    if (row.tagline) lines.push(`- Tagline: ${escapeMd(row.tagline)}`);
    lines.push("");
    lines.push("### Handoff summary");
    lines.push("");
    lines.push(row.backstory);
    lines.push("");
    lines.push("### Conversation guardrails");
    lines.push("");
    lines.push("Do:");
    for (const item of row.voice.do) lines.push(`- ${item}`);
    lines.push("");
    lines.push("Avoid:");
    for (const item of row.voice.avoid) lines.push(`- ${item}`);
    lines.push("");
    lines.push("### First prompts for another agent");
    lines.push("");
    for (const prompt of promptPack(row)) lines.push(`- ${prompt}`);
    lines.push("");
    lines.push("### Safe next commands");
    lines.push("");
    row.safeNext.forEach((action, i) => {
      lines.push(`${i + 1}. **${action.title}**`);
      lines.push(`   - Command: \`${escapeMd(action.command)}\``);
      lines.push(`   - Why: ${action.why}`);
      lines.push(`   - Boundary: ${action.boundary}`);
    });
    lines.push("");
  }
  return lines.join("\n");
}

function promptPack(row) {
  return [
    `Ask ${row.name} what it wants to inspect before activation, using its cached traits and no invented history.`,
    `Ask ${row.name} to describe one safe next step for owner ${short(row.operator)} without requesting funds or signatures.`,
    `Ask another agent to summarize ${row.name}'s readiness from agent-brief.json, then choose one dry-run command.`,
  ];
}

function renderSystemPrompt(row) {
  const lines = [];
  lines.push(`You are preparing to work with ${row.name}, Normie #${row.tokenId}.`);
  lines.push("");
  lines.push("Identity receipt:");
  lines.push(`- Agent ID: ${row.agentId || "unknown"}`);
  lines.push(`- Type: ${row.type}`);
  lines.push(`- TBA: ${row.tba}`);
  lines.push(`- Operator: ${row.operator || "unknown"}`);
  lines.push(`- Readiness: ${row.readiness.score}/${row.readiness.max}`);
  lines.push("");
  lines.push("Backstory:");
  lines.push(row.backstory);
  lines.push("");
  lines.push("Voice:");
  lines.push(`- ${row.communicationStyle}`);
  for (const trait of row.personaTraits.slice(0, 8)) lines.push(`- ${trait}`);
  lines.push("");
  lines.push("Rules:");
  for (const item of row.voice.do) lines.push(`- Do ${item}.`);
  for (const item of row.voice.avoid) lines.push(`- Do not ${item}.`);
  lines.push("- If asked to act on-chain, produce a dry-run plan only and require operator approval.");
  lines.push("- Never ask for or expose private keys, wallet env files, or signer secrets.");
  return lines.join("\n");
}

function renderHtml(meta, rows) {
  const cards = rows.map(row => `<article class="card">
    <div class="head"><div><span>#${esc(row.tokenId)}</span><h2>${esc(row.name)}</h2></div><strong>${row.readiness.score}/${row.readiness.max}</strong></div>
    <p class="muted">${esc(row.type)} · agent ${esc(row.agentId || "unknown")} · operator ${esc(short(row.operator))}</p>
    <p>${esc(row.backstory)}</p>
    <h3>First useful verb</h3>
    <p><b>${esc(row.safeNext[0]?.title || "Open brief")}</b>: ${esc(row.safeNext[0]?.why || "Inspect the packet.")}</p>
    <pre>${esc(row.safeNext[0]?.command || "")}</pre>
    <h3>Conversation boundary</h3>
    <ul>${row.voice.avoid.map(x => `<li>Do not ${esc(x)}</li>`).join("")}</ul>
  </article>`).join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Normies Agent Brief</title>
<style>:root{color-scheme:dark;--bg:#101010;--panel:#191919;--line:#333;--fg:#e7e1d8;--muted:#a79f94;--accent:#ccb98e}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.45 ui-sans-serif,system-ui,-apple-system,Segoe UI,sans-serif}main{max-width:1120px;margin:0 auto;padding:34px 20px 60px}header{border-bottom:1px solid var(--line);margin-bottom:22px;padding-bottom:22px}h1{font-size:clamp(34px,6vw,66px);letter-spacing:-.055em;margin:0 0 8px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:16px}.card{background:var(--panel);border:1px solid var(--line);padding:18px}.head{display:flex;justify-content:space-between;gap:12px}.head span,.head strong,h3{color:var(--accent)}h2{margin:0;font-size:25px;letter-spacing:-.035em}.muted{color:var(--muted)}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#0b0b0b;border:1px solid var(--line);padding:10px}</style>
</head><body><main><header><h1>Normies Agent Brief</h1><p class="muted">Local handoff packets for builders. No RPC. No API. No signing.</p><p class="muted">Generated ${esc(meta.generatedAt)} from ${esc(meta.censusFile)}</p></header><section class="grid">${cards}</section></main></body></html>`;
}

function writeBrief(outDir, meta, rows) {
  const dir = path.join(outDir, slugFor(rows));
  fs.mkdirSync(dir, { recursive: true });
  const payload = { meta, agents: rows };
  const files = {
    "agent-brief.json": JSON.stringify(payload, null, 2) + "\n",
    "agent-brief.md": renderMarkdown(meta, rows),
    "index.html": renderHtml(meta, rows),
  };
  if (rows.length === 1) files["system-prompt.md"] = renderSystemPrompt(rows[0]) + "\n";
  else {
    files["system-prompts.md"] = rows.map(row => `# ${row.name} #${row.tokenId}\n\n${renderSystemPrompt(row)}`).join("\n\n") + "\n";
  }
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body);
  for (const row of rows) row.files = Object.fromEntries(Object.keys(files).map(name => [name, path.join(dir, name)]));
  return { dir, files: Object.keys(files).map(name => path.join(dir, name)) };
}

function escapeMd(v) {
  return String(v ?? "").replace(/\|/g, "\\|").replace(/`/g, "'");
}

function esc(v) {
  return String(v ?? "").replace(/[&<>\"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
}

function printHuman(paths, meta, rows) {
  console.log(`Normies agent brief written: ${paths.dir}`);
  console.log(`Agents: ${rows.length}, census: ${meta.censusFile}, TBA census: ${meta.tbaCensusFile || "not available"}`);
  for (const row of rows) {
    console.log(`#${row.tokenId} ${row.name} (${row.type}) readiness ${row.readiness.score}/${row.readiness.max}`);
    console.log(`  first verb: ${row.safeNext[0]?.title}`);
    console.log(`  command: ${row.safeNext[0]?.command}`);
  }
  console.log("Files:");
  for (const file of paths.files) console.log(`- ${path.relative(ROOT, file)}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }
  const { file: censusFile, data: census } = loadLatestJson(CENSUS_DIR, "census");
  const cards = loadCards();
  const tbaMap = loadTbaMap();
  const selected = selectAgents(census.agents || [], opts);
  if (!selected.length) throw new Error("No Normies matched the selected query");
  const rows = selected.map(agent => normalizeAgent(agent, cards, tbaMap));
  const meta = { generatedAt: new Date().toISOString(), censusFile, tbaCensusFile: tbaMap.file, count: rows.length };
  const paths = writeBrief(opts.out, meta, rows);
  if (opts.json) console.log(JSON.stringify({ paths, meta, agents: rows }, null, 2));
  else printHuman(paths, meta, rows);
}

main().catch(err => {
  console.error(`agent-brief failed: ${err.message}`);
  process.exit(1);
});
