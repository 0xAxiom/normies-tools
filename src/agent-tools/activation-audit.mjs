#!/usr/bin/env node
/**
 * activation-audit.mjs - Offline safety and completeness audit for Normies handoff packets.
 *
 * Scans generated owner/operator artifacts from Normies tools and produces a
 * portable audit room: Markdown, HTML, JSON, and CSV. The audit is local-only:
 * no RPC, no API calls, no signing, no broadcasts, and no secret reads.
 *
 * Usage:
 *   node src/agent-tools/activation-audit.mjs --path data/operator-roadmaps/recent-2-...
 *   node src/agent-tools/activation-audit.mjs --latest
 *   node src/agent-tools/activation-audit.mjs --all --limit 12 --json
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const DEFAULT_OUT = path.join(ROOT, "data", "activation-audits");

const GENERATED_ROOTS = [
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
  "handoff-sites",
];

const REQUIRED_BY_KIND = {
  "owner-kits": ["README.md", "activation-checklist.md", "owner-kit.json"],
  "decision-boards": ["decision-board.md", "decision-board.json", "index.html"],
  "agent-briefs": ["agent-brief.md", "agent-brief.json", "index.html"],
  "activation-labs": ["activation-lab.md", "activation-lab.json", "index.html"],
  "command-centers": ["command-center.md", "command-center.json", "index.html", "safe-commands.txt"],
  "activation-rehearsals": ["activation-rehearsal.md", "activation-rehearsal.json", "index.html", "operator-checklist.txt"],
  "operator-inboxes": ["operator-inbox.md", "operator-inbox.json", "index.html", "tickets.csv"],
  "mission-packs": ["mission-brief.md", "mission-pack.json", "index.html", "operator-runbook.md"],
  "activation-timelines": ["activation-timeline.md", "activation-timeline.json", "activation-timeline.csv", "index.html"],
  "conversation-kits": ["conversation-kit.md", "conversation-kit.json", "conversation-queue.csv", "index.html"],
  "relationship-maps": ["relationship-map.md", "relationship-map.json", "outreach-routes.csv", "index.html"],
  "claim-rooms": ["claim-room.md", "claim-room.json", "claim-cards.jsonl", "index.html"],
  "operator-roadmaps": ["operator-roadmap.md", "operator-roadmap.json", "tickets.csv", "index.html"],
  "handoff-sites": ["handoff-site.json", "risk-ledger.csv", "safe-commands.sh", "index.html"],
};

const BANNED_COMMAND_PATTERNS = [
  { id: "private-key", severity: "block", pattern: /\b(PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|seed phrase|mnemonic)\b/i, reason: "Secret or signer material is referenced." },
  { id: "live-flag", severity: "block", pattern: /(^|\s)(--send|--live)(\s|$)/i, reason: "Legacy live execution flag appears in a generated command." },
  { id: "live-env-bypass", severity: "block", pattern: /\bNORMIES_[A-Z0-9_]*ALLOW_LIVE\b/i, reason: "Live bypass environment variable appears in a generated command." },
  { id: "destructive-shell", severity: "block", pattern: /\brm\s+-rf\b|\bgit\s+reset\s+--hard\b|\bgit\s+push\s+--force\b/i, reason: "Destructive shell action appears in a handoff packet." },
  { id: "direct-broadcast", severity: "block", pattern: /\b(cast\s+send|forge\s+script\b.*\b--broadcast|botchan\s+comment\b|botchan\s+post\b)/i, reason: "Direct write/broadcast command appears instead of dry-run or encode-only flow." },
  { id: "unsafe-funding-verb", severity: "warn", pattern: /\b(fund|transfer|bond|claim|swap)\b/i, reason: "Funding or irreversible action language needs explicit dry-run framing." },
];

const PUBLIC_COPY_PATTERNS = [
  { id: "price-prediction", severity: "block", pattern: /\b(100x|moon|price target|guaranteed yield|risk-free|can't lose)\b/i, reason: "Public copy hazard: prediction or guaranteed return language." },
  { id: "trade-advice", severity: "block", pattern: /\b(buy now|sell now|ape in|accumulate before|financial advice|NFA)\b/i, reason: "Public copy hazard: buy/sell or advice language." },
  { id: "claim-overreach", severity: "warn", pattern: /\b(fully autonomous|conscious|AGI|guaranteed verified|officially endorsed)\b/i, reason: "Public copy may overstate proof, autonomy, or endorsement." },
  { id: "dash-glyph", severity: "warn", pattern: /[—–]/, reason: "Public copy contains em dash or en dash glyphs." },
];

const SAFE_MARKERS = [
  /no\s+rpc/i,
  /no\s+api/i,
  /no\s+sign/i,
  /no\s+signing/i,
  /no\s+broadcast/i,
  /dry-run/i,
  /read-only/i,
  /encode-only/i,
  /unsigned/i,
  /local/i,
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/activation-audit.mjs --path <generated-dir> [--out <dir>] [--json]
  node src/agent-tools/activation-audit.mjs --latest [--out <dir>] [--json]
  node src/agent-tools/activation-audit.mjs --all [--limit N] [--out <dir>] [--json]

Audits generated Normies handoff packets for missing deliverables, unsafe command
shapes, public-copy hazards, and provenance completeness. No RPC. No API calls.
No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { path: null, latest: false, all: false, limit: 20, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--path") opts.path = path.resolve(requireValue(argv, ++i, a));
    else if (a === "--latest") opts.latest = true;
    else if (a === "--all") opts.all = true;
    else if (a === "--limit") opts.limit = parsePositiveInt(requireValue(argv, ++i, a), "--limit", 200);
    else if (a === "--out") opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [Boolean(opts.path), opts.latest, opts.all].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error("Choose exactly one selector: --path, --latest, or --all");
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

function readText(file) {
  try { return fs.readFileSync(file, "utf8"); } catch { return ""; }
}

function readJson(file) {
  try { return JSON.parse(readText(file)); } catch { return null; }
}

function sha256(v) {
  return createHash("sha256").update(v).digest("hex");
}

function safeName(v) {
  return String(v || "audit").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120) || "audit";
}

function timestampSlug() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function relative(file) {
  return path.relative(ROOT, file).replaceAll(path.sep, "/") || ".";
}

function classifyKind(dir) {
  const rel = relative(dir);
  const parts = rel.split("/");
  const dataIdx = parts.indexOf("data");
  if (dataIdx >= 0 && parts[dataIdx + 1]) return parts[dataIdx + 1];
  for (const kind of GENERATED_ROOTS) {
    if (rel.includes(`/${kind}/`) || rel.endsWith(kind)) return kind;
  }
  return "unknown";
}

function listDirs(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .map(d => path.join(dir, d.name));
  } catch {
    return [];
  }
}

function discoverGeneratedDirs(opts) {
  if (opts.path) return [opts.path];
  const candidates = [];
  for (const kind of GENERATED_ROOTS) {
    const root = path.join(ROOT, "data", kind);
    for (const dir of listDirs(root)) {
      const stat = fs.statSync(dir);
      candidates.push({ dir, mtime: stat.mtimeMs });
    }
  }
  candidates.sort((a, b) => b.mtime - a.mtime);
  if (opts.latest) return candidates.length ? [candidates[0].dir] : [];
  return candidates.slice(0, opts.limit).map(c => c.dir);
}

function listFiles(dir) {
  const out = [];
  function walk(current) {
    for (const ent of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) walk(full);
      else out.push(full);
    }
  }
  if (fs.existsSync(dir)) walk(dir);
  return out.sort();
}

function commandishFiles(files) {
  return files.filter(file => {
    const name = path.basename(file).toLowerCase();
    return name.includes("command") || name.endsWith(".sh") || name.endsWith(".txt") || name.endsWith(".csv") || name.endsWith(".md");
  });
}

function publicCopyFiles(files) {
  return files.filter(file => {
    const name = path.basename(file).toLowerCase();
    return name.endsWith(".md") || name.endsWith(".html") || name.includes("claim") || name.includes("prompt") || name.includes("copy");
  });
}

function firstJson(files) {
  const preferred = files.find(f => path.basename(f).match(/(manifest|receipt|kit|room|roadmap|brief|lab|inbox|timeline|map|center|board)\.json$/));
  return preferred || files.find(f => f.endsWith(".json")) || null;
}

function auditDirectory(dir) {
  const abs = path.resolve(dir);
  const kind = classifyKind(abs);
  const exists = fs.existsSync(abs) && fs.statSync(abs).isDirectory();
  const files = exists ? listFiles(abs) : [];
  const required = REQUIRED_BY_KIND[kind] || [];
  const findings = [];

  if (!exists) {
    findings.push(finding("block", "missing-directory", relative(abs), "Audit target directory does not exist."));
    return baseResult(abs, kind, files, findings, null, []);
  }

  for (const req of required) {
    if (!files.some(f => relative(f).endsWith(`/${req}`) || path.basename(f) === req)) {
      findings.push(finding("warn", "missing-artifact", req, `Expected ${kind} artifact is missing: ${req}`));
    }
  }

  if (!files.length) findings.push(finding("block", "empty-packet", relative(abs), "Generated packet contains no files."));

  const commandFindings = auditCommandText(commandishFiles(files), abs);
  findings.push(...commandFindings);

  const copyFindings = auditPublicCopy(publicCopyFiles(files), abs);
  findings.push(...copyFindings);

  const provenance = auditProvenance(files, abs, findings);
  const fileRows = files.map(file => {
    const text = readText(file);
    return {
      path: relative(file),
      bytes: Buffer.byteLength(text),
      sha256: sha256(text),
      lines: text ? text.split(/\r?\n/).length : 0,
    };
  });

  return baseResult(abs, kind, files, findings, provenance, fileRows);
}

function baseResult(dir, kind, files, findings, provenance, fileRows) {
  const blocks = findings.filter(f => f.severity === "block").length;
  const warnings = findings.filter(f => f.severity === "warn").length;
  const safe = blocks === 0;
  return {
    target: relative(dir),
    kind,
    safe,
    status: safe ? (warnings ? "PASS_WITH_WARNINGS" : "PASS") : "BLOCK",
    blocks,
    warnings,
    files: files.length,
    provenance,
    findings,
    fileRows,
  };
}

function finding(severity, rule, location, message, excerpt = null) {
  return { severity, rule, location, message, excerpt };
}

function auditCommandText(files, root) {
  const findings = [];
  for (const file of files) {
    const text = readText(file);
    const rel = path.relative(root, file).replaceAll(path.sep, "/");
    for (const rule of BANNED_COMMAND_PATTERNS) {
      const match = text.match(rule.pattern);
      if (match) {
        const excerpt = excerptAround(text, match.index ?? 0);
        if (rule.id === "unsafe-funding-verb" && hasNearbySafetyNegation(excerpt)) continue;
        findings.push(finding(rule.severity, rule.id, rel, rule.reason, excerpt));
      }
    }
    const hasCommand = /\b(node|python3|npm|cast|botchan|forge|curl|open)\b/.test(text);
    const hasSafeMarker = SAFE_MARKERS.some(rx => rx.test(text));
    if (hasCommand && !hasSafeMarker) {
      findings.push(finding("warn", "missing-safety-marker", rel, "Command packet has runnable commands but no obvious dry-run/local/no-broadcast marker."));
    }
  }
  return findings;
}

function hasNearbySafetyNegation(excerpt) {
  return /\b(do not|don't|no\s+(?:signing|broadcasts?|token movement|chain writes)|dry-run|encode-only|local-only|local handoff only|read-only commands|claim-room\.mjs)\b/i.test(excerpt);
}

function auditPublicCopy(files, root) {
  const findings = [];
  for (const file of files) {
    const text = readText(file);
    const rel = path.relative(root, file).replaceAll(path.sep, "/");
    for (const rule of PUBLIC_COPY_PATTERNS) {
      const match = text.match(rule.pattern);
      if (match) findings.push(finding(rule.severity, rule.id, rel, rule.reason, excerptAround(text, match.index ?? 0)));
    }
  }
  return findings;
}

function auditProvenance(files, root, findings) {
  const jsonFile = firstJson(files);
  const json = jsonFile ? readJson(jsonFile) : null;
  const allText = files.map(readText).join("\n");
  const tokenIds = unique([...allText.matchAll(/(?:tokenId|Token #|Normie #|--token)\D{0,8}(\d{1,4})/gi)].map(m => m[1]));
  const operators = unique([...allText.matchAll(/0x[a-fA-F0-9]{40}/g)].map(m => m[0].toLowerCase()));
  const safeMarkers = SAFE_MARKERS.filter(rx => rx.test(allText)).length;
  if (!jsonFile) findings.push(finding("warn", "missing-json-receipt", relative(root), "No JSON receipt or manifest was found in the packet."));
  if (!tokenIds.length) findings.push(finding("warn", "missing-token-evidence", relative(root), "No tokenId evidence found in generated files."));
  if (!safeMarkers) findings.push(finding("warn", "missing-packet-safety-marker", relative(root), "Packet does not visibly state local/dry-run/no-signing boundaries."));
  return {
    receipt: jsonFile ? relative(jsonFile) : null,
    receiptParsed: Boolean(json),
    tokenIds,
    operators: operators.slice(0, 20),
    operatorCount: operators.length,
    safeMarkerCount: safeMarkers,
  };
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function excerptAround(text, index) {
  const start = Math.max(0, index - 80);
  const end = Math.min(text.length, index + 140);
  return text.slice(start, end).replace(/\s+/g, " ").trim();
}

function summarize(results) {
  const totals = results.reduce((acc, r) => {
    acc.targets += 1;
    acc.safe += r.safe ? 1 : 0;
    acc.blocks += r.blocks;
    acc.warnings += r.warnings;
    acc.files += r.files;
    return acc;
  }, { targets: 0, safe: 0, blocks: 0, warnings: 0, files: 0 });
  return {
    ...totals,
    status: totals.blocks ? "BLOCK" : totals.warnings ? "PASS_WITH_WARNINGS" : "PASS",
    nextVerb: totals.blocks ? "fix blocked command or copy hazards before handoff" : "handoff packet can be reviewed by an owner or builder",
  };
}

function writeOutputs(results, opts) {
  const summary = summarize(results);
  const label = results.length === 1 ? safeName(path.basename(results[0].target)) : `multi-${results.length}`;
  const outDir = path.join(opts.out, `${label}-${timestampSlug()}`);
  fs.mkdirSync(outDir, { recursive: true });
  const payload = {
    generatedAt: new Date().toISOString(),
    scope: results.map(r => r.target),
    summary,
    results,
    safety: {
      mode: "offline audit only",
      noRpc: true,
      noApiCalls: true,
      noSigning: true,
      noBroadcasts: true,
      hardStops: ["no private keys", "no live flags", "no token movement", "no direct botchan/cast send"],
    },
  };
  fs.writeFileSync(path.join(outDir, "activation-audit.json"), `${JSON.stringify(payload, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, "activation-audit.md"), renderMarkdown(payload));
  fs.writeFileSync(path.join(outDir, "findings.csv"), renderCsv(results));
  fs.writeFileSync(path.join(outDir, "index.html"), renderHtml(payload));
  return { outDir, payload };
}

function renderMarkdown(payload) {
  const lines = [];
  lines.push("# Normies Activation Audit");
  lines.push("");
  lines.push(`Generated: ${payload.generatedAt}`);
  lines.push(`Status: **${payload.summary.status}**`);
  lines.push(`Targets: ${payload.summary.targets}`);
  lines.push(`Files scanned: ${payload.summary.files}`);
  lines.push(`Blocks: ${payload.summary.blocks}`);
  lines.push(`Warnings: ${payload.summary.warnings}`);
  lines.push(`Next verb: ${payload.summary.nextVerb}`);
  lines.push("");
  lines.push("## Safety boundary");
  lines.push("");
  lines.push("This audit is local-only. It performs no RPC calls, no API calls, no signing, no broadcasts, and no token movement.");
  lines.push("");
  for (const r of payload.results) {
    lines.push(`## ${r.target}`);
    lines.push("");
    lines.push(`Kind: ${r.kind}`);
    lines.push(`Status: ${r.status}`);
    lines.push(`Files: ${r.files}`);
    lines.push(`JSON receipt: ${r.provenance?.receipt || "missing"}`);
    lines.push(`Token evidence: ${r.provenance?.tokenIds?.join(", ") || "none found"}`);
    lines.push("");
    if (!r.findings.length) {
      lines.push("No findings.");
    } else {
      lines.push("| Severity | Rule | Location | Message |");
      lines.push("|---|---|---|---|");
      for (const f of r.findings) lines.push(`| ${f.severity} | ${f.rule} | ${f.location} | ${escapeMd(f.message)} |`);
    }
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

function renderCsv(results) {
  const rows = [["target", "severity", "rule", "location", "message", "excerpt"]];
  for (const r of results) {
    if (!r.findings.length) rows.push([r.target, "pass", "none", "", "No findings", ""]);
    for (const f of r.findings) rows.push([r.target, f.severity, f.rule, f.location, f.message, f.excerpt || ""]);
  }
  return rows.map(row => row.map(csvCell).join(",")).join("\n") + "\n";
}

function renderHtml(payload) {
  const rows = payload.results.flatMap(r => r.findings.length ? r.findings.map(f => ({ target: r.target, ...f })) : [{ target: r.target, severity: "pass", rule: "none", location: "", message: "No findings", excerpt: "" }]);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Normies Activation Audit</title>
<style>
:root { color-scheme: dark; --bg:#111; --panel:#191919; --ink:#e8e4dc; --muted:#a8a096; --line:#333; --block:#ff8b8b; --warn:#f2c46d; --ok:#9bd28f; }
body { margin: 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; background: var(--bg); color: var(--ink); }
main { max-width: 1120px; margin: 0 auto; padding: 32px 20px; }
section { background: var(--panel); border: 1px solid var(--line); border-radius: 14px; padding: 18px; margin: 16px 0; }
h1, h2 { margin: 0 0 12px; } .muted { color: var(--muted); }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
.card { border: 1px solid var(--line); border-radius: 10px; padding: 12px; }
.big { font-size: 28px; font-weight: 700; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th, td { border-bottom: 1px solid var(--line); padding: 8px; text-align: left; vertical-align: top; }
.block { color: var(--block); } .warn { color: var(--warn); } .pass { color: var(--ok); }
code { color: var(--ink); background: #0b0b0b; padding: 1px 4px; border-radius: 4px; }
</style>
</head>
<body><main>
<h1>Normies Activation Audit</h1>
<p class="muted">Generated ${escapeHtml(payload.generatedAt)}. Offline only: no RPC, no API calls, no signing, no broadcasts.</p>
<section class="grid">
  <div class="card"><div class="muted">Status</div><div class="big ${payload.summary.blocks ? "block" : payload.summary.warnings ? "warn" : "pass"}">${payload.summary.status}</div></div>
  <div class="card"><div class="muted">Targets</div><div class="big">${payload.summary.targets}</div></div>
  <div class="card"><div class="muted">Files</div><div class="big">${payload.summary.files}</div></div>
  <div class="card"><div class="muted">Blocks</div><div class="big block">${payload.summary.blocks}</div></div>
  <div class="card"><div class="muted">Warnings</div><div class="big warn">${payload.summary.warnings}</div></div>
</section>
<section><h2>Next verb</h2><p>${escapeHtml(payload.summary.nextVerb)}</p></section>
<section><h2>Findings</h2><table><thead><tr><th>Target</th><th>Severity</th><th>Rule</th><th>Location</th><th>Message</th></tr></thead><tbody>
${rows.map(r => `<tr><td><code>${escapeHtml(r.target)}</code></td><td class="${escapeHtml(r.severity)}">${escapeHtml(r.severity)}</td><td>${escapeHtml(r.rule)}</td><td>${escapeHtml(r.location)}</td><td>${escapeHtml(r.message)}</td></tr>`).join("\n")}
</tbody></table></section>
<section><h2>Targets</h2>
${payload.results.map(r => `<p><strong>${escapeHtml(r.target)}</strong><br>Status: ${escapeHtml(r.status)}<br>Kind: ${escapeHtml(r.kind)}<br>JSON receipt: ${escapeHtml(r.provenance?.receipt || "missing")}<br>Token evidence: ${escapeHtml((r.provenance?.tokenIds || []).join(", ") || "none found")}</p>`).join("\n")}
</section>
</main></body></html>`;
}

function csvCell(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

function escapeMd(v) {
  return String(v ?? "").replaceAll("|", "\\|");
}

function escapeHtml(v) {
  return String(v ?? "").replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const targets = discoverGeneratedDirs(opts);
    if (!targets.length) throw new Error("No generated Normies packets found to audit");
    const results = targets.map(auditDirectory);
    const { outDir, payload } = writeOutputs(results, opts);
    if (opts.json) {
      console.log(JSON.stringify({ status: payload.summary.status, outDir: relative(outDir), summary: payload.summary, targets: payload.scope }, null, 2));
    } else {
      console.log(`Normies activation audit: ${payload.summary.status}`);
      console.log(`Targets: ${payload.summary.targets}`);
      console.log(`Files scanned: ${payload.summary.files}`);
      console.log(`Blocks: ${payload.summary.blocks}`);
      console.log(`Warnings: ${payload.summary.warnings}`);
      console.log(`Wrote: ${relative(outDir)}`);
      console.log(`Next: ${payload.summary.nextVerb}`);
    }
    if (payload.summary.blocks) process.exitCode = 2;
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

main();
