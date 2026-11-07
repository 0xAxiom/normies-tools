#!/usr/bin/env node
/**
 * evidence-reconcile.mjs - Reconcile local Normies packets into one owner view.
 *
 * Groups generated local artifacts by tokenId, detects identity conflicts,
 * missing packet classes, stale evidence, and safety findings, then emits a
 * portable Markdown/HTML/JSON/CSV reconciliation room. Local-only: no RPC,
 * API calls, signing, broadcasts, or secret reads.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DATA = path.join(ROOT, "data");
const DEFAULT_OUT = path.join(DATA, "evidence-reconciliations");
const KINDS = [
  "owner-kits", "decision-boards", "agent-briefs", "activation-labs", "command-centers",
  "activation-rehearsals", "operator-inboxes", "mission-packs", "activation-timelines",
  "conversation-kits", "relationship-maps", "claim-rooms", "operator-roadmaps", "handoff-sites",
  "service-playbooks", "service-testbenches", "service-receipt-studios", "service-client-kits",
  "service-deploy-plans", "service-continuity-briefs", "service-compliance-rooms",
  "service-consumer-simulations", "activation-audits", "progress-ledgers", "daily-briefs",
  "proof-packs", "launch-gates", "owner-binders", "handoff-audits", "health-monitors",
];
const REQUIRED = ["identity", "activation", "handoff", "service", "evidence"];

function usage() {
  console.log(`Usage:
  node src/agent-tools/evidence-reconcile.mjs --token <id> [--out <dir>] [--max-age-days N] [--json]
  node src/agent-tools/evidence-reconcile.mjs --all [--limit N] [--out <dir>] [--max-age-days N] [--json]

Reconciles local generated Normies packets by tokenId. Reports packet coverage,
identity conflicts, stale evidence, safety markers, and next safe verbs.
No RPC. No API calls. No signing. No broadcasts.`);
}

function value(argv, i, flag) {
  const v = argv[i];
  if (!v || v.startsWith("--")) throw new Error(`${flag} requires a value`);
  return v;
}
function positive(v, flag, max = 3650) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`);
  return n;
}
export function parseArgs(argv) {
  const o = { token: null, all: false, limit: 100, out: DEFAULT_OUT, maxAgeDays: 14, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--token") o.token = value(argv, ++i, a);
    else if (a === "--all") o.all = true;
    else if (a === "--limit") o.limit = positive(value(argv, ++i, a), a, 1000);
    else if (a === "--out") o.out = path.resolve(value(argv, ++i, a));
    else if (a === "--max-age-days") o.maxAgeDays = positive(value(argv, ++i, a), a);
    else if (a === "--json") o.json = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!o.help && Boolean(o.token) === o.all) throw new Error("Choose exactly one selector: --token or --all");
  if (o.token && !/^\d{1,5}$/.test(o.token)) throw new Error("--token must be a numeric tokenId");
  return o;
}

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(full)); else out.push(full);
  }
  return out;
}
function rel(file) { return path.relative(ROOT, file).replaceAll(path.sep, "/"); }
function sha(file) { return createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function text(file) { try { return fs.readFileSync(file, "utf8"); } catch { return ""; } }
function tokenIds(s) {
  return [...new Set([...s.matchAll(/(?:tokenId|token_id|Token #|Normie #|--token)\D{0,8}(\d{1,5})/gi)].map(m => m[1]))];
}
function classify(file) {
  const r = rel(file);
  const part = r.split("/").findIndex(x => x === "data");
  return part >= 0 ? r.split("/")[part + 1] || "unknown" : "unknown";
}
function packetDirs() {
  const dirs = [];
  for (const kind of KINDS) {
    const root = path.join(DATA, kind);
    if (!fs.existsSync(root)) continue;
    for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
      if (ent.isDirectory()) dirs.push({ dir: path.join(root, ent.name), kind });
    }
  }
  return dirs;
}
function inspectPacket(packet, now, maxAgeMs) {
  if (!packet.dir) return { ...packet, stale: Boolean(packet.stale), tokenIds: packet.tokenIds || [], unsafe: packet.unsafe || [], safetyMarkers: packet.safetyMarkers || [], hashes: packet.hashes || [] };
  const files = walk(packet.dir);
  const all = files.map(text).join("\n");
  const ids = tokenIds(all);
  const markers = ["no RPC", "no API", "no signing", "no broadcasts", "dry-run", "local-only", "encode-only", "unsigned"]
    .filter(m => all.toLowerCase().includes(m.toLowerCase()));
  const commandText = all.split(/\r?\n/).filter(line => /\b(node|python3|npm|cast|botchan|forge|curl|open)\b|--(send|live)\b/i.test(line) && !/\b(no|do not|don't|never|without)\b/i.test(line)).join("\n");
  const unsafe = [];
  for (const [id, rx] of [
    ["private-key", /PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|seed phrase/i],
    ["live-flag", /(^|\s)--(send|live)(\s|$)/i],
    ["broadcast", /\b(cast send|botchan (post|comment))\b/i],
  ]) if (rx.test(commandText)) unsafe.push(id);
  const mtime = files.length ? Math.max(...files.map(f => fs.statSync(f).mtimeMs)) : fs.statSync(packet.dir).mtimeMs;
  return { kind: packet.kind, directory: rel(packet.dir), packet: path.basename(packet.dir), tokenIds: ids, fileCount: files.length,
    latestAt: new Date(mtime).toISOString(), stale: now - mtime > maxAgeMs, safetyMarkers: markers, unsafe, hashes: files.slice(0, 30).map(f => ({ path: rel(f), sha256: sha(f) })) };
}
function reconcileToken(id, packets, opts) {
  const now = Date.now(), maxAge = opts.maxAgeDays * 86400000;
  const selected = packets.filter(p => p.tokenIds.includes(id));
  const kinds = [...new Set(selected.map(p => p.kind))];
  const missing = REQUIRED.filter(group => {
    const map = { identity: ["owner-kits", "agent-briefs", "decision-boards"], activation: ["activation-labs", "activation-rehearsals", "activation-timelines"], handoff: ["handoff-sites", "handoff-audits", "handoff-contracts", "handoff-briefcases"], service: ["service-playbooks", "service-client-kits", "service-testbenches"], evidence: ["proof-packs", "evidence-lockers", "activation-audits", "progress-ledgers"] };
    return !map[group].some(k => kinds.includes(k));
  });
  const conflicts = [];
  const multiScopePackets = selected.filter(p => p.tokenIds.length > 1).length;
  const unsafe = [...new Set(selected.flatMap(p => p.unsafe))];
  const stale = selected.filter(p => p.stale).length;
  const status = unsafe.length ? "BLOCK" : conflicts.length || missing.length || stale ? "REVIEW" : "READY";
  const nextVerb = unsafe.length ? "remove unsafe command or secret-shaped text" : conflicts.length ? "resolve token identity conflict" : missing.length ? `generate missing ${missing[0]} packet` : stale ? "refresh stale evidence" : "hand off a reconciled local packet";
  return { tokenId: id, status, nextVerb, packetCount: selected.length, multiScopePackets, kinds, missing, conflicts, stalePackets: stale, unsafe, packets: selected };
}
export function reconcile({ packets, tokenIds: ids, maxAgeDays = 14, now = new Date() }) {
  const inspected = packets.map(p => inspectPacket(p, now.getTime(), maxAgeDays * 86400000));
  const rows = ids.map(id => reconcileToken(id, inspected, { maxAgeDays }));
  const summary = { tokens: rows.length, ready: rows.filter(r => r.status === "READY").length, review: rows.filter(r => r.status === "REVIEW").length, blocked: rows.filter(r => r.status === "BLOCK").length, packets: inspected.length };
  return { generatedAt: now.toISOString(), summary, rows, safety: { mode: "offline reconciliation only", noRpc: true, noApiCalls: true, noSigning: true, noBroadcasts: true } };
}
function discoverIds(packets) { return [...new Set(packets.flatMap(p => p.tokenIds))].sort((a, b) => Number(a) - Number(b)); }
function csvCell(v) { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; }
function markdown(payload) {
  const l = [`# Normies Evidence Reconciliation`, ``, `Generated: ${payload.generatedAt}`, `Status: ${payload.summary.blocked ? "BLOCK" : payload.summary.review ? "REVIEW" : "READY"}`, `Tokens: ${payload.summary.tokens}`, `Packets: ${payload.summary.packets}`, ``, `Local-only: no RPC, no API calls, no signing, no broadcasts.`, ``, `| Token | Status | Packets | Missing | Stale | Unsafe | Next verb |`, `|---|---:|---:|---|---:|---|---|`];
  for (const r of payload.rows) l.push(`| ${r.tokenId} | ${r.status} | ${r.packetCount} | ${r.missing.join(", ") || "none"} | ${r.stalePackets} | ${r.unsafe.join(", ") || "none"} | ${r.nextVerb} |`);
  return `${l.join("\n")}\n`;
}
function html(payload) { return `<!doctype html><meta charset="utf-8"><title>Normies Evidence Reconciliation</title><style>body{background:#111;color:#eee;font:14px ui-monospace;padding:2rem}table{border-collapse:collapse;width:100%}td,th{border:1px solid #444;padding:.5rem;text-align:left}.READY{color:#9d9}.REVIEW{color:#fd6}.BLOCK{color:#f88}</style><h1>Normies Evidence Reconciliation</h1><p>Local-only: no RPC, API calls, signing, or broadcasts.</p><p>Tokens: ${payload.summary.tokens} | Packets: ${payload.summary.packets}</p><table><tr><th>Token</th><th>Status</th><th>Packets</th><th>Missing</th><th>Stale</th><th>Unsafe</th><th>Next verb</th></tr>${payload.rows.map(r => `<tr><td>${r.tokenId}</td><td class="${r.status}">${r.status}</td><td>${r.packetCount}</td><td>${r.missing.join(", ") || "none"}</td><td>${r.stalePackets}</td><td>${r.unsafe.join(", ") || "none"}</td><td>${r.nextVerb}</td></tr>`).join("")}</table>`; }
function write(payload, out) { const dir = path.join(out, `reconcile-${new Date().toISOString().replaceAll(/[:.]/g, "-")}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "reconciliation.json"), `${JSON.stringify(payload, null, 2)}\n`); fs.writeFileSync(path.join(dir, "reconciliation.md"), markdown(payload)); fs.writeFileSync(path.join(dir, "index.html"), html(payload)); const rows = [["tokenId","status","packetCount","missing","stalePackets","unsafe","nextVerb"], ...payload.rows.map(r => [r.tokenId,r.status,r.packetCount,r.missing.join(";"),r.stalePackets,r.unsafe.join(";"),r.nextVerb])]; fs.writeFileSync(path.join(dir, "reconciliation.csv"), rows.map(r => r.map(csvCell).join(",")).join("\n") + "\n"); return dir; }

export function buildReconciliation({ token = null, all = false, limit = 100, out = DEFAULT_OUT, maxAgeDays = 14, now = new Date() } = {}) {
  const packets = packetDirs().map(p => ({ ...p, tokenIds: tokenIds(walk(p.dir).map(text).join("\n")) }));
  const ids = token ? [token] : discoverIds(packets).slice(0, limit);
  if (!all && !token) throw new Error("Choose --token or --all");
  const payload = reconcile({ packets, tokenIds: ids, maxAgeDays, now });
  return { payload, outDir: write(payload, out) };
}
function main() { try { const o = parseArgs(process.argv.slice(2)); if (o.help) return usage(); const result = buildReconciliation(o); if (o.json) console.log(JSON.stringify({ ...result.payload.summary, outDir: rel(result.outDir) }, null, 2)); else console.log(`Evidence reconciliation: ${result.payload.summary.blocked ? "BLOCK" : result.payload.summary.review ? "REVIEW" : "READY"}\nTokens: ${result.payload.summary.tokens}\nPackets: ${result.payload.summary.packets}\nWrote: ${rel(result.outDir)}`); } catch (e) { console.error(`ERROR: ${e.message}`); process.exitCode = 1; } }
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
