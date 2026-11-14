#!/usr/bin/env node
/**
 * Offline receipt-bundle diff for Normie services.
 *
 * Compares two local evidence bundles, preserves file hashes, classifies status
 * transitions, and emits a portable review packet. No RPC, API calls, signing,
 * payments, transfers, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-receipt-diffs');
const STATUSES = new Set(['READY', 'REVIEW', 'HOLD', 'BLOCK', 'UNKNOWN']);
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|--broadcast|--send\b|--live\b|cast\s+send|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const read = p => fs.readFileSync(p, 'utf8');
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const o = { before: null, after: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--before') o.before = path.resolve(value(argv, ++i, a));
    else if (a === '--after') o.after = path.resolve(value(argv, ++i, a));
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!o.help && (!o.before || !o.after)) throw new Error('--before and --after are required');
  return o;
}

function files(root) {
  if (!fs.existsSync(root)) throw new Error(`bundle does not exist: ${root}`);
  const out = [];
  const walk = dir => {
    for (const name of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, name.name);
      if (name.isDirectory()) walk(full);
      else if (name.isFile() && !name.name.startsWith('.')) out.push(full);
    }
  };
  walk(root);
  return out.sort();
}
function status(body) {
  let data = null;
  try { data = JSON.parse(body); } catch {}
  const raw = `${data?.status || ''} ${data?.decision || ''} ${data?.overallStatus || ''} ${data?.result || ''} ${body}`.toUpperCase();
  if (/\bBLOCK\b|\bREFUSE\b/.test(raw)) return 'BLOCK';
  if (/\bHOLD\b/.test(raw)) return 'HOLD';
  if (/\bREVIEW\b|\bREPAIR\b|\bESCALATE\b/.test(raw)) return 'REVIEW';
  if (/\bREADY\b|\bPASS\b|\bGO\b|\bACCEPT\b/.test(raw)) return 'READY';
  return 'UNKNOWN';
}
function snapshot(root) {
  return new Map(files(root).map(full => {
    const body = read(full);
    const relPath = path.relative(root, full).replaceAll(path.sep, '/');
    return [relPath, { path: relPath, bytes: Buffer.byteLength(body), sha256: sha(body), status: status(body), unsafe: UNSAFE.test(body) }];
  }));
}
function transition(before, after) {
  if (!before || !after || before.status === after.status) return null;
  return `${before.status}_TO_${after.status}`;
}

export function diffBundles(beforeRoot, afterRoot) {
  const before = snapshot(beforeRoot); const after = snapshot(afterRoot);
  const paths = [...new Set([...before.keys(), ...after.keys()])].sort();
  const changes = paths.map(p => {
    const b = before.get(p); const a = after.get(p);
    if (!b) return { path: p, kind: 'ADDED', beforeSha256: null, afterSha256: a.sha256, beforeStatus: null, afterStatus: a.status, transition: null, unsafe: a.unsafe };
    if (!a) return { path: p, kind: 'REMOVED', beforeSha256: b.sha256, afterSha256: null, beforeStatus: b.status, afterStatus: null, transition: null, unsafe: b.unsafe };
    const changed = b.sha256 !== a.sha256;
    return { path: p, kind: changed ? 'CHANGED' : 'UNCHANGED', beforeSha256: b.sha256, afterSha256: a.sha256, beforeStatus: b.status, afterStatus: a.status, transition: transition(b, a), unsafe: b.unsafe || a.unsafe };
  });
  const summary = {
    added: changes.filter(x => x.kind === 'ADDED').length,
    removed: changes.filter(x => x.kind === 'REMOVED').length,
    changed: changes.filter(x => x.kind === 'CHANGED').length,
    unchanged: changes.filter(x => x.kind === 'UNCHANGED').length,
  };
  return { summary, changes };
}

export function validateDiff(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceReceiptDiff.v1') errors.push('schema mismatch');
  if (!['STABLE', 'REVIEW', 'BLOCK'].includes(packet?.decision)) errors.push('bad decision');
  if (!Array.isArray(packet?.changes)) errors.push('changes required');
  for (const item of packet?.changes || []) {
    if (!['ADDED', 'REMOVED', 'CHANGED', 'UNCHANGED'].includes(item.kind)) errors.push(`bad kind ${item.path}`);
    if (item.kind !== 'ADDED' && !/^[a-f0-9]{64}$/.test(item.beforeSha256 || '')) errors.push(`bad before hash ${item.path}`);
    if (item.kind !== 'REMOVED' && !/^[a-f0-9]{64}$/.test(item.afterSha256 || '')) errors.push(`bad after hash ${item.path}`);
  }
  return errors;
}
function decision(changes) {
  if (changes.some(x => x.unsafe || x.afterStatus === 'BLOCK')) return 'BLOCK';
  if (changes.some(x => x.kind !== 'UNCHANGED' || x.afterStatus === 'REVIEW' || x.afterStatus === 'HOLD')) return 'REVIEW';
  return 'STABLE';
}
function markdown(packet) {
  const rows = packet.changes.map(x => `| ${x.kind} | ${x.path} | ${x.beforeStatus || '-'} | ${x.afterStatus || '-'} | ${x.transition || '-'} | ${x.unsafe ? 'YES' : 'no'} |`).join('\n');
  return `# Normies service receipt diff\n\nGenerated: ${packet.generatedAt}\nDecision: **${packet.decision}**\n\nOffline comparison only. Do not deploy, post, sign, pay, transfer, or broadcast.\n\nSummary: ${packet.summary.added} added, ${packet.summary.removed} removed, ${packet.summary.changed} changed, ${packet.summary.unchanged} unchanged.\n\n| Kind | Path | Before | After | Transition | Unsafe |\n|---|---|---|---|---|---|\n${rows}\n\nNext safe verb: ${packet.nextSafeVerb}\n`;
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service receipt diff</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.STABLE{color:#8f8}</style><h1>Normies service receipt diff</h1><p>Decision: <b class="${packet.decision}">${packet.decision}</b> | ${esc(packet.generatedAt)}</p><p>${esc(packet.nextSafeVerb)}</p><table><tr><th>Kind</th><th>Path</th><th>Before</th><th>After</th><th>Transition</th><th>Unsafe</th></tr>${packet.changes.map(x => `<tr><td>${esc(x.kind)}</td><td>${esc(x.path)}</td><td>${esc(x.beforeStatus || '-')}</td><td>${esc(x.afterStatus || '-')}</td><td>${esc(x.transition || '-')}</td><td>${x.unsafe ? 'YES' : 'no'}</td></tr>`).join('')}</table><p>Offline only. No signing, payments, transfers, deployment, posting, or broadcasts.</p>`; }
function csvText(packet) { const rows = [['kind','path','beforeStatus','afterStatus','transition','beforeSha256','afterSha256','unsafe']]; for (const x of packet.changes) rows.push([x.kind,x.path,x.beforeStatus || '',x.afterStatus || '',x.transition || '',x.beforeSha256 || '',x.afterSha256 || '',x.unsafe]); return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }
function writeRoom(packet, out) { const dir = path.join(out, 'receipt-diff'); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'receipt-diff.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'receipt-diff.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'receipt-diff.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-receipt-diff.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("receipt-diff.json","utf8")); const ok=p.schema==="normies.serviceReceiptDiff.v1"&&["STABLE","REVIEW","BLOCK"].includes(p.decision)&&p.changes.every(x=>(x.kind==="ADDED"||/^[a-f0-9]{64}$/.test(x.beforeSha256))&&(x.kind==="REMOVED"||/^[a-f0-9]{64}$/.test(x.afterSha256))); if(!ok) process.exit(1); console.log("PASS",p.decision,p.changes.length,"receipt changes");\'\n'); fs.chmodSync(path.join(dir, 'verify-receipt-diff.sh'), 0o755); return dir; }

export function buildDiff({ before, after, out = null, now = new Date() }) {
  const result = diffBundles(before, after);
  const packet = { schema: 'normies.serviceReceiptDiff.v1', generatedAt: now.toISOString(), beforeBundle: before, afterBundle: after, decision: decision(result.changes), summary: result.summary, changes: result.changes, nextSafeVerb: result.changes.some(x => x.kind === 'CHANGED' || x.kind === 'REMOVED') ? 'Review changed and removed receipts before trusting the after bundle.' : 'No receipt drift found; preserve the after bundle as the current local baseline.', localOnly: true, boundary: 'Offline receipt comparison only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.' };
  const errors = validateDiff(packet); if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`);
  if (out) packet.outputDir = rel(writeRoom(packet, out));
  return packet;
}
function usage() { console.log('Usage: node src/agent-tools/service-receipt-diff.mjs --before DIR --after DIR [--out DIR] [--json]'); }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) process.exit(0); const packet = buildDiff(opts); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_RECEIPT_DIFF ${packet.decision} added=${packet.summary.added} removed=${packet.summary.removed} changed=${packet.summary.changed} unchanged=${packet.summary.unchanged} output=${packet.outputDir}`); } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }
