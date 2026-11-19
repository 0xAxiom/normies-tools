#!/usr/bin/env node
/**
 * Search generated Normies service evidence without opening every packet.
 *
 * The command builds a local, filterable evidence index across service packet
 * roots. It ranks BLOCK, unsafe, stale, and REVIEW findings first, preserves
 * source hashes, and emits portable JSON/Markdown/CSV/HTML plus a verifier.
 * It never performs RPC, API calls, signing, payments, transfers, deployment,
 * posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-evidence-searches');
const STATUS_RANK = { BLOCK: 4, REVIEW: 3, READY: 1, UNKNOWN: 0 };
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|--broadcast|--send\b|--live\b|cast\s+send|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const PACKET_RE = /^service-(.+)$/;
const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const hash = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const token = v => { if (!/^\d+$/.test(String(v)) || Number(v) > 9999) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); };
const positive = (v, flag, max = 3650) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; };

export function parseArgs(argv) {
  const o = { token: null, recent: null, status: null, kind: null, staleDays: 30, out: null, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') o.token = token(value(argv, ++i, a));
    else if (a === '--recent') o.recent = positive(value(argv, ++i, a), a, 10000);
    else if (a === '--status') { o.status = value(argv, ++i, a).toUpperCase(); if (!['BLOCK', 'REVIEW', 'READY', 'UNKNOWN'].includes(o.status)) throw new Error('--status must be BLOCK, REVIEW, READY, or UNKNOWN'); }
    else if (a === '--kind') o.kind = value(argv, ++i, a).replace(/^service-/, '');
    else if (a === '--stale-days') o.staleDays = positive(value(argv, ++i, a), a);
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!o.help && o.token !== null && o.recent !== null) throw new Error('Choose only one selector: --token or --recent');
  if (!o.help && o.kind === '') throw new Error('--kind requires a value');
  return o;
}

function walk(dir, out = [], top = dir) {
  if (!exists(dir)) return out;
  for (const name of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, name); const stat = fs.statSync(file);
    if (stat.isDirectory()) {
      if (dir === top && !name.startsWith('service-')) continue;
      walk(file, out, top);
    }
    else if (name.endsWith('.json') && path.relative(dir, file).endsWith(name)) out.push(file);
  }
  return out;
}
function parsePacket(file) { try { return JSON.parse(read(file)); } catch { return null; } }
function inferStatus(data, body) {
  const raw = String(data?.status || data?.decision || data?.overallStatus || data?.result || data?.route || '').toUpperCase();
  if (/BLOCK|REFUSE|HOLD/.test(raw) || /\bBLOCK\b/i.test(body)) return 'BLOCK';
  if (/REVIEW|REPAIR|ESCALATE/.test(raw) || /\b(REVIEW|REPAIR|ESCALATE)\b/i.test(body)) return 'REVIEW';
  if (/READY|APPROVE|GO|ACCEPT/.test(raw)) return 'READY';
  return 'UNKNOWN';
}
function inferToken(file, data) {
  const match = file.match(/token-(\d+)/i) || String(data?.tokenId || data?.token || '').match(/(\d+)/);
  return match ? match[1] : null;
}
function inferKind(file) {
  const root = file.split(path.sep).find(part => part.startsWith('service-')) || '';
  return root.match(PACKET_RE)?.[1] || root.replace(/^service-/, '') || 'unknown';
}
function record(file, now, staleDays) {
  const body = read(file); const data = parsePacket(file); const stat = fs.statSync(file);
  const status = inferStatus(data, body); const stale = stat.mtimeMs < now.getTime() - staleDays * 86400000;
  const unsafe = UNSAFE.test(body);
  const effective = unsafe ? 'BLOCK' : stale && status === 'READY' ? 'REVIEW' : status;
  return { tokenId: inferToken(file, data), kind: inferKind(file), status, effectiveStatus: effective, stale, unsafe, bytes: Buffer.byteLength(body), sha256: hash(body), modifiedAt: stat.mtime.toISOString(), path: rel(file), nextAction: unsafe ? 'remove unsafe live-action wording and regenerate this packet' : stale ? 'rerun the packet generator before trusting this evidence' : status === 'BLOCK' ? 'inspect the blocking evidence before proceeding' : status === 'REVIEW' ? 'resolve the review findings before proceeding' : 'no local repair required' };
}

export function buildSearch({ dataDir = DATA, token: selectedToken = null, recent = null, status = null, kind = null, staleDays = 30, now = new Date() } = {}) {
  const files = walk(path.resolve(dataDir));
  let records = files.map(file => record(file, now, staleDays));
  if (selectedToken !== null) records = records.filter(x => x.tokenId === String(selectedToken));
  if (kind !== null) records = records.filter(x => x.kind === String(kind).replace(/^service-/, ''));
  if (status !== null) records = records.filter(x => x.effectiveStatus === status);
  records.sort((a, b) => (STATUS_RANK[b.effectiveStatus] - STATUS_RANK[a.effectiveStatus]) || Number(b.unsafe) - Number(a.unsafe) || Number(b.stale) - Number(a.stale) || b.modifiedAt.localeCompare(a.modifiedAt) || a.path.localeCompare(b.path));
  if (recent !== null) records = records.slice(0, recent);
  const summary = { matches: records.length, blocked: records.filter(x => x.effectiveStatus === 'BLOCK').length, review: records.filter(x => x.effectiveStatus === 'REVIEW').length, ready: records.filter(x => x.effectiveStatus === 'READY').length, unknown: records.filter(x => x.effectiveStatus === 'UNKNOWN').length, stale: records.filter(x => x.stale).length, unsafe: records.filter(x => x.unsafe).length, tokens: new Set(records.map(x => x.tokenId).filter(Boolean)).size, kinds: new Set(records.map(x => x.kind)).size };
  return { schema: 'normies.serviceEvidenceSearch.v1', generatedAt: now.toISOString(), filters: { token: selectedToken, recent, status, kind, staleDays }, summary, records, newVerb: 'owners and builders can search local service evidence by status, packet kind, token, and freshness', boundary: 'Offline local evidence search only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.' };
}

export function validateSearch(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceEvidenceSearch.v1') errors.push('schema mismatch');
  if (!Array.isArray(packet?.records)) errors.push('records required');
  for (const row of packet?.records || []) {
    if (!['BLOCK', 'REVIEW', 'READY', 'UNKNOWN'].includes(row.effectiveStatus)) errors.push(`bad status ${row.path}`);
    if (!/^[a-f0-9]{64}$/.test(row.sha256) || row.bytes < 1) errors.push(`bad hash ${row.path}`);
    if (row.unsafe && row.effectiveStatus !== 'BLOCK') errors.push(`unsafe not blocked ${row.path}`);
  }
  if (packet?.summary?.matches !== packet?.records?.length) errors.push('summary mismatch');
  return errors;
}
function markdown(p) { return ['# Normies service evidence search', '', `Matches: **${p.summary.matches}**`, `Generated: ${p.generatedAt}`, '', p.newVerb, '', p.boundary, '', '| Effective | Token | Kind | Stale | Unsafe | Bytes | Source | Next action |', '|---|---:|---|---|---|---:|---|---|', ...p.records.map(r => `| ${r.effectiveStatus} | ${r.tokenId || 'n/a'} | ${r.kind} | ${r.stale ? 'yes' : 'no'} | ${r.unsafe ? 'yes' : 'no'} | ${r.bytes} | ${r.path} | ${r.nextAction} |`), '', 'Search filters:', '```json', JSON.stringify(p.filters, null, 2), '```', ''].join('\n'); }
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service evidence search</title><style>body{font:14px system-ui;max-width:1400px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.45rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}code{color:#9cf}</style><h1>Normies service evidence search</h1><p>${esc(p.newVerb)}</p><p>Matches: <b>${p.summary.matches}</b> | BLOCK: ${p.summary.blocked} | REVIEW: ${p.summary.review} | stale: ${p.summary.stale} | unsafe: ${p.summary.unsafe}</p><table><tr><th>Effective</th><th>Token</th><th>Kind</th><th>Stale</th><th>Unsafe</th><th>Source</th><th>Next action</th></tr>${p.records.map(r => `<tr><td class="${r.effectiveStatus}">${r.effectiveStatus}</td><td>${esc(r.tokenId || 'n/a')}</td><td>${esc(r.kind)}</td><td>${r.stale ? 'yes' : 'no'}</td><td>${r.unsafe ? 'yes' : 'no'}</td><td><code>${esc(r.path)}</code></td><td>${esc(r.nextAction)}</td></tr>`).join('')}</table><p>${esc(p.boundary)}</p>`; }
function csvText(p) { const rows = [['effectiveStatus','tokenId','kind','status','stale','unsafe','bytes','sha256','modifiedAt','path','nextAction']]; for (const r of p.records) rows.push([r.effectiveStatus,r.tokenId,r.kind,r.status,r.stale,r.unsafe,r.bytes,r.sha256,r.modifiedAt,r.path,r.nextAction]); return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }

export function writeSearch(packet, outRoot = DEFAULT_OUT) { const dir = path.join(outRoot, `search-${packet.generatedAt.replace(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'evidence-search.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'evidence-search.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'evidence-search.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-evidence-search.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("evidence-search.json","utf8")); const ok=p.schema==="normies.serviceEvidenceSearch.v1"&&p.summary.matches===p.records.length&&p.records.every(r=>/^[a-f0-9]{64}$/.test(r.sha256)&&r.bytes>0&&(!r.unsafe||r.effectiveStatus==="BLOCK")); if(!ok) process.exit(1); console.log("PASS",p.summary.matches,"matches",p.summary.blocked,"blocked",p.summary.unsafe,"unsafe");\'\n', { mode: 0o755 }); fs.writeFileSync(path.join(dir, 'README.md'), '# Service evidence search\n\nRun `./verify-evidence-search.sh` to validate this portable local search packet.\n'); return dir; }

function usage() { console.log('Usage: node src/agent-tools/service-evidence-search.mjs [--token ID | --recent N] [--status BLOCK|REVIEW|READY|UNKNOWN] [--kind KIND] [--stale-days N] [--out DIR] [--json]'); }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) process.exit(usage()); const packet = buildSearch(opts); if (opts.out) packet.outputDir = writeSearch(packet, opts.out); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_EVIDENCE_SEARCH matches=${packet.summary.matches} blocked=${packet.summary.blocked} review=${packet.summary.review} stale=${packet.summary.stale} unsafe=${packet.summary.unsafe}${packet.outputDir ? ` output=${packet.outputDir}` : ''}`); } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; } }
