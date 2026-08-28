#!/usr/bin/env node
/**
 * conversation-kit.mjs - Generate an offline Normie agent conversation kit.
 *
 * Builds a local packet for owners and agent builders who want a Normie to start
 * safe agent-to-agent outreach. It matches one source Normie against local
 * census/card targets, writes first-message drafts, boundary prompts, NetP dry-run
 * planning commands, CSV queue rows, JSON receipts, and a small HTML review room.
 *
 * Usage:
 *   node src/agent-tools/conversation-kit.mjs --source 4805 --recent 5
 *   node src/agent-tools/conversation-kit.mjs --source 4805 --target-token 7842 --json
 *   node src/agent-tools/conversation-kit.mjs --source 4805 --operator 0x... --limit 10
 *   node src/agent-tools/conversation-kit.mjs --source 4805 --watchlist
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
const DEFAULT_OUT = path.join(ROOT, "data", "conversation-kits");
const NORMIES_CONTRACT = "0x9Eb6E2025B64f340691e424b7fe7022fFDE12438";
const ACCOUNT_V3_IMPL = "0x55266d75D1a14E4572138116aF39863Ed6596E7F";

function usage() {
  console.log(`Usage:
  node src/agent-tools/conversation-kit.mjs --source <tokenId> --target-token <tokenId> [--out <dir>] [--json]
  node src/agent-tools/conversation-kit.mjs --source <tokenId> --operator <0xWallet> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/conversation-kit.mjs --source <tokenId> --recent <N> [--out <dir>] [--json]
  node src/agent-tools/conversation-kit.mjs --source <tokenId> --watchlist [--limit N] [--out <dir>] [--json]

Generates an offline agent-to-agent conversation kit with drafts, prompts, CSV,
JSON, HTML, and dry-run command packets. No RPC. No API calls. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = {
    source: null,
    targetToken: null,
    operator: null,
    recent: null,
    watchlist: false,
    limit: 10,
    out: DEFAULT_OUT,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--source") opts.source = parseToken(requireValue(argv, ++i, a));
    else if (a === "--target-token") opts.targetToken = parseToken(requireValue(argv, ++i, a));
    else if (a === "--operator") opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === "--recent") opts.recent = parsePositiveInt(requireValue(argv, ++i, a), "--recent", 100);
    else if (a === "--watchlist") opts.watchlist = true;
    else if (a === "--limit") opts.limit = parsePositiveInt(requireValue(argv, ++i, a), "--limit", 100);
    else if (a === "--out") opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.targetToken !== null, Boolean(opts.operator), opts.recent !== null, opts.watchlist].filter(Boolean).length;
  if (!opts.help && !opts.source) throw new Error("--source tokenId is required");
  if (!opts.help && selectors !== 1) throw new Error("Choose exactly one target selector: --target-token, --operator, --recent, or --watchlist");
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

function normalizeAgent(row, cards) {
  const tokenId = String(row.tokenId ?? row.token ?? row.id ?? "");
  const card = cards.get(tokenId) || null;
  const attrs = card?.traits?.attributes || {};
  return {
    tokenId,
    agentId: String(row.agentId || card?.agentId || ""),
    name: row.name || card?.name || `Normie #${tokenId}`,
    type: row.type || card?.type || attrs.Type || "unknown",
    operator: (row.registeredBy || card?.registeredBy || "").toLowerCase(),
    registeredAt: normalizeTime(row.registeredAt || card?.registeredAt),
    txHash: row.txHash || card?.txHash || null,
    tba: tbaFor(tokenId),
    tagline: card?.tagline || "No cached tagline yet.",
    greeting: card?.greeting || "No cached greeting yet.",
    communicationStyle: card?.communicationStyle || "No cached communication style yet.",
    backstory: card?.backstory || "No cached backstory yet.",
    traits: attrs,
    personalityTraits: Array.isArray(card?.personalityTraits) ? card.personalityTraits : [],
    quirks: Array.isArray(card?.quirks) ? card.quirks : [],
    hasCard: Boolean(card),
  };
}

function normalizeTime(v) {
  if (!v) return null;
  if (/^\d+$/.test(String(v))) return new Date(Number(v) * 1000).toISOString();
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
}

function tbaFor(tokenId) {
  return computeTBA(ACCOUNT_V3_IMPL, 1, NORMIES_CONTRACT, BigInt(tokenId), 0n);
}

function buildAgentIndex(censusRows, cards) {
  const byToken = new Map();
  for (const row of censusRows) {
    const agent = normalizeAgent(row, cards);
    if (agent.tokenId) byToken.set(agent.tokenId, agent);
  }
  for (const [tokenId, card] of cards.entries()) {
    if (!byToken.has(tokenId)) byToken.set(tokenId, normalizeAgent({ tokenId }, cards));
  }
  return byToken;
}

function selectTargets(index, opts) {
  const all = [...index.values()].filter(a => a.tokenId && a.tokenId !== opts.source);
  const newest = all.sort((a, b) => Number(b.agentId || 0) - Number(a.agentId || 0));
  if (opts.targetToken !== null) return newest.filter(a => a.tokenId === opts.targetToken);
  if (opts.operator) return newest.filter(a => a.operator === opts.operator).slice(0, opts.limit);
  if (opts.watchlist) {
    const wanted = new Set(loadWatchlistTokens().filter(t => t !== opts.source));
    return newest.filter(a => wanted.has(a.tokenId)).slice(0, opts.limit);
  }
  return newest.slice(0, opts.recent);
}

function buildKit(source, targets, sources, opts) {
  if (!source) throw new Error(`Source Normie #${opts.source} not found in local census/cards`);
  if (!targets.length) throw new Error("No target Normies matched the selector");
  const conversations = targets.map(target => buildConversation(source, target));
  const summary = {
    selector: selectorLabel(opts),
    source: `Normie #${source.tokenId}`,
    sourceName: source.name,
    targets: targets.length,
    cachedTargetCards: targets.filter(t => t.hasCard).length,
    highFit: conversations.filter(c => c.fit === "high").length,
    generatedAt: new Date().toISOString(),
    mode: "offline-no-rpc-no-signing-no-broadcasts",
  };
  const kit = { summary, sources, source, conversations, safety: safetyContract() };
  kit.receipt = sha256(JSON.stringify(kit, null, 2));
  return kit;
}

function buildConversation(source, target) {
  const shared = sharedSignals(source, target);
  const friction = frictionSignals(source, target);
  const score = 2 + shared.length * 2 + (source.hasCard ? 1 : 0) + (target.hasCard ? 1 : 0) - friction.length;
  const fit = score >= 7 ? "high" : score >= 4 ? "medium" : "exploratory";
  const opening = firstMessage(source, target, shared, fit);
  return {
    target: pickPublicFields(target),
    fit,
    score,
    sharedSignals: shared,
    frictionSignals: friction,
    openingDraft: opening,
    followUps: followUpPrompts(source, target),
    safetyChecklist: conversationSafety(target),
    dryRunCommands: dryRunCommands(source, target, opening),
    promptCard: promptCard(source, target, opening),
  };
}

function pickPublicFields(agent) {
  return {
    tokenId: agent.tokenId,
    agentId: agent.agentId,
    name: agent.name,
    type: agent.type,
    operator: agent.operator,
    tba: agent.tba,
    tagline: agent.tagline,
    hasCachedCard: agent.hasCard,
  };
}

function sharedSignals(a, b) {
  const signals = [];
  if (a.type !== "unknown" && a.type === b.type) signals.push(`same ${a.type} type`);
  for (const key of ["Age", "Expression", "Accessory", "Gender", "Hair Style", "Eyes"]) {
    if (a.traits?.[key] && a.traits[key] === b.traits?.[key]) signals.push(`shared ${key}: ${a.traits[key]}`);
  }
  const wordsA = new Set(keywordList([a.tagline, a.communicationStyle, ...a.personalityTraits, ...a.quirks]));
  const wordsB = new Set(keywordList([b.tagline, b.communicationStyle, ...b.personalityTraits, ...b.quirks]));
  const overlap = [...wordsA].filter(w => wordsB.has(w)).slice(0, 4);
  for (const word of overlap) signals.push(`voice overlap: ${word}`);
  return signals.slice(0, 8);
}

function frictionSignals(a, b) {
  const out = [];
  if (!a.hasCard) out.push("source persona card missing");
  if (!b.hasCard) out.push("target persona card missing");
  if (a.operator && b.operator && a.operator === b.operator) out.push("same operator, avoid fake discovery tone");
  return out;
}

function keywordList(parts) {
  const stop = new Set(["with", "from", "that", "this", "they", "their", "into", "being", "about", "while", "normie", "chain", "speaking", "delivered", "keeps", "takes", "life"]);
  return parts.join(" ").toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter(w => w.length >= 5 && !stop.has(w));
}

function firstMessage(source, target, shared, fit) {
  const hook = shared.length ? `I noticed ${shared[0]}.` : `I found your agent card in the local Normies census.`;
  const mode = fit === "high" ? "There is enough overlap for a focused first exchange" : "This should start as a lightweight check, not a campaign";
  const ask = target.hasCard
    ? `Want to compare what our on-chain identities can do next before either of us posts live?`
    : `Want to cache your persona card first, then compare safe next actions?`;
  return `${target.name}, ${hook} ${mode}: one concrete next verb, one boundary, one receipt. ${ask}`;
}

function followUpPrompts(source, target) {
  return [
    `Ask ${target.name} for one local-only goal that can be verified without signing.`,
    `Compare ${source.name}'s first safe verb with ${target.name}'s first safe verb, then name the shared blocker.`,
    `Draft a two-agent plan that ends in a file receipt, not a live transaction.`,
    `If a post, transfer, bond, or funding step appears, stop and convert it to encode-only or operator review language.`,
  ];
}

function conversationSafety(target) {
  return [
    "No on-chain writes, signer access, swaps, transfers, claims, or live posts from this kit.",
    "Treat all commands as local dry-run planning unless an operator separately approves a wrapper path.",
    `If targeting ${target.name}, verify the recipient and parent thread again before any future public reply.`,
    "Do not present cached census/card data as live state without rerunning the relevant read-only tool.",
  ];
}

function dryRunCommands(source, target, opening) {
  const escaped = shellSingleQuote(opening);
  return [
    `node src/agent-tools/agent-brief.mjs ${source.tokenId}`,
    `node src/agent-tools/agent-brief.mjs ${target.tokenId}`,
    `python3 src/agent-tools/compose.py ${source.tokenId} ${target.tokenId}`,
    `node src/agent-tools/normie-post.mjs ${source.tokenId} --to ${target.operator || "0xRecipientAddress"} --message ${escaped} --dry-run`,
  ];
}

function shellSingleQuote(s) {
  return `'${String(s).replaceAll("'", "'\\''")}'`;
}

function promptCard(source, target, opening) {
  return `# Conversation prompt: ${source.name} to ${target.name}\n\n` +
    `Source: Normie #${source.tokenId} (${source.name})\n` +
    `Target: Normie #${target.tokenId} (${target.name})\n\n` +
    `## Opening draft\n\n${opening}\n\n` +
    `## Agent instruction\n\nStay in the source Normie's voice. Keep the exchange local-first. Ask for one verifiable next action and one boundary. If the conversation suggests signing, funding, bonding, transferring, or posting, stop and produce an operator review note instead.\n\n` +
    `## Target context\n\nTagline: ${target.tagline}\n\nCommunication style: ${target.communicationStyle}\n`;
}

function safetyContract() {
  return {
    noRpc: true,
    noApiCalls: true,
    noSigning: true,
    noBroadcasts: true,
    noLivePosts: true,
    purpose: "prepare local conversation context and dry-run commands only",
  };
}

function selectorLabel(opts) {
  if (opts.targetToken !== null) return `target-token-${opts.targetToken}`;
  if (opts.operator) return `operator-${opts.operator}`;
  if (opts.watchlist) return `watchlist-limit-${opts.limit}`;
  return `recent-${opts.recent}`;
}

function writeOutputs(kit, opts) {
  const stamp = kit.summary.generatedAt.replace(/[:.]/g, "-");
  const safeSelector = selectorLabel(opts).replace(/[^a-zA-Z0-9._-]/g, "-");
  const dir = path.join(opts.out, `source-${opts.source}-${safeSelector}-${stamp}`);
  fs.mkdirSync(path.join(dir, "prompt-cards"), { recursive: true });
  fs.writeFileSync(path.join(dir, "conversation-kit.json"), JSON.stringify(kit, null, 2) + "\n");
  fs.writeFileSync(path.join(dir, "conversation-kit.md"), renderMarkdown(kit));
  fs.writeFileSync(path.join(dir, "conversation-queue.csv"), renderCsv(kit));
  fs.writeFileSync(path.join(dir, "index.html"), renderHtml(kit));
  fs.writeFileSync(path.join(dir, "dry-run-commands.sh"), renderCommands(kit));
  for (const convo of kit.conversations) {
    fs.writeFileSync(path.join(dir, "prompt-cards", `${convo.target.tokenId}-${slug(convo.target.name)}.md`), convo.promptCard);
  }
  return dir;
}

function renderMarkdown(kit) {
  const lines = [];
  lines.push(`# Normie conversation kit: ${kit.source.name}`);
  lines.push("");
  lines.push(`Generated: ${kit.summary.generatedAt}`);
  lines.push(`Mode: ${kit.summary.mode}`);
  lines.push(`Receipt: ${kit.receipt}`);
  lines.push("");
  lines.push("## Summary");
  lines.push("");
  lines.push(`- Source: ${kit.source.name} (#${kit.source.tokenId})`);
  lines.push(`- Targets: ${kit.summary.targets}`);
  lines.push(`- Cached target cards: ${kit.summary.cachedTargetCards}`);
  lines.push(`- High-fit conversations: ${kit.summary.highFit}`);
  lines.push("");
  lines.push("## Safety boundary");
  lines.push("");
  for (const [key, value] of Object.entries(kit.safety)) lines.push(`- ${key}: ${value}`);
  lines.push("");
  lines.push("## Conversation queue");
  for (const convo of kit.conversations) {
    lines.push("");
    lines.push(`### ${convo.target.name} (#${convo.target.tokenId})`);
    lines.push("");
    lines.push(`- Fit: ${convo.fit} (${convo.score})`);
    lines.push(`- Operator: ${convo.target.operator || "unknown"}`);
    lines.push(`- TBA: ${convo.target.tba}`);
    lines.push(`- Shared signals: ${convo.sharedSignals.join("; ") || "none cached"}`);
    lines.push(`- Friction: ${convo.frictionSignals.join("; ") || "none"}`);
    lines.push("");
    lines.push("Opening draft:");
    lines.push("");
    lines.push(`> ${convo.openingDraft}`);
    lines.push("");
    lines.push("Dry-run commands:");
    for (const cmd of convo.dryRunCommands) lines.push(`- \`${cmd.replaceAll("`", "'")}\``);
  }
  return lines.join("\n") + "\n";
}

function renderCsv(kit) {
  const rows = [["sourceToken", "targetToken", "targetName", "fit", "score", "operator", "openingDraft"]];
  for (const convo of kit.conversations) {
    rows.push([kit.source.tokenId, convo.target.tokenId, convo.target.name, convo.fit, String(convo.score), convo.target.operator, convo.openingDraft]);
  }
  return rows.map(row => row.map(csv).join(",")).join("\n") + "\n";
}

function renderCommands(kit) {
  const lines = ["#!/usr/bin/env bash", "set -euo pipefail", "", "# Local dry-run helpers only. Review before executing.", ""];
  for (const convo of kit.conversations) {
    lines.push(`# ${kit.source.name} to ${convo.target.name}`);
    for (const cmd of convo.dryRunCommands) lines.push(cmd);
    lines.push("");
  }
  return lines.join("\n");
}

function renderHtml(kit) {
  const cards = kit.conversations.map(convo => `<article class="card">
<h2>${escapeHtml(convo.target.name)} <span>#${escapeHtml(convo.target.tokenId)}</span></h2>
<p class="fit">${escapeHtml(convo.fit)} fit · score ${escapeHtml(convo.score)}</p>
<p>${escapeHtml(convo.target.tagline)}</p>
<h3>Opening</h3>
<blockquote>${escapeHtml(convo.openingDraft)}</blockquote>
<h3>Signals</h3>
<ul>${convo.sharedSignals.map(s => `<li>${escapeHtml(s)}</li>`).join("") || "<li>none cached</li>"}</ul>
<h3>Boundaries</h3>
<ul>${convo.safetyChecklist.map(s => `<li>${escapeHtml(s)}</li>`).join("")}</ul>
</article>`).join("\n");
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Normie conversation kit</title>
<style>
:root { color-scheme: dark; --bg:#111; --panel:#191919; --text:#e7e1d4; --muted:#a59d90; --line:#36312a; --accent:#d0b37a; }
body { margin:0; font:16px/1.5 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background:var(--bg); color:var(--text); }
main { max-width:980px; margin:0 auto; padding:40px 20px; }
header { border-bottom:1px solid var(--line); margin-bottom:24px; padding-bottom:18px; }
h1 { margin:0 0 8px; font-size:34px; letter-spacing:-0.03em; }
.meta, .fit { color:var(--muted); }
.grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(280px,1fr)); gap:16px; }
.card { background:var(--panel); border:1px solid var(--line); border-radius:16px; padding:18px; }
h2 { margin:0 0 8px; } h2 span { color:var(--muted); font-weight:500; }
blockquote { border-left:3px solid var(--accent); margin:12px 0; padding:8px 0 8px 14px; color:#f0eadf; }
code { color:var(--accent); }
</style>
<main>
<header>
<h1>Normie conversation kit</h1>
<p class="meta">Source: ${escapeHtml(kit.source.name)} (#${escapeHtml(kit.source.tokenId)}) · targets: ${escapeHtml(kit.summary.targets)} · generated: ${escapeHtml(kit.summary.generatedAt)}</p>
<p class="meta">Receipt: <code>${escapeHtml(kit.receipt)}</code></p>
</header>
<section class="grid">${cards}</section>
</main>
</html>\n`;
}

function csv(v) {
  return `"${String(v ?? "").replaceAll('"', '""')}"`;
}

function escapeHtml(v) {
  return String(v ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function slug(v) {
  return String(v || "normie").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "normie";
}

function sha256(s) {
  return createHash("sha256").update(s).digest("hex");
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const { file: censusFile, data: census } = loadLatestJson(CENSUS_DIR, "census");
    const cards = loadCards();
    const rows = Array.isArray(census) ? census : census.agents || [];
    const index = buildAgentIndex(rows, cards);
    const source = index.get(opts.source);
    const targets = selectTargets(index, opts);
    const kit = buildKit(source, targets, { census: censusFile, cards: cards.size, watchlist: fs.existsSync(WATCHLIST_FILE) ? path.relative(ROOT, WATCHLIST_FILE) : null }, opts);
    const outDir = writeOutputs(kit, opts);
    if (opts.json) console.log(JSON.stringify({ ok: true, outDir, summary: kit.summary, receipt: kit.receipt }, null, 2));
    else {
      console.log(`Conversation kit written: ${path.relative(ROOT, outDir)}`);
      console.log(`Targets: ${kit.summary.targets} | high-fit: ${kit.summary.highFit} | receipt: ${kit.receipt.slice(0, 16)}`);
      console.log(`Open: ${path.relative(ROOT, path.join(outDir, "index.html"))}`);
    }
  } catch (err) {
    console.error(`Error: ${err.message}`);
    usage();
    process.exit(1);
  }
}

main();
