#!/usr/bin/env node
/**
 * claim-room.mjs - Offline Normie proof room for owners and agent builders.
 *
 * Builds a portable claim review packet from local census snapshots and cached
 * agent cards. The room separates known facts from assumptions, drafts safe
 * profile claims, prepares evidence checklists, and writes rerunnable commands
 * before an owner posts, bonds, funds, or hands the Normie to another agent.
 *
 * Usage:
 *   node src/agent-tools/claim-room.mjs --token 7593
 *   node src/agent-tools/claim-room.mjs --recent 5 --json
 *   node src/agent-tools/claim-room.mjs --operator 0x... --limit 10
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
const WATCHLIST_FILE = path.join(ROOT, "data", "watchlist", "watchlist.json");
const DEFAULT_OUT = path.join(ROOT, "data", "claim-rooms");
const NORMIES_CONTRACT = "0x9Eb6E2025B64f340691e424b7fe7022fFDE12438";
const ACCOUNT_V3_IMPL = "0x55266d75D1a14E4572138116aF39863Ed6596E7F";

function usage() {
  console.log(`Usage:
  node src/agent-tools/claim-room.mjs --token <tokenId> [--out <dir>] [--json]
  node src/agent-tools/claim-room.mjs --operator <0xWallet> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/claim-room.mjs --recent <N> [--out <dir>] [--json]
  node src/agent-tools/claim-room.mjs --watchlist [--limit N] [--out <dir>] [--json]

Builds an offline proof room with claim cards, evidence checklist, safe draft
copy, JSON receipt, Markdown, HTML, and rerunnable command packet. No RPC. No
API calls. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, operator: null, recent: null, watchlist: false, limit: 8, out: DEFAULT_OUT, json: false, help: false };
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

function loadLatestJson(dir, label) {
  if (!fs.existsSync(dir)) throw new Error(`Missing ${label} directory: ${dir}`);
  const files = fs.readdirSync(dir).filter(f => f.endsWith(".json")).sort();
  if (!files.length) throw new Error(`No ${label} snapshots found in ${dir}`);
  const file = files.at(-1);
  return { file, data: readJson(path.join(dir, file), {}) };
}

function loadCards() {
  const cards = new Map();
  if (!fs.existsSync(CARDS_DIR)) return cards;
  for (const file of fs.readdirSync(CARDS_DIR).filter(f => f.endsWith(".json"))) {
    const card = readJson(path.join(CARDS_DIR, file), null);
    const tokenId = String(card?.tokenId ?? file.replace(/\.json$/, ""));
    if (card && /^\d+$/.test(tokenId)) cards.set(tokenId, card);
  }
  return cards;
}

function loadWatchlistTokens() {
  const raw = readJson(WATCHLIST_FILE, []);
  if (Array.isArray(raw)) return raw.map(String);
  if (Array.isArray(raw.tokens)) return raw.tokens.map(String);
  if (Array.isArray(raw.tokenIds)) return raw.tokenIds.map(String);
  return [];
}

function normalizeTime(v) {
  if (!v) return null;
  if (/^\d+$/.test(String(v))) return new Date(Number(v) * 1000).toISOString();
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
}

function cleanText(v) {
  return String(v || "").replace(/\s+/g, " ").trim();
}

function shortAddress(v) {
  if (!v) return "unknown";
  return `${v.slice(0, 6)}...${v.slice(-4)}`;
}

function tbaFor(tokenId) {
  return computeTBA(ACCOUNT_V3_IMPL, 1, NORMIES_CONTRACT, BigInt(tokenId), 0n);
}

function censusRows(snapshot) {
  const rows = snapshot?.agents || snapshot?.tokens || snapshot?.results || [];
  if (!Array.isArray(rows) || !rows.length) throw new Error("Latest census snapshot has no agents array");
  return rows;
}

function normalizeAgent(row, cards) {
  const tokenId = String(row.tokenId ?? row.token ?? row.id ?? "");
  const card = cards.get(tokenId) || null;
  const attrs = card?.traits?.attributes || card?.attributes || {};
  return {
    tokenId,
    agentId: String(row.agentId || card?.agentId || ""),
    name: row.name || card?.name || `Normie #${tokenId}`,
    type: row.type || card?.type || attrs.Type || "unknown",
    operator: (row.registeredBy || card?.registeredBy || "").toLowerCase(),
    registeredAt: normalizeTime(row.registeredAt || card?.registeredAt),
    txHash: row.txHash || card?.txHash || null,
    tba: tokenId ? tbaFor(tokenId) : null,
    tagline: cleanText(card?.tagline || ""),
    greeting: cleanText(card?.greeting || ""),
    communicationStyle: cleanText(card?.communicationStyle || ""),
    backstory: cleanText(card?.backstory || ""),
    traits: attrs,
    personalityTraits: Array.isArray(card?.personalityTraits) ? card.personalityTraits.map(cleanText) : [],
    quirks: Array.isArray(card?.quirks) ? card.quirks.map(cleanText) : [],
    hasCard: Boolean(card),
  };
}

function buildIndex(rows, cards) {
  const byToken = new Map();
  for (const row of rows) {
    const agent = normalizeAgent(row, cards);
    if (agent.tokenId) byToken.set(agent.tokenId, agent);
  }
  for (const [tokenId] of cards.entries()) {
    if (!byToken.has(tokenId)) byToken.set(tokenId, normalizeAgent({ tokenId }, cards));
  }
  return byToken;
}

function selectAgents(index, opts) {
  const all = [...index.values()].filter(a => a.tokenId).sort((a, b) => Number(b.agentId || 0) - Number(a.agentId || 0));
  if (opts.token !== null) return all.filter(a => a.tokenId === opts.token);
  if (opts.operator) return all.filter(a => a.operator === opts.operator).slice(0, opts.limit);
  if (opts.watchlist) {
    const wanted = new Set(loadWatchlistTokens());
    return all.filter(a => wanted.has(a.tokenId)).slice(0, opts.limit);
  }
  return all.slice(0, opts.recent);
}

function sourceLabel(opts) {
  if (opts.token !== null) return `token-${opts.token}`;
  if (opts.operator) return `operator-${opts.operator.slice(2, 10)}`;
  if (opts.watchlist) return "watchlist";
  return `recent-${opts.recent}`;
}

function claimConfidence(agent) {
  let score = 0;
  if (agent.agentId) score += 1;
  if (agent.operator) score += 1;
  if (agent.txHash) score += 1;
  if (agent.hasCard) score += 1;
  if (agent.backstory || agent.greeting || agent.tagline) score += 1;
  const level = score >= 5 ? "ready-to-draft" : score >= 3 ? "facts-only" : "needs-profile-cache";
  return { score, level };
}

function buildClaimCard(agent) {
  const confidence = claimConfidence(agent);
  const traits = Object.entries(agent.traits || {}).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`);
  const verifiedFacts = [
    `Token #${agent.tokenId}`,
    agent.agentId ? `ERC-8004 agent id ${agent.agentId}` : null,
    agent.name ? `Name ${agent.name}` : null,
    agent.type ? `Type ${agent.type}` : null,
    agent.operator ? `Registered by ${agent.operator}` : null,
    agent.registeredAt ? `Registered at ${agent.registeredAt}` : null,
    agent.txHash ? `Registration tx ${agent.txHash}` : null,
    agent.tba ? `Deterministic TBA ${agent.tba}` : null,
  ].filter(Boolean);
  const missingEvidence = [
    agent.hasCard ? null : "Profile card cache is missing. Run profile.py before making voice/persona claims.",
    agent.txHash ? null : "Registration tx hash missing from local snapshot.",
    agent.operator ? null : "Operator address missing from local snapshot.",
    traits.length ? null : "Trait attributes unavailable locally.",
  ].filter(Boolean);
  const safeDraft = draftClaim(agent, confidence, traits);
  const unsafeClaims = [
    "Do not claim current ownership or balances without a fresh read.",
    "Do not claim TBA deployment, funding, Tool Pass bond, or posting ability from this offline room alone.",
    "Do not publish agent consciousness claims as fact. Describe observable registration and available files.",
    "Do not include private keys, wallet secrets, live signing commands, or transaction-submit instructions.",
  ];
  const nextChecks = [
    `node src/agent-tools/normie-dossier.mjs ${agent.tokenId} --json`,
    `node src/agent-tools/readiness-check.mjs ${agent.tokenId} --json`,
    `node src/agent-tools/agent-brief.mjs ${agent.tokenId}`,
    `node src/agent-tools/conversation-kit.mjs --source ${agent.tokenId} --recent 3`,
  ];
  return {
    tokenId: agent.tokenId,
    agent: publicAgent(agent),
    confidence,
    verifiedFacts,
    localVoiceEvidence: localVoiceEvidence(agent),
    missingEvidence,
    safeDraft,
    unsafeClaims,
    ownerQuestions: ownerQuestions(agent),
    nextChecks,
  };
}

function draftClaim(agent, confidence, traits) {
  const parts = [];
  parts.push(`${agent.name || `Normie #${agent.tokenId}`} is Normie #${agent.tokenId}`);
  if (agent.agentId) parts.push(`registered as ERC-8004 agent ${agent.agentId}`);
  if (agent.tagline) parts.push(`with local tagline: ${agent.tagline}`);
  if (traits.length) parts.push(`cached traits include ${traits.slice(0, 4).join(", ")}`);
  parts.push(`Evidence level: ${confidence.level}.`);
  parts.push("Before public copy or activation, rerun the checklist and keep all wallet actions dry-run or operator-signed.");
  return parts.join(". ").replace(/\. Evidence/, ". Evidence");
}

function localVoiceEvidence(agent) {
  return [
    agent.tagline ? { field: "tagline", value: agent.tagline } : null,
    agent.greeting ? { field: "greeting", value: agent.greeting } : null,
    agent.communicationStyle ? { field: "communicationStyle", value: agent.communicationStyle } : null,
    agent.backstory ? { field: "backstory", value: agent.backstory } : null,
    agent.personalityTraits.length ? { field: "personalityTraits", value: agent.personalityTraits.slice(0, 5) } : null,
    agent.quirks.length ? { field: "quirks", value: agent.quirks.slice(0, 5) } : null,
  ].filter(Boolean);
}

function ownerQuestions(agent) {
  return [
    `Are you the current owner/operator for Normie #${agent.tokenId}, or only reviewing the public agent?`,
    "Do you want a public profile claim, an agent handoff, an activation plan, or a watchlist entry first?",
    "Should voice/persona copy use only cached card evidence, or should profile.py refresh the card before drafting?",
    "Are any wallet, Tool Pass, funding, or posting actions intended? If yes, keep this room as planning only and use the dedicated dry-run tools.",
    "Which claim must a stranger be able to verify from local files before seeing the Normie act?",
  ];
}

function publicAgent(agent) {
  return {
    tokenId: agent.tokenId,
    agentId: agent.agentId || null,
    name: agent.name,
    type: agent.type,
    operator: agent.operator || null,
    operatorShort: shortAddress(agent.operator),
    registeredAt: agent.registeredAt,
    txHash: agent.txHash,
    tba: agent.tba,
    hasCard: agent.hasCard,
  };
}

function buildRoom(agents, sources, opts) {
  if (!agents.length) throw new Error("No Normies matched the selector");
  const cards = agents.map(buildClaimCard);
  const summary = {
    selector: sourceLabel(opts),
    normies: cards.length,
    readyToDraft: cards.filter(c => c.confidence.level === "ready-to-draft").length,
    factsOnly: cards.filter(c => c.confidence.level === "facts-only").length,
    needsProfileCache: cards.filter(c => c.confidence.level === "needs-profile-cache").length,
    generatedAt: new Date().toISOString(),
    mode: "offline-no-rpc-no-api-no-signing-no-broadcasts",
  };
  return { summary, sources, cards, safety: safetyContract(), files: {} };
}

function safetyContract() {
  return {
    allowed: ["offline claim review", "local draft copy", "evidence checklist", "safe command packet"],
    forbidden: ["onchain writes", "token transfers", "swaps", "claims", "local signer use", "private key access", "live posts"],
    publicCopyRule: "Run content and factuality gates before publishing any draft from this room.",
  };
}

function roomDir(root, opts) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return path.join(root, `${sourceLabel(opts)}-${stamp}`);
}

function writeRoom(room, opts) {
  const dir = roomDir(opts.out, opts);
  fs.mkdirSync(dir, { recursive: true });
  const files = {
    markdown: path.join(dir, "claim-room.md"),
    json: path.join(dir, "claim-room.json"),
    html: path.join(dir, "index.html"),
    claims: path.join(dir, "claim-cards.jsonl"),
    questions: path.join(dir, "owner-questions.md"),
    commands: path.join(dir, "safe-commands.sh"),
  };
  room.files = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, path.relative(ROOT, v)]));
  fs.writeFileSync(files.markdown, renderMarkdown(room));
  fs.writeFileSync(files.json, JSON.stringify(room, null, 2));
  fs.writeFileSync(files.html, renderHtml(room));
  fs.writeFileSync(files.claims, room.cards.map(c => JSON.stringify(c)).join("\n") + "\n");
  fs.writeFileSync(files.questions, renderQuestions(room));
  fs.writeFileSync(files.commands, renderCommands(room), { mode: 0o755 });
  const receiptHash = sha256(fs.readFileSync(files.json));
  const receipt = { outDir: path.relative(ROOT, dir), files: room.files, receiptHash };
  return receipt;
}

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function renderMarkdown(room) {
  const lines = [];
  lines.push(`# Normies Claim Room: ${room.summary.selector}`);
  lines.push("");
  lines.push(`Generated: ${room.summary.generatedAt}`);
  lines.push(`Mode: ${room.summary.mode}`);
  lines.push(`Source census: ${room.sources.censusFile}`);
  lines.push(`Cached profile cards: ${room.sources.cachedCards}`);
  lines.push("");
  lines.push("## What this room does");
  lines.push("");
  lines.push("It gives an owner or agent builder a local claim review surface: what can be safely said from local evidence, what still needs a fresh check, and which dry-run commands to use next.");
  lines.push("");
  lines.push("## Summary");
  lines.push("");
  lines.push(`- Normies reviewed: ${room.summary.normies}`);
  lines.push(`- Ready to draft from local evidence: ${room.summary.readyToDraft}`);
  lines.push(`- Facts-only cards: ${room.summary.factsOnly}`);
  lines.push(`- Needs profile cache: ${room.summary.needsProfileCache}`);
  lines.push("");
  lines.push("## Claim cards");
  for (const card of room.cards) {
    lines.push("");
    lines.push(`### ${card.agent.name} (#${card.tokenId})`);
    lines.push("");
    lines.push(`Confidence: ${card.confidence.level} (${card.confidence.score}/5)`);
    lines.push("");
    lines.push("Verified local facts:");
    for (const fact of card.verifiedFacts) lines.push(`- ${fact}`);
    lines.push("");
    lines.push("Safe draft copy:");
    lines.push("");
    lines.push(`> ${card.safeDraft}`);
    if (card.missingEvidence.length) {
      lines.push("");
      lines.push("Missing evidence before stronger claims:");
      for (const miss of card.missingEvidence) lines.push(`- ${miss}`);
    }
    lines.push("");
    lines.push("Next dry-run checks:");
    for (const cmd of card.nextChecks) lines.push(`- ${cmd}`);
  }
  lines.push("");
  lines.push("## Safety contract");
  for (const f of room.safety.forbidden) lines.push(`- Forbidden here: ${f}`);
  lines.push(`- ${room.safety.publicCopyRule}`);
  return lines.join("\n") + "\n";
}

function renderQuestions(room) {
  const lines = ["# Owner Questions", ""];
  for (const card of room.cards) {
    lines.push(`## ${card.agent.name} (#${card.tokenId})`, "");
    for (const q of card.ownerQuestions) lines.push(`- [ ] ${q}`);
    lines.push("");
  }
  return lines.join("\n");
}

function renderCommands(room) {
  const lines = ["#!/usr/bin/env bash", "set -euo pipefail", "", "# Safe local follow-up commands. Review before running. No live flags."];
  for (const card of room.cards) {
    lines.push("", `# ${card.agent.name} (#${card.tokenId})`);
    for (const cmd of card.nextChecks) lines.push(cmd);
  }
  return lines.join("\n") + "\n";
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
}

function renderHtml(room) {
  const cards = room.cards.map(card => `
    <section class="card">
      <p class="eyebrow">Normie #${esc(card.tokenId)} · ${esc(card.confidence.level)} · ${card.confidence.score}/5</p>
      <h2>${esc(card.agent.name)}</h2>
      <p>${esc(card.safeDraft)}</p>
      <h3>Verified local facts</h3>
      <ul>${card.verifiedFacts.map(f => `<li>${esc(f)}</li>`).join("")}</ul>
      <h3>Missing evidence</h3>
      <ul>${(card.missingEvidence.length ? card.missingEvidence : ["No local gap detected for facts-only copy."]).map(f => `<li>${esc(f)}</li>`).join("")}</ul>
      <h3>Next checks</h3>
      <pre>${esc(card.nextChecks.join("\n"))}</pre>
    </section>`).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Normies Claim Room</title>
<style>
:root { color-scheme: dark; --bg:#101113; --panel:#181a1f; --text:#e8e4dc; --muted:#a6a094; --line:#2a2d34; --accent:#d8c8a8; }
body { margin:0; font:16px/1.55 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background:var(--bg); color:var(--text); }
main { max-width:980px; margin:0 auto; padding:40px 20px 72px; }
header { border-bottom:1px solid var(--line); margin-bottom:24px; padding-bottom:20px; }
h1 { margin:0 0 10px; font-size:34px; letter-spacing:-0.03em; }
.summary { color:var(--muted); }
.card { background:var(--panel); border:1px solid var(--line); border-radius:18px; padding:22px; margin:18px 0; }
.eyebrow { color:var(--accent); text-transform:uppercase; letter-spacing:0.08em; font-size:12px; }
h2 { margin:4px 0 8px; }
h3 { margin-top:20px; font-size:14px; color:var(--accent); }
pre { white-space:pre-wrap; background:#0b0c0e; border:1px solid var(--line); padding:14px; border-radius:12px; }
li { margin:5px 0; }
</style>
</head>
<body><main>
<header>
  <h1>Normies Claim Room</h1>
  <p class="summary">${esc(room.summary.selector)} · ${room.summary.normies} Normies · ${esc(room.summary.mode)}</p>
  <p class="summary">Generated ${esc(room.summary.generatedAt)} from ${esc(room.sources.censusFile)}</p>
</header>
${cards}
</main></body></html>\n`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }
  const census = loadLatestJson(CENSUS_DIR, "census");
  const cards = loadCards();
  const index = buildIndex(censusRows(census.data), cards);
  const selected = selectAgents(index, opts);
  const room = buildRoom(selected, { censusFile: census.file, cachedCards: cards.size }, opts);
  const receipt = writeRoom(room, opts);
  const output = { ...receipt, summary: room.summary };
  if (opts.json) console.log(JSON.stringify(output, null, 2));
  else {
    console.log(`Claim room written: ${receipt.outDir}`);
    console.log(`Normies reviewed: ${room.summary.normies}`);
    console.log(`Ready-to-draft cards: ${room.summary.readyToDraft}`);
    console.log(`Receipt hash: ${receipt.receiptHash}`);
  }
}

main();
