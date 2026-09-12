#!/usr/bin/env node
/**
 * public-surface-review.mjs - Offline public-copy safety and evidence review.
 *
 * Scans generated Normies packets for public-copy drafts, launch blurbs, cards,
 * and claim text. It builds a review room that tells owners and agent builders
 * which snippets are publish-ready, which need evidence, and which fail hard
 * safety rules before posting anywhere.
 *
 * No RPC. No APIs. No private keys. No signing. No broadcasts. No social posts.
 * It only reads local generated artifacts and writes Markdown/HTML/JSON/CSV.
 *
 * Usage:
 *   node src/agent-tools/public-surface-review.mjs --token 7593
 *   node src/agent-tools/public-surface-review.mjs --recent 5 --json
 *   node src/agent-tools/public-surface-review.mjs --tokens 7593,6440 --goal service
 *   node src/agent-tools/public-surface-review.mjs --watchlist --limit 10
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
const DEFAULT_OUT = path.join(DATA_DIR, "public-surface-reviews");
const MAX_TOKEN = 9999;
const GOALS = new Set(["public-profile", "service", "conversation", "handoff", "activation"]);

const SCAN_ROOTS = [
  "share-cards",
  "proof-packs",
  "claim-rooms",
  "launch-consoles",
  "service-playbooks",
  "handoff-sites",
  "starter-workflows",
  "mission-packs",
  "agent-briefs",
  "conversation-kits",
  "relationship-maps",
  "operator-inboxes",
  "daily-briefs",
  "activation-review-rooms",
  "eval-packs",
  "artifact-runways",
];

const TEXT_FILE_HINTS = [
  "public-copy",
  "draft",
  "copy",
  "claim",
  "card",
  "brief",
  "prompt",
  "README.md",
  "index.html",
  "service-playbook.md",
  "mission-brief.md",
  "agent-brief.md",
  "proof-pack.md",
  "claim-room.md",
];

const HARD_PATTERNS = [
  { id: "price-prediction", re: /\b(100x|moon|mooning|price target|target price|guaranteed upside|next\s+\d+x)\b/i },
  { id: "trade-recommendation", re: /\b(buy now|sell now|ape in|accumulate before|load bags|dump it|pump it)\b/i },
  { id: "financial-advice", re: /\b(not financial advice|nfa|best investment|you should buy|you should sell|risk-free yield|guaranteed yield)\b/i },
  { id: "fund-movement-instruction", re: /\b(send funds|transfer funds|submit bankr|broadcast this|sign this transaction|claim now|swap now)\b/i },
  { id: "private-info", re: /\b(private key|seed phrase|wallet\.env|NET_PRIVATE_KEY|mnemonic)\b/i },
  { id: "market-manipulation", re: /\b(coordinated buy|insider|pump and dump|wash trade|fake volume)\b/i },
  { id: "placeholder-url", re: /\b(example\.com|TODO|TBD|<url>|your_key|0xYourWalletAddress)\b/i },
  { id: "shell-metachar", re: /[`\\!]/ },
  { id: "dash-char", re: /[—–]/ },
  { id: "numeric-only", re: /^\s*\d{8,}\s*$/ },
];

const SOFT_PATTERNS = [
  { id: "needs-local-evidence", re: /\b(verified|proven|complete|ready|safe|deployed|funded|bonded|live|published)\b/i },
  { id: "public-action-word", re: /\b(tweet|post|announce|share publicly|publish)\b/i },
  { id: "hype-language", re: /\b(unlock|revolutionary|unstoppable|alpha|massive|explosive)\b/i },
  { id: "onchain-action-reference", re: /\b(bond|fund|deploy|claim|transfer|swap|sign|broadcast)\b/i },
];

const BOUNDARIES = [
  "public-surface-review.mjs is offline and local-file only.",
  "It does not publish, call Twitter/X, call RPC/APIs, sign, broadcast, fund, bond, deploy, or transfer.",
  "PASS means ready for the next external content gate, not permission to post autonomously.",
  "BLOCK items must be rewritten and rechecked before any public surface uses them.",
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/public-surface-review.mjs --token <tokenId> [--goal public-profile|service|conversation|handoff|activation] [--out <dir>] [--json]
  node src/agent-tools/public-surface-review.mjs --tokens <id,id,...> [--goal <goal>] [--out <dir>] [--json]
  node src/agent-tools/public-surface-review.mjs --recent <N> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/public-surface-review.mjs --operator <0xWallet> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/public-surface-review.mjs --watchlist [--goal <goal>] [--limit N] [--out <dir>] [--json]

Builds an offline review room for generated public copy and claims. No RPC. No APIs.
No signing. No broadcasts. No social posts.`);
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

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function readText(file, maxBytes = 300000) {
  try {
    const stat = fs.statSync(file);
    if (stat.size > maxBytes) return "";
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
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
  if (opts.tokens) {
    const found = opts.tokens.map(t => rows.find(r => String(r.tokenId) === t) || fallbackRow(t));
    return { rows: found, selector: `tokens-${opts.tokens.join("-")}` };
  }
  if (opts.recent !== null) return { rows: rows.slice(0, opts.recent), selector: `recent-${opts.recent}` };
  if (opts.operator) return { rows: rows.filter(r => String(r.registeredBy || "").toLowerCase() === opts.operator).slice(0, opts.limit), selector: `operator-${opts.operator.slice(0, 8)}` };
  const wanted = new Set(loadWatchlistTokens());
  return { rows: rows.filter(r => wanted.has(String(r.tokenId))).slice(0, opts.limit), selector: "watchlist" };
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
    tagline: String(card?.tagline || row.tagline || "No local tagline"),
    hasCard: Boolean(card),
    missingFromCensus: Boolean(row.missingFromCensus),
  };
}

function walkFiles(dir, maxFiles = 4000) {
  const out = [];
  function walk(current) {
    if (out.length >= maxFiles) return;
    let entries = [];
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) out.push(full);
      if (out.length >= maxFiles) return;
    }
  }
  walk(dir);
  return out;
}

function fileLooksPublic(file) {
  const base = path.basename(file);
  const lower = file.toLowerCase();
  const ext = path.extname(base).toLowerCase();
  if (![".md", ".txt", ".html", ".json", ".jsonl", ".csv"].includes(ext)) return false;
  return TEXT_FILE_HINTS.some(h => lower.includes(h.toLowerCase()));
}

function tokenMatcher(token) {
  return new RegExp(`(^|[^0-9])${escapeRegex(token)}([^0-9]|$)`);
}

function collectCandidateFiles(agents) {
  const tokens = agents.map(a => a.tokenId);
  const tokenRes = tokens.map(tokenMatcher);
  const files = [];
  for (const root of SCAN_ROOTS) {
    const dir = path.join(DATA_DIR, root);
    if (!fs.existsSync(dir)) continue;
    for (const file of walkFiles(dir)) {
      if (!fileLooksPublic(file)) continue;
      const rel = path.relative(ROOT, file);
      if (tokenRes.some(re => re.test(rel))) files.push(file);
    }
  }
  return files.sort();
}

function extractSnippets(file, agents) {
  const text = readText(file);
  if (!text.trim()) return [];
  const rel = path.relative(ROOT, file);
  const ext = path.extname(file).toLowerCase();
  if (ext === ".json") return extractFromJson(text, rel, agents);
  if (ext === ".jsonl") return extractFromJsonl(text, rel, agents);
  if (ext === ".csv") return extractFromCsv(text, rel, agents);
  return extractFromText(text, rel, agents);
}

function extractFromJson(text, rel, agents) {
  const obj = JSON.parse(text);
  const snippets = [];
  function visit(value, keyPath) {
    if (typeof value === "string") {
      maybePush(snippets, rel, keyPath.join("."), value, agents);
    } else if (Array.isArray(value)) {
      value.forEach((v, i) => visit(v, [...keyPath, String(i)]));
    } else if (value && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) visit(v, [...keyPath, k]);
    }
  }
  visit(obj, []);
  return snippets;
}

function extractFromJsonl(text, rel, agents) {
  const snippets = [];
  text.split(/\r?\n/).forEach((line, idx) => {
    if (!line.trim()) return;
    try {
      const obj = JSON.parse(line);
      for (const [k, v] of Object.entries(obj)) if (typeof v === "string") maybePush(snippets, rel, `line-${idx + 1}.${k}`, v, agents);
    } catch {
      maybePush(snippets, rel, `line-${idx + 1}`, line, agents);
    }
  });
  return snippets;
}

function extractFromCsv(text, rel, agents) {
  const snippets = [];
  text.split(/\r?\n/).slice(0, 80).forEach((line, idx) => maybePush(snippets, rel, `row-${idx + 1}`, line, agents));
  return snippets;
}

function extractFromText(text, rel, agents) {
  const snippets = [];
  const blocks = text.split(/\n\s*\n/).map(b => b.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
  blocks.forEach((block, idx) => maybePush(snippets, rel, `block-${idx + 1}`, block, agents));
  return snippets;
}

function maybePush(snippets, source, location, raw, agents) {
  const text = cleanSnippet(raw);
  if (!text) return;
  if (text.length < 18) return;
  if (!isPublicCandidate(text)) return;
  const token = inferToken(text, source, agents);
  snippets.push({ id: hash(`${source}:${location}:${text}`).slice(0, 12), source, location, tokenId: token, text: text.slice(0, 500) });
}

function cleanSnippet(raw) {
  return String(raw)
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/\[[^\]]*\]\([^)]*\)/g, m => m.replace(/\(([^)]*)\)/, ""))
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isPublicCandidate(text) {
  const lower = text.toLowerCase();
  if (lower.includes("node src/agent-tools/")) return false;
  if (/^[-*]?\s*no\s+(private_key|net_private_key|private key|on-chain writes|rpc or api|signing|broadcasts?)/i.test(text)) return false;
  if (/^(usage|safe command|generated|created|file|tokenid|name|type|operator)[:\s]/i.test(text)) return false;
  return /\b(normie|agent|owner|operator|service|profile|claim|public|post|share|launch|conversation|handoff|ready|evidence|safe)\b/i.test(text);
}

function inferToken(text, source, agents) {
  for (const agent of agents) {
    if (new RegExp(`#?${escapeRegex(agent.tokenId)}\b`).test(text) || source.includes(agent.tokenId)) return agent.tokenId;
  }
  return null;
}

function reviewSnippet(snippet, agents, opts) {
  const hard = HARD_PATTERNS.filter(rule => rule.re.test(snippet.text)).map(rule => rule.id);
  const soft = SOFT_PATTERNS.filter(rule => rule.re.test(snippet.text)).map(rule => rule.id);
  const agent = agents.find(a => a.tokenId === snippet.tokenId) || null;
  const evidence = evidenceHints(snippet, agent, opts.goal);
  const missingEvidence = needsEvidence(snippet.text) && evidence.length === 0;
  const tooLongForTweet = snippet.text.length > 260;
  const status = hard.length ? "BLOCK" : (missingEvidence || tooLongForTweet || soft.includes("hype-language") ? "REVIEW" : "PASS");
  const actions = nextActions(status, hard, soft, missingEvidence, tooLongForTweet, snippet, agent);
  return { ...snippet, status, hard, soft, evidence, missingEvidence, tooLongForTweet, actions };
}

function needsEvidence(text) {
  return /\b(verified|proven|ready|deployed|funded|bonded|live|published|complete|holds|owns|registered|awakened)\b/i.test(text);
}

function evidenceHints(snippet, agent, goal) {
  const hints = [];
  if (agent?.hasCard) hints.push(`local agent card for #${agent.tokenId}`);
  if (agent && !agent.missingFromCensus) hints.push(`latest local census row for #${agent.tokenId}`);
  if (/\bclaim|evidence|verified|proof\b/i.test(snippet.text)) hints.push("attach proof-pack or claim-room receipt before posting");
  if (/\bservice|route|endpoint|tool\b/i.test(snippet.text)) hints.push("attach service-playbook or eval-pack receipt before launch copy");
  if (goal === "public-profile" && /\bprofile|share|public\b/i.test(snippet.text)) hints.push("share-card and proof-pack should agree before public profile use");
  return [...new Set(hints)];
}

function nextActions(status, hard, soft, missingEvidence, tooLong, snippet, agent) {
  if (status === "PASS") return ["Run the external Axiom content gate before posting this exact text."];
  const actions = [];
  if (hard.length) actions.push(`Rewrite to remove hard-blocked rules: ${hard.join(", ")}.`);
  if (missingEvidence) actions.push("Attach or generate local evidence before using readiness/live/verified claims.");
  if (tooLong) actions.push(`Trim from ${snippet.text.length} chars to 260 or less for an X-safe draft.`);
  if (soft.includes("hype-language")) actions.push("Replace hype verbs with concrete local capability language.");
  if (soft.includes("onchain-action-reference")) actions.push("Make clear this is a dry-run/local planning step, not an instruction to sign or move funds.");
  if (!agent && snippet.tokenId) actions.push(`Generate/cache local identity evidence for Normie #${snippet.tokenId}.`);
  return actions;
}

function summarize(reviews) {
  const counts = { PASS: 0, REVIEW: 0, BLOCK: 0 };
  for (const r of reviews) counts[r.status] += 1;
  const hardRules = {};
  for (const r of reviews) for (const h of r.hard) hardRules[h] = (hardRules[h] || 0) + 1;
  return { counts, hardRules, total: reviews.length };
}

function writeOutputs(opts, selector, agents, files, reviews, summary) {
  const slug = `${selector}-${opts.goal}-${stamp()}`;
  const outDir = path.join(opts.out, slug);
  fs.mkdirSync(outDir, { recursive: true });
  const manifest = {
    generatedAt: new Date().toISOString(),
    selector,
    goal: opts.goal,
    boundaries: BOUNDARIES,
    agents,
    filesScanned: files.map(f => path.relative(ROOT, f)),
    summary,
    reviews,
  };
  fs.writeFileSync(path.join(outDir, "public-surface-review.json"), JSON.stringify(manifest, null, 2) + "\n");
  fs.writeFileSync(path.join(outDir, "public-surface-review.md"), renderMarkdown(manifest));
  fs.writeFileSync(path.join(outDir, "review-queue.csv"), renderCsv(reviews));
  fs.writeFileSync(path.join(outDir, "rewrite-checklist.md"), renderChecklist(reviews));
  fs.writeFileSync(path.join(outDir, "index.html"), renderHtml(manifest));
  fs.writeFileSync(path.join(outDir, "safe-commands.sh"), renderCommands(agents, opts.goal), { mode: 0o644 });
  return { outDir, manifest };
}

function renderMarkdown(m) {
  const lines = [];
  lines.push(`# Normies public surface review`);
  lines.push("");
  lines.push(`Generated: ${m.generatedAt}`);
  lines.push(`Selector: ${m.selector}`);
  lines.push(`Goal: ${m.goal}`);
  lines.push("");
  lines.push(`Summary: ${m.summary.counts.PASS} pass, ${m.summary.counts.REVIEW} review, ${m.summary.counts.BLOCK} block across ${m.summary.total} snippets.`);
  lines.push("");
  lines.push("## Boundaries");
  for (const b of m.boundaries) lines.push(`- ${b}`);
  lines.push("");
  lines.push("## Agents");
  for (const a of m.agents) lines.push(`- #${a.tokenId} ${a.name} (${a.type}) operator ${shortAddr(a.operator)} card=${a.hasCard ? "yes" : "no"}`);
  lines.push("");
  lines.push("## Review queue");
  if (!m.reviews.length) lines.push("No generated public-copy snippets found yet. Generate share-card/proof-pack/service-playbook artifacts, then rerun this tool.");
  for (const r of m.reviews.slice(0, 80)) {
    lines.push(`### ${r.status} ${r.id} ${r.tokenId ? `#${r.tokenId}` : ""}`.trim());
    lines.push(`Source: ${r.source} :: ${r.location}`);
    if (r.hard.length) lines.push(`Hard blocks: ${r.hard.join(", ")}`);
    if (r.soft.length) lines.push(`Review flags: ${r.soft.join(", ")}`);
    if (r.evidence.length) lines.push(`Evidence hints: ${r.evidence.join("; ")}`);
    lines.push("");
    lines.push(`> ${r.text}`);
    lines.push("");
    lines.push("Next actions:");
    for (const a of r.actions) lines.push(`- ${a}`);
    lines.push("");
  }
  return lines.join("\n") + "\n";
}

function renderCsv(reviews) {
  const rows = [["status", "id", "tokenId", "source", "location", "hard", "soft", "chars", "text"]];
  for (const r of reviews) rows.push([r.status, r.id, r.tokenId || "", r.source, r.location, r.hard.join("|"), r.soft.join("|"), String(r.text.length), r.text]);
  return rows.map(row => row.map(csvEscape).join(",")).join("\n") + "\n";
}

function renderChecklist(reviews) {
  const blockers = reviews.filter(r => r.status !== "PASS");
  const lines = ["# Rewrite checklist", ""];
  if (!blockers.length) lines.push("All found snippets passed local hard checks. Run the external Axiom content gate before posting.");
  for (const r of blockers) {
    lines.push(`- [ ] ${r.status} ${r.id} ${r.source}`);
    for (const a of r.actions) lines.push(`  - ${a}`);
  }
  return lines.join("\n") + "\n";
}

function renderCommands(agents, goal) {
  const lines = ["#!/usr/bin/env bash", "set -euo pipefail", "", "# Safe local commands to generate evidence before public copy review. No RPC, no signing, no broadcasts."];
  for (const agent of agents) {
    lines.push(`node src/agent-tools/proof-pack.mjs --token ${agent.tokenId}`);
    lines.push(`node src/agent-tools/share-card.mjs --token ${agent.tokenId}`);
    if (goal === "service") lines.push(`node src/agent-tools/service-playbook.mjs --token ${agent.tokenId} --theme activation`);
    lines.push(`node src/agent-tools/public-surface-review.mjs --token ${agent.tokenId} --goal ${goal}`);
  }
  return lines.join("\n") + "\n";
}

function renderHtml(m) {
  const rows = m.reviews.map(r => `<tr class="${r.status.toLowerCase()}"><td>${esc(r.status)}</td><td>${esc(r.tokenId || "")}</td><td>${esc(r.source)}</td><td>${esc(r.hard.concat(r.soft).join(", "))}</td><td>${esc(r.text)}</td></tr>`).join("\n");
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Normies public surface review</title><style>
body{font-family:ui-sans-serif,system-ui;background:#111;color:#e8e1d4;margin:32px;line-height:1.45}a{color:#d6b36a}table{border-collapse:collapse;width:100%;font-size:14px}td,th{border:1px solid #333;padding:8px;vertical-align:top}.pass{background:#132016}.review{background:#26210f}.block{background:#2a1414}.muted{color:#9b9385}.card{border:1px solid #333;padding:16px;margin:16px 0;background:#171717}</style></head>
<body><h1>Normies public surface review</h1><p class="muted">${esc(m.generatedAt)} · ${esc(m.selector)} · ${esc(m.goal)}</p><div class="card"><strong>${m.summary.counts.PASS}</strong> pass · <strong>${m.summary.counts.REVIEW}</strong> review · <strong>${m.summary.counts.BLOCK}</strong> block · ${m.summary.total} snippets</div><h2>Boundaries</h2><ul>${m.boundaries.map(b => `<li>${esc(b)}</li>`).join("")}</ul><h2>Queue</h2><table><thead><tr><th>Status</th><th>Token</th><th>Source</th><th>Flags</th><th>Text</th></tr></thead><tbody>${rows}</tbody></table></body></html>\n`;
}

function csvEscape(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function hash(s) {
  return createHash("sha256").update(s).digest("hex");
}

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function shortAddr(addr) {
  return /^0x[a-fA-F0-9]{40}$/.test(String(addr)) ? `${addr.slice(0, 6)}...${addr.slice(-4)}` : String(addr || "unknown");
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }
  const latest = latestJson(CENSUS_DIR);
  if (!latest) throw new Error("No census snapshots found under data/census");
  const rows = censusRows(latest.data);
  const cards = loadCards();
  const selected = selectRows(opts, rows);
  const agents = selected.rows.map(row => normalizeAgent(row, cards.get(String(row.tokenId))));
  if (!agents.length) throw new Error("Selector matched no Normies");
  const files = collectCandidateFiles(agents);
  const snippets = files.flatMap(file => {
    try { return extractSnippets(file, agents); }
    catch { return []; }
  });
  const dedup = new Map();
  for (const s of snippets) if (!dedup.has(s.id)) dedup.set(s.id, s);
  const reviews = [...dedup.values()].map(s => reviewSnippet(s, agents, opts)).sort((a, b) => {
    const rank = { BLOCK: 0, REVIEW: 1, PASS: 2 };
    return rank[a.status] - rank[b.status] || a.source.localeCompare(b.source);
  });
  const summary = summarize(reviews);
  const { outDir, manifest } = writeOutputs(opts, selected.selector, agents, files, reviews, summary);
  if (opts.json) {
    console.log(JSON.stringify({ outDir: path.relative(ROOT, outDir), summary, filesScanned: files.length, reviews: reviews.length }, null, 2));
  } else {
    console.log(`Public surface review written to ${path.relative(ROOT, outDir)}`);
    console.log(`Summary: ${summary.counts.PASS} pass, ${summary.counts.REVIEW} review, ${summary.counts.BLOCK} block across ${summary.total} snippets.`);
    console.log(`Files scanned: ${files.length}`);
    if (summary.counts.BLOCK) console.log("Hard-blocked copy found. Open rewrite-checklist.md before posting.");
  }
  void manifest;
}

try { main(); }
catch (err) { console.error(`ERROR: ${err.message}`); process.exit(1); }
