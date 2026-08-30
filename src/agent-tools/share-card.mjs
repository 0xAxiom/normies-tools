#!/usr/bin/env node
/**
 * share-card.mjs - Offline public-safe share cards for Normie agents.
 *
 * Builds a portable share packet from local census snapshots and cached agent
 * cards. The packet gives owners/builders a safe first public profile surface:
 * Markdown, HTML gallery, per-agent JSON, alt text, and short post drafts.
 *
 * No RPC. No API calls. No signing. No broadcasts. No private-key reads.
 *
 * Usage:
 *   node src/agent-tools/share-card.mjs --token 7593
 *   node src/agent-tools/share-card.mjs --recent 5 --json
 *   node src/agent-tools/share-card.mjs --operator 0xYourWallet --limit 8
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const CENSUS_DIR = path.join(ROOT, "data", "census");
const CARDS_DIR = path.join(ROOT, "data", "agent-cards");
const DEFAULT_OUT = path.join(ROOT, "data", "share-cards");

const PUBLIC_BLOCK_PATTERNS = [
  { id: "price-prediction", pattern: /\b(100x|moon|price target|guaranteed yield|risk-free|can't lose)\b/i },
  { id: "trade-advice", pattern: /\b(buy now|sell now|ape in|accumulate before|financial advice|NFA)\b/i },
  { id: "funds-instruction", pattern: /\b(send funds|transfer now|claim now|swap now|bond now|sign this|broadcast)\b/i },
  { id: "private-info", pattern: /\b(private key|seed phrase|wallet\.env|NET_PRIVATE_KEY|mnemonic)\b/i },
  { id: "dash-glyph", pattern: /[—–]/ },
  { id: "shell-meta", pattern: /[`\\!$]/ },
  { id: "placeholder-url", pattern: /\b(example\.com|TODO|<url>)\b/i },
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/share-card.mjs --token <id> [--out <dir>] [--json]
  node src/agent-tools/share-card.mjs --recent <N> [--out <dir>] [--json]
  node src/agent-tools/share-card.mjs --operator <0xWallet> [--limit N] [--out <dir>] [--json]

Generates public-safe Normie share cards from local snapshots: HTML gallery,
Markdown packet, JSON receipts, alt text, and post drafts. No RPC. No API calls.
No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, recent: null, operator: null, limit: 8, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--token") opts.token = String(parsePositiveInt(requireValue(argv, ++i, a), "--token", 10000));
    else if (a === "--recent") opts.recent = parsePositiveInt(requireValue(argv, ++i, a), "--recent", 50);
    else if (a === "--operator") opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === "--limit") opts.limit = parsePositiveInt(requireValue(argv, ++i, a), "--limit", 100);
    else if (a === "--out") opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [Boolean(opts.token), opts.recent !== null, Boolean(opts.operator)].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error("Choose exactly one selector: --token, --recent, or --operator");
  if (opts.operator && !/^0x[a-f0-9]{40}$/.test(opts.operator)) throw new Error("--operator must be a full EVM address");
  return opts;
}

function requireValue(argv, idx, flag) {
  const v = argv[idx];
  if (!v || v.startsWith("--")) throw new Error(`${flag} requires a value`);
  return v;
}

function parsePositiveInt(v, label, max) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`);
  return n;
}

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function latestJson(dir, label) {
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
    if (!card) continue;
    cards.set(String(card.tokenId ?? file.replace(/\.json$/, "")), card);
  }
  return cards;
}

function censusRows(snapshot) {
  const rows = snapshot?.agents || snapshot?.tokens || snapshot?.results || [];
  if (!Array.isArray(rows) || !rows.length) throw new Error("Latest census snapshot has no agents array");
  return rows;
}

function selectRows(rows, opts) {
  const sorted = rows.filter(r => r.tokenId).sort((a, b) => Number(b.agentId || 0) - Number(a.agentId || 0));
  if (opts.token) {
    const found = sorted.find(r => String(r.tokenId) === opts.token);
    if (!found) throw new Error(`Token ${opts.token} not found in latest census snapshot`);
    return [found];
  }
  if (opts.operator) return sorted.filter(r => (r.registeredBy || "").toLowerCase() === opts.operator).slice(0, opts.limit);
  return sorted.slice(0, opts.recent);
}

function selectorSlug(opts) {
  if (opts.token) return `token-${opts.token}`;
  if (opts.operator) return `operator-${opts.operator.slice(2, 10)}`;
  return `recent-${opts.recent}`;
}

function timestampSlug() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function normalizeTime(v) {
  if (!v) return "unknown";
  if (/^\d+$/.test(String(v))) return new Date(Number(v) * 1000).toISOString();
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
}

function cleanOneLine(v, max = 180) {
  return String(v || "")
    .replace(/[—–]/g, "-")
    .replace(/[`\\!$]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

function traitList(card) {
  const attrs = card?.traits?.attributes || card?.attributes || {};
  return Object.entries(attrs)
    .filter(([, v]) => v !== null && v !== undefined && String(v).trim())
    .map(([k, v]) => `${k}: ${cleanOneLine(v, 60)}`)
    .slice(0, 8);
}

function profile(row, card) {
  const tokenId = String(row.tokenId || card?.tokenId);
  const name = cleanOneLine(row.name || card?.name || `Normie ${tokenId}`, 80);
  const type = cleanOneLine(row.type || card?.type || card?.traits?.attributes?.Type || "unknown", 40);
  const tagline = cleanOneLine(card?.tagline || fallbackTagline(type), 120);
  const traits = traitList(card);
  const registeredAt = normalizeTime(row.registeredAt || card?.registeredAt);
  const operator = (row.registeredBy || card?.registeredBy || "unknown").toLowerCase();
  const copy = buildPublicCopy({ tokenId, name, type, tagline, hasCard: Boolean(card), traits });
  return {
    tokenId,
    agentId: String(row.agentId || card?.agentId || ""),
    name,
    type,
    tagline,
    operator,
    registeredAt,
    txHash: row.txHash || card?.txHash || null,
    hasCachedAgentCard: Boolean(card),
    traits,
    safeAltText: buildAltText({ tokenId, name, type, traits }),
    publicCopy: copy,
    safety: auditPublicCopy(copy),
  };
}

function fallbackTagline(type) {
  if (!type || type === "unknown") return "Awakened Normie with local census evidence";
  return `Awakened ${type} Normie with local census evidence`;
}

function buildAltText(p) {
  const traitBits = p.traits.length ? ` Traits: ${p.traits.slice(0, 4).join("; ")}.` : " Traits are not cached locally yet.";
  return cleanOneLine(`Normie ${p.tokenId}, ${p.name}, is an awakened ${p.type} agent.${traitBits}`, 240);
}

function buildPublicCopy(p) {
  const evidence = p.hasCard ? "cached persona card" : "local census row";
  const traitHint = p.traits.length ? ` Traits checked: ${p.traits.slice(0, 3).join(", ")}.` : " Profile needs a persona cache before deeper voice claims.";
  return cleanOneLine(`Meet Normie ${p.tokenId}: ${p.name}, an awakened ${p.type} agent. ${p.tagline}. Evidence: ${evidence}.${traitHint} Safe next step: open the local owner kit before any wallet action.`, 270);
}

function auditPublicCopy(text) {
  const findings = PUBLIC_BLOCK_PATTERNS.filter(rule => rule.pattern.test(text)).map(rule => rule.id);
  return { passed: findings.length === 0, findings };
}

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

function writeFile(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function renderAgentMarkdown(p) {
  return `# Share card: ${p.name} (#${p.tokenId})

${p.publicCopy}

## Safe facts

- Token: ${p.tokenId}
- Agent ID: ${p.agentId || "unknown"}
- Type: ${p.type}
- Registered at: ${p.registeredAt}
- Operator: ${p.operator}
- Local persona card cached: ${p.hasCachedAgentCard ? "yes" : "no"}

## Alt text

${p.safeAltText}

## Traits from cached card

${p.traits.length ? p.traits.map(t => `- ${t}`).join("\n") : "- No cached trait card found. Run `python3 src/agent-tools/profile.py " + p.tokenId + "` before making deeper persona claims."}

## Safe next commands

- node src/agent-tools/owner-kit.mjs --token ${p.tokenId}
- node src/agent-tools/agent-brief.mjs ${p.tokenId}
- node src/agent-tools/claim-room.mjs --token ${p.tokenId}

Safety boundary: this packet is public-copy planning only. It does not sign, broadcast, transfer, fund, bond, swap, claim, or read secrets.
`;
}

function renderAgentHtml(p) {
  const traits = p.traits.length ? p.traits.map(t => `<li>${escapeHtml(t)}</li>`).join("\n") : "<li>No cached trait card found.</li>";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(p.name)} #${escapeHtml(p.tokenId)} share card</title>
  <style>
    :root { color-scheme: dark; --bg:#101112; --panel:#181a1c; --ink:#e5e1d8; --muted:#9d998f; --line:#2b2e31; --accent:#c7b98b; }
    body { margin:0; background:var(--bg); color:var(--ink); font:16px/1.5 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    main { max-width:860px; margin:0 auto; padding:40px 20px; }
    .card { border:1px solid var(--line); background:var(--panel); padding:24px; border-radius:18px; }
    .eyebrow { color:var(--accent); text-transform:uppercase; letter-spacing:.14em; font-size:12px; }
    h1 { margin:.25rem 0 0; font-size:42px; line-height:1; }
    p.copy { font-size:19px; color:var(--ink); }
    dl { display:grid; grid-template-columns:140px 1fr; gap:10px 16px; }
    dt { color:var(--muted); } dd { margin:0; overflow-wrap:anywhere; }
    li { margin:.35rem 0; }
    code { background:#0b0c0d; padding:.15rem .35rem; border-radius:6px; }
    footer { color:var(--muted); margin-top:20px; font-size:13px; }
  </style>
</head>
<body>
<main>
  <article class="card">
    <div class="eyebrow">Normies share card</div>
    <h1>${escapeHtml(p.name)} <span style="color:var(--muted)">#${escapeHtml(p.tokenId)}</span></h1>
    <p class="copy">${escapeHtml(p.publicCopy)}</p>
    <dl>
      <dt>Agent ID</dt><dd>${escapeHtml(p.agentId || "unknown")}</dd>
      <dt>Type</dt><dd>${escapeHtml(p.type)}</dd>
      <dt>Registered</dt><dd>${escapeHtml(p.registeredAt)}</dd>
      <dt>Operator</dt><dd>${escapeHtml(p.operator)}</dd>
      <dt>Persona cache</dt><dd>${p.hasCachedAgentCard ? "yes" : "no"}</dd>
    </dl>
    <h2>Alt text</h2>
    <p>${escapeHtml(p.safeAltText)}</p>
    <h2>Traits</h2>
    <ul>${traits}</ul>
    <h2>Safe next commands</h2>
    <ul>
      <li><code>node src/agent-tools/owner-kit.mjs --token ${escapeHtml(p.tokenId)}</code></li>
      <li><code>node src/agent-tools/agent-brief.mjs ${escapeHtml(p.tokenId)}</code></li>
      <li><code>node src/agent-tools/claim-room.mjs --token ${escapeHtml(p.tokenId)}</code></li>
    </ul>
  </article>
  <footer>No signing, broadcasts, token movement, live flags, API calls, RPC calls, or secret reads.</footer>
</main>
</body>
</html>
`;
}

function renderIndex(profiles, manifest) {
  const cards = profiles.map(p => `<section class="card"><h2>${escapeHtml(p.name)} #${escapeHtml(p.tokenId)}</h2><p>${escapeHtml(p.publicCopy)}</p><a href="${escapeHtml(p.tokenId)}/index.html">Open card</a></section>`).join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Normies share cards</title><style>
body{margin:0;background:#101112;color:#e5e1d8;font:16px/1.5 ui-sans-serif,system-ui;padding:32px}main{max-width:980px;margin:auto}.card{border:1px solid #2b2e31;background:#181a1c;border-radius:16px;padding:18px;margin:14px 0}a{color:#c7b98b}p{color:#d7d0c2}.meta{color:#9d998f}</style></head><body><main>
<h1>Normies share cards</h1>
<p class="meta">Generated ${escapeHtml(manifest.generatedAt)} from ${escapeHtml(manifest.sources.census)}. Local-only public-copy planning packet.</p>
${cards}
</main></body></html>
`;
}

function renderMarkdownIndex(profiles, manifest) {
  return `# Normies share cards

Generated: ${manifest.generatedAt}
Source census: ${manifest.sources.census}
Cached cards used: ${manifest.cachedCardsUsed}/${manifest.count}

${profiles.map(p => `## ${p.name} (#${p.tokenId})\n\n${p.publicCopy}\n\n- Card: ${p.tokenId}/index.html\n- Markdown: ${p.tokenId}/share-card.md\n- JSON: ${p.tokenId}/share-card.json\n- Safety gate: ${p.safety.passed ? "pass" : `fail (${p.safety.findings.join(", ")})`}\n`).join("\n")}
Safety boundary: no RPC, API calls, signing, broadcasts, token transfers, Tool Pass bonding, funding, swaps, claims, or secret reads.
`;
}

function escapeHtml(v) {
  return String(v ?? "").replace(/[&<>"]/g, ch => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[ch]));
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }

  const census = latestJson(CENSUS_DIR, "census");
  const rows = censusRows(census.data);
  const cards = loadCards();
  const selected = selectRows(rows, opts);
  if (!selected.length) throw new Error("Selector matched zero Normies");

  const profiles = selected.map(row => profile(row, cards.get(String(row.tokenId)) || null));
  const blocked = profiles.filter(p => !p.safety.passed);
  if (blocked.length) {
    throw new Error(`Generated public copy failed safety audit for tokens: ${blocked.map(p => `${p.tokenId}:${p.safety.findings.join("+")}`).join(", ")}`);
  }

  const outDir = path.join(opts.out, `${selectorSlug(opts)}-${timestampSlug()}`);
  const manifest = {
    tool: "share-card.mjs",
    generatedAt: new Date().toISOString(),
    selector: opts.token ? { token: opts.token } : opts.operator ? { operator: opts.operator, limit: opts.limit } : { recent: opts.recent },
    count: profiles.length,
    cachedCardsUsed: profiles.filter(p => p.hasCachedAgentCard).length,
    sources: { census: path.relative(ROOT, path.join(CENSUS_DIR, census.file)).replaceAll(path.sep, "/"), agentCards: path.relative(ROOT, CARDS_DIR).replaceAll(path.sep, "/") },
    safety: { publicCopyAudit: "passed", blockedPatterns: PUBLIC_BLOCK_PATTERNS.map(p => p.id), noRpc: true, noApi: true, noSigning: true, noBroadcasts: true, noSecrets: true },
    outputs: [],
  };

  for (const p of profiles) {
    const dir = path.join(outDir, p.tokenId);
    const json = JSON.stringify(p, null, 2) + "\n";
    const md = renderAgentMarkdown(p);
    const html = renderAgentHtml(p);
    writeFile(path.join(dir, "share-card.json"), json);
    writeFile(path.join(dir, "share-card.md"), md);
    writeFile(path.join(dir, "public-copy.txt"), p.publicCopy + "\n");
    writeFile(path.join(dir, "alt-text.txt"), p.safeAltText + "\n");
    writeFile(path.join(dir, "index.html"), html);
    manifest.outputs.push({ tokenId: p.tokenId, files: ["share-card.json", "share-card.md", "public-copy.txt", "alt-text.txt", "index.html"], copyHash: sha256(p.publicCopy) });
  }

  writeFile(path.join(outDir, "index.html"), renderIndex(profiles, manifest));
  writeFile(path.join(outDir, "share-cards.md"), renderMarkdownIndex(profiles, manifest));
  manifest.outputs.push({ kind: "gallery", files: ["index.html", "share-cards.md", "manifest.json"] });
  writeFile(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

  const summary = {
    outDir: path.relative(ROOT, outDir).replaceAll(path.sep, "/"),
    count: profiles.length,
    cachedCardsUsed: manifest.cachedCardsUsed,
    sourceCensus: manifest.sources.census,
    firstCard: `${path.relative(ROOT, outDir).replaceAll(path.sep, "/")}/${profiles[0].tokenId}/index.html`,
    safety: manifest.safety.publicCopyAudit,
  };

  if (opts.json) console.log(JSON.stringify(summary, null, 2));
  else {
    console.log(`Generated ${summary.count} Normies share card(s)`);
    console.log(`Output: ${summary.outDir}`);
    console.log(`First card: ${summary.firstCard}`);
    console.log(`Safety: ${summary.safety}; no RPC/API/signing/broadcasts/secrets`);
  }
}

try {
  main();
} catch (err) {
  console.error(`ERROR: ${err.message}`);
  process.exit(1);
}
