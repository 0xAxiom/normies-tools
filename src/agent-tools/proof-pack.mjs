#!/usr/bin/env node
/**
 * proof-pack.mjs - Offline evidence pack builder for Normie owners and agents.
 *
 * Produces a public-claim-safe packet for one token, an operator fleet, recent
 * awakenings, or a watchlist. It gathers only local evidence from census
 * snapshots, cached agent cards, TBA census snapshots, watchlist data, and
 * generated artifacts. The result is a claim ledger, evidence checklist, public
 * copy drafts, safe next commands, Markdown, JSON, CSV, and HTML.
 *
 * No RPC. No APIs. No signing. No broadcasts. No secret reads.
 *
 * Usage:
 *   node src/agent-tools/proof-pack.mjs --token 7593
 *   node src/agent-tools/proof-pack.mjs --recent 4 --json
 *   node src/agent-tools/proof-pack.mjs --operator 0x... --limit 8
 *   node src/agent-tools/proof-pack.mjs --watchlist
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
const DEFAULT_OUT = path.join(DATA_DIR, "proof-packs");
const MAX_TOKEN = 9999;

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
  "activation-audits",
];

const SAFE_COMMANDS = {
  dossier: token => `node src/agent-tools/normie-dossier.mjs ${token}`,
  readiness: token => `node src/agent-tools/readiness-check.mjs ${token}`,
  shareCard: token => `node src/agent-tools/share-card.mjs --token ${token}`,
  claimRoom: token => `node src/agent-tools/claim-room.mjs --token ${token}`,
  dailyBrief: token => `node src/agent-tools/daily-brief.mjs --token ${token}`,
  auditLatest: () => "node src/agent-tools/activation-audit.mjs --latest",
  artifactIndex: token => `node src/agent-tools/artifact-index.mjs --token ${token}`,
};

const BANNED_PUBLIC_COPY = [
  { id: "price-prediction", pattern: /\b(100x|moon|price target|guaranteed yield|risk-free|can't lose)\b/i },
  { id: "trade-advice", pattern: /\b(buy now|sell now|ape in|accumulate before|financial advice|NFA)\b/i },
  { id: "hard-proof-overclaim", pattern: /\b(conscious|AGI|officially endorsed|guaranteed verified)\b/i },
  { id: "dash-glyph", pattern: /[—–]/ },
  { id: "shell-metachar", pattern: /[`\\!$]/ },
];

const BOUNDARIES = [
  "proof-pack.mjs reads local files only.",
  "It does not use RPC, APIs, keys, signing, broadcasts, transfers, swaps, claims, or live social actions.",
  "Public copy drafts are preparation surfaces. Run the external content gate before posting.",
  "Claims are labeled verified only when supported by local evidence read in this run.",
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/proof-pack.mjs --token <tokenId> [--out <dir>] [--json]
  node src/agent-tools/proof-pack.mjs --recent <N> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/proof-pack.mjs --operator <0xWallet> [--limit N] [--out <dir>] [--json]
  node src/agent-tools/proof-pack.mjs --watchlist [--limit N] [--out <dir>] [--json]

Builds an offline proof packet for safe public claims and agent handoff. No RPC.
No API calls. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, recent: null, operator: null, watchlist: false, limit: 10, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--token") opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === "--recent") opts.recent = parsePositiveInt(requireValue(argv, ++i, a), "--recent", 100);
    else if (a === "--operator") opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === "--watchlist") opts.watchlist = true;
    else if (a === "--limit") opts.limit = parsePositiveInt(requireValue(argv, ++i, a), "--limit", 250);
    else if (a === "--out") opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, opts.recent !== null, Boolean(opts.operator), opts.watchlist].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error("Choose exactly one selector: --token, --recent, --operator, or --watchlist");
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

function readText(file, maxBytes = 350000) {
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
    .filter(f => f.endsWith(".json"))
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
  const sorted = rows.filter(r => r.tokenId !== undefined && r.tokenId !== null).sort((a, b) => Number(b.agentId || 0) - Number(a.agentId || 0));
  if (opts.token) {
    const found = sorted.find(r => String(r.tokenId) === opts.token);
    if (!found) throw new Error(`Token ${opts.token} not found in latest census snapshot`);
    return [found];
  }
  if (opts.operator) {
    const matches = sorted.filter(r => (r.registeredBy || "").toLowerCase() === opts.operator).slice(0, opts.limit);
    if (!matches.length) throw new Error(`No latest census agents found for operator ${opts.operator}`);
    return matches;
  }
  if (opts.watchlist) {
    const wanted = new Set(loadWatchlistTokens());
    if (!wanted.size) throw new Error(`Watchlist is empty or missing: ${WATCHLIST_FILE}`);
    const matches = sorted.filter(r => wanted.has(String(r.tokenId))).slice(0, opts.limit);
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

function shortAddress(addr) {
  const s = String(addr || "");
  return /^0x[a-fA-F0-9]{40}$/.test(s) ? `${s.slice(0, 6)}...${s.slice(-4)}` : s || "unknown";
}

function slugify(v) {
  return String(v || "pack").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120) || "pack";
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

function sha256(v) {
  return createHash("sha256").update(v).digest("hex");
}

function walkFiles(dir) {
  const out = [];
  function walk(current) {
    for (const ent of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) walk(full);
      else out.push(full);
    }
  }
  if (fs.existsSync(dir)) walk(dir);
  return out;
}

function findArtifactCoverage(tokens) {
  const wanted = new Set(tokens.map(String));
  const byToken = new Map(tokens.map(t => [String(t), []]));
  for (const kind of ARTIFACT_KINDS) {
    const root = path.join(DATA_DIR, kind);
    if (!fs.existsSync(root)) continue;
    const files = walkFiles(root).filter(f => f.endsWith(".json") || f.endsWith(".md") || f.endsWith(".html") || f.endsWith(".csv") || f.endsWith(".txt") || f.endsWith(".sh"));
    for (const file of files) {
      const rel = path.relative(ROOT, file).replaceAll(path.sep, "/");
      const text = readText(file, 180000);
      for (const token of wanted) {
        if (rel.includes(token) || new RegExp(`\\b${token}\\b`).test(text)) {
          byToken.get(token).push({ kind, file: rel });
        }
      }
    }
  }
  for (const [token, entries] of byToken) {
    const seen = new Set();
    byToken.set(token, entries.filter(e => {
      const key = `${e.kind}:${e.file}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 40));
  }
  return byToken;
}

function cardName(card, row) {
  return clean(card?.name || card?.agent?.name || row.name || `Normie ${row.tokenId}`, 80);
}

function traitSummary(card, row) {
  const parts = [];
  const type = card?.type || card?.agent?.type || row.type;
  const tagline = card?.tagline || card?.agent?.tagline;
  const backstory = card?.backstory || card?.agent?.backstory || card?.systemPrompt;
  if (type) parts.push(`type ${clean(type, 40)}`);
  if (tagline) parts.push(clean(tagline, 100));
  else if (backstory) parts.push(clean(backstory, 100));
  return parts.join("; ") || "persona evidence not cached";
}

function localPathEvidence(file) {
  return file ? path.relative(ROOT, file).replaceAll(path.sep, "/") : "missing";
}

function buildClaimRows(rows, cards, tba, artifacts) {
  const claims = [];
  for (const row of rows) {
    const token = String(row.tokenId);
    const card = cards.get(token);
    const tbaRow = tba.byToken.get(token);
    const coverage = artifacts.get(token) || [];
    const name = cardName(card, row);
    claims.push({
      tokenId: token,
      claim: `${name} is an awakened Normie agent listed in the local census.`,
      status: "verified-local",
      evidence: "latest census snapshot",
      sourceFile: "census",
      publicSafe: true,
      note: `agentId ${row.agentId || "unknown"}; operator ${shortAddress(row.registeredBy)}`,
    });
    claims.push({
      tokenId: token,
      claim: `${name} has local identity/persona context available for handoff.`,
      status: card ? "verified-local" : "missing-evidence",
      evidence: card ? `agent card ${token}.json` : "no cached card found",
      sourceFile: card ? `data/agent-cards/${token}.json` : "missing",
      publicSafe: Boolean(card),
      note: traitSummary(card, row),
    });
    claims.push({
      tokenId: token,
      claim: `${name} has TBA deployment and funding evidence in the latest local TBA census.`,
      status: tbaRow ? "verified-local" : "missing-evidence",
      evidence: tbaRow ? `TBA census ${tba.file}` : "no local TBA census row found",
      sourceFile: tbaRow ? `data/tba-census/${tba.file}` : "missing",
      publicSafe: Boolean(tbaRow),
      note: tbaRow ? summarizeTba(tbaRow) : "run tba-census or readiness-check before claiming wallet state",
    });
    claims.push({
      tokenId: token,
      claim: `${name} has prior generated owner/agent artifacts in this repo.`,
      status: coverage.length ? "verified-local" : "missing-evidence",
      evidence: `${coverage.length} local artifact references`,
      sourceFile: coverage[0]?.file || "missing",
      publicSafe: coverage.length > 0,
      note: coverage.slice(0, 4).map(e => e.kind).join(", ") || "generate owner-kit, share-card, or claim-room next",
    });
  }
  return claims;
}

function summarizeTba(row) {
  const bits = [];
  const l1 = row.l1Deployed ?? row.mainnetDeployed ?? row.ethereumDeployed;
  const base = row.baseDeployed ?? row.l2Deployed;
  const toolPass = row.toolPassBonded ?? row.toolPassHeld ?? row.hasToolPass;
  if (l1 !== undefined) bits.push(`L1 deployed: ${Boolean(l1)}`);
  if (base !== undefined) bits.push(`Base deployed: ${Boolean(base)}`);
  if (toolPass !== undefined) bits.push(`Tool Pass: ${Boolean(toolPass)}`);
  if (row.tba) bits.push(`TBA ${shortAddress(row.tba)}`);
  return bits.join("; ") || "TBA row present; inspect JSON for exact fields";
}

function publicCopyFor(row, cards, claims) {
  const token = String(row.tokenId);
  const card = cards.get(token);
  const name = cardName(card, row);
  const verified = claims.filter(c => c.tokenId === token && c.status === "verified-local").length;
  const missing = claims.filter(c => c.tokenId === token && c.status !== "verified-local").length;
  const type = clean(card?.type || card?.agent?.type || row.type || "Normie", 40);
  const copy = `${name} is a ${type} Normie with ${verified} local evidence checks ready for owner review. ${missing} claims still need evidence before public use.`;
  const hazards = BANNED_PUBLIC_COPY.filter(rule => rule.pattern.test(copy)).map(rule => rule.id);
  return { tokenId: token, text: copy, length: copy.length, publicSafe: hazards.length === 0, hazards };
}

function buildTasks(rows, claims) {
  const tasks = [];
  for (const row of rows) {
    const token = String(row.tokenId);
    const missing = claims.filter(c => c.tokenId === token && c.status !== "verified-local");
    tasks.push({ tokenId: token, priority: missing.length ? "evidence-gap" : "publish-review", task: missing.length ? "Fill missing local evidence before making public claims." : "Review public copy draft through the external content gate.", command: missing.length ? SAFE_COMMANDS.claimRoom(token) : SAFE_COMMANDS.shareCard(token) });
    tasks.push({ tokenId: token, priority: "audit", task: "Re-run a local dossier and activation audit before any owner action.", command: `${SAFE_COMMANDS.dossier(token)} && ${SAFE_COMMANDS.auditLatest()}` });
  }
  return tasks;
}

function renderMarkdown(packet) {
  const lines = [];
  lines.push(`# Normies proof pack: ${packet.selector.label}`);
  lines.push("");
  lines.push(`Generated: ${packet.generatedAt}`);
  lines.push(`Receipt hash: ${packet.receiptHash}`);
  lines.push("");
  lines.push("## Boundary");
  for (const b of BOUNDARIES) lines.push(`- ${b}`);
  lines.push("");
  lines.push("## Selected Normies");
  for (const row of packet.normies) {
    lines.push(`- #${row.tokenId} ${row.name} | agentId ${row.agentId || "unknown"} | operator ${row.operator}`);
  }
  lines.push("");
  lines.push("## Claim ledger");
  lines.push("| Token | Status | Claim | Evidence | Note |");
  lines.push("|---|---|---|---|---|");
  for (const c of packet.claims) {
    lines.push(`| ${c.tokenId} | ${c.status} | ${clean(c.claim, 220)} | ${clean(c.evidence, 120)} | ${clean(c.note, 160)} |`);
  }
  lines.push("");
  lines.push("## Public copy drafts");
  lines.push("These are local drafts. Run the external content gate before posting.");
  for (const draft of packet.publicCopyDrafts) {
    lines.push(`- #${draft.tokenId} ${draft.publicSafe ? "SAFE-SHAPED" : "REVIEW"}: ${draft.text}`);
  }
  lines.push("");
  lines.push("## Evidence tasks");
  lines.push("| Token | Priority | Task | Safe command |");
  lines.push("|---|---|---|---|");
  for (const t of packet.tasks) lines.push(`| ${t.tokenId} | ${t.priority} | ${clean(t.task, 140)} | ${t.command} |`);
  lines.push("");
  lines.push("## Artifact coverage");
  for (const row of packet.normies) {
    lines.push(`### #${row.tokenId}`);
    const coverage = packet.artifactCoverage[row.tokenId] || [];
    if (!coverage.length) lines.push("- No local artifacts found for this token.");
    for (const item of coverage.slice(0, 15)) lines.push(`- ${item.kind}: ${item.file}`);
  }
  lines.push("");
  return lines.join("\n");
}

function renderHtml(packet) {
  const claims = packet.claims.map(c => `<tr><td>${esc(c.tokenId)}</td><td>${esc(c.status)}</td><td>${esc(c.claim)}</td><td>${esc(c.evidence)}</td><td>${esc(c.note)}</td></tr>`).join("\n");
  const drafts = packet.publicCopyDrafts.map(d => `<li><strong>#${esc(d.tokenId)}</strong> ${esc(d.text)} <span>${d.publicSafe ? "safe-shaped" : esc(d.hazards.join(", "))}</span></li>`).join("\n");
  const tasks = packet.tasks.map(t => `<tr><td>${esc(t.tokenId)}</td><td>${esc(t.priority)}</td><td>${esc(t.task)}</td><td><code>${esc(t.command)}</code></td></tr>`).join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Normies proof pack ${esc(packet.selector.label)}</title>
<style>body{font-family:ui-sans-serif,system-ui;background:#111;color:#eee;margin:2rem;line-height:1.45}main{max-width:1100px;margin:auto}table{border-collapse:collapse;width:100%;margin:1rem 0}td,th{border:1px solid #333;padding:.5rem;vertical-align:top}th{background:#1d1d1d}code{color:#d8d0aa}.card{border:1px solid #333;background:#181818;padding:1rem;margin:1rem 0}a{color:#b8c7ff}.muted{color:#aaa}</style></head>
<body><main><h1>Normies proof pack: ${esc(packet.selector.label)}</h1>
<p class="muted">Generated ${esc(packet.generatedAt)} | ${esc(packet.receiptHash)}</p>
<div class="card"><h2>Boundary</h2><ul>${BOUNDARIES.map(b => `<li>${esc(b)}</li>`).join("")}</ul></div>
<h2>Claim ledger</h2><table><thead><tr><th>Token</th><th>Status</th><th>Claim</th><th>Evidence</th><th>Note</th></tr></thead><tbody>${claims}</tbody></table>
<h2>Public copy drafts</h2><ul>${drafts}</ul>
<h2>Safe tasks</h2><table><thead><tr><th>Token</th><th>Priority</th><th>Task</th><th>Command</th></tr></thead><tbody>${tasks}</tbody></table>
</main></body></html>`;
}

function writePacket(packet, outDir) {
  const dir = path.join(outDir, `${packet.selector.slug}-${packet.generatedAt.replace(/[:.]/g, "-")}`);
  fs.mkdirSync(dir, { recursive: true });
  const md = renderMarkdown(packet);
  const csvRows = ["tokenId,status,publicSafe,claim,evidence,note", ...packet.claims.map(c => [c.tokenId, c.status, c.publicSafe, c.claim, c.evidence, c.note].map(csv).join(","))].join("\n") + "\n";
  const tasksCsv = ["tokenId,priority,task,command", ...packet.tasks.map(t => [t.tokenId, t.priority, t.task, t.command].map(csv).join(","))].join("\n") + "\n";
  const safeCommands = packet.tasks.map(t => `# ${t.priority} #${t.tokenId}: ${t.task}\n${t.command}\n`).join("\n");
  const jsonPath = path.join(dir, "proof-pack.json");
  fs.writeFileSync(path.join(dir, "proof-pack.md"), md);
  fs.writeFileSync(jsonPath, JSON.stringify(packet, null, 2) + "\n");
  fs.writeFileSync(path.join(dir, "claim-ledger.csv"), csvRows);
  fs.writeFileSync(path.join(dir, "safe-commands.sh"), safeCommands);
  fs.writeFileSync(path.join(dir, "tasks.csv"), tasksCsv);
  fs.writeFileSync(path.join(dir, "public-copy-drafts.md"), packet.publicCopyDrafts.map(d => `#${d.tokenId}: ${d.text}`).join("\n\n") + "\n");
  fs.writeFileSync(path.join(dir, "index.html"), renderHtml(packet));
  return { dir, jsonPath };
}

function buildPacket(opts) {
  const latest = latestJsonFiles(CENSUS_DIR, 1)[0];
  if (!latest) throw new Error(`No census snapshot found in ${CENSUS_DIR}`);
  const rows = selectRows(censusRows(latest.data), opts);
  const cards = loadCards();
  const tba = loadTbaMap();
  const coverage = findArtifactCoverage(rows.map(r => r.tokenId));
  const claims = buildClaimRows(rows, cards, tba, coverage);
  const publicCopyDrafts = rows.map(row => publicCopyFor(row, cards, claims));
  const artifactCoverage = Object.fromEntries([...coverage.entries()]);
  const normies = rows.map(row => ({
    tokenId: String(row.tokenId),
    agentId: String(row.agentId || ""),
    name: cardName(cards.get(String(row.tokenId)), row),
    type: clean(cards.get(String(row.tokenId))?.type || row.type || "unknown", 60),
    operator: shortAddress(row.registeredBy),
    registeredBy: row.registeredBy || null,
    censusFile: latest.file,
  }));
  const basePacket = {
    tool: "proof-pack.mjs",
    generatedAt: new Date().toISOString(),
    selector: { label: selectorLabel(opts), slug: selectorSlug(opts) },
    boundaries: BOUNDARIES,
    evidenceSources: {
      census: localPathEvidence(latest.path),
      tbaCensus: tba.file ? `data/tba-census/${tba.file}` : null,
      agentCardsDir: localPathEvidence(CARDS_DIR),
      artifactsScanned: ARTIFACT_KINDS,
    },
    normies,
    claims,
    publicCopyDrafts,
    tasks: buildTasks(rows, claims),
    artifactCoverage,
  };
  const hashInput = JSON.stringify({ selector: basePacket.selector, normies, claims, publicCopyDrafts, tasks: basePacket.tasks });
  basePacket.receiptHash = sha256(hashInput).slice(0, 16);
  return basePacket;
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const packet = buildPacket(opts);
    const written = writePacket(packet, opts.out);
    if (opts.json) {
      console.log(JSON.stringify({ ok: true, outDir: path.relative(ROOT, written.dir).replaceAll(path.sep, "/"), receiptHash: packet.receiptHash, selected: packet.normies.length, claims: packet.claims.length, missingClaims: packet.claims.filter(c => c.status !== "verified-local").length }, null, 2));
    } else {
      console.log(`Proof pack written: ${path.relative(ROOT, written.dir).replaceAll(path.sep, "/")}`);
      console.log(`Selected Normies: ${packet.normies.length}`);
      console.log(`Claims: ${packet.claims.length} (${packet.claims.filter(c => c.status !== "verified-local").length} missing evidence)`);
      console.log(`Receipt hash: ${packet.receiptHash}`);
      console.log(`Open: ${path.relative(ROOT, path.join(written.dir, "index.html")).replaceAll(path.sep, "/")}`);
    }
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}

main();
