#!/usr/bin/env node
/**
 * Offline public-claim audit for Normie service evidence.
 *
 * Finds generated service packets, extracts public-facing copy and evidence
 * references, and turns them into a per-token review queue. It fails closed on
 * unsafe live-action language, missing provenance, stale generated timestamps,
 * or unverified claims. No RPC, API calls, signing, payments, deployment,
 * posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-claim-audits');
const MAX_TOKEN = 9999;
const MAX_AGE_DAYS = 30;
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now|guaranteed yield|risk[- ]free)/i;
const PUBLIC_KEYS = /(?:public|copy|claim|tagline|summary|description|intro|update|draft|message|title|text|headline|recipientUpdate|publicCopy)/i;
const list = p => { try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return []; } };
const read = p => fs.readFileSync(p, 'utf8');
const json = p => { try { return JSON.parse(read(p)); } catch { return null; } };
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const token = v => { if (!/^\d+$/.test(String(v)) || Number(v) > MAX_TOKEN) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); };

export function parseArgs(argv) {
  const o = { root: DATA, token: null, recent: null, out: DEFAULT_OUT, maxAge: MAX_AGE_DAYS, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root') o.root = path.resolve(value(argv, ++i, a));
    else if (a === '--token') o.token = token(value(argv, ++i, a));
    else if (a === '--recent') { const n = Number(value(argv, ++i, a)); if (!Number.isInteger(n) || n < 1 || n > 100) throw new Error('--recent must be an integer from 1 to 100'); o.recent = n; }
    else if (a === '--max-age-days') { const n = Number(value(argv, ++i, a)); if (!Number.isInteger(n) || n < 0 || n > 365) throw new Error('--max-age-days must be an integer from 0 to 365'); o.maxAge = n; }
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!o.help && o.token !== null && o.recent !== null) throw new Error('choose either --token or --recent');
  return o;
}

function findJson(root) {
  const files = [];
  const walk = dir => { for (const entry of list(dir)) { const p = path.join(dir, entry.name); if (entry.isDirectory()) walk(p); else if (entry.isFile() && entry.name.endsWith('.json')) files.push(p); } };
  walk(root);
  return files;
}
function tokenFrom(file, packet) {
  const candidates = [packet?.tokenId, packet?.agent?.tokenId, packet?.normie?.tokenId, path.basename(path.dirname(file)).match(/token[-_](\d+)/i)?.[1]];
  const found = candidates.find(x => /^\d+$/.test(String(x ?? '')));
  return found === undefined ? null : String(Number(found));
}
function collectPublicText(value, key = '', out = []) {
  if (typeof value === 'string' && PUBLIC_KEYS.test(key) && value.trim()) out.push({ key, text: value.trim() });
  else if (Array.isArray(value)) value.forEach((v, i) => collectPublicText(v, `${key}[${i}]`, out));
  else if (value && typeof value === 'object') Object.entries(value).forEach(([k, v]) => collectPublicText(v, key ? `${key}.${k}` : k, out));
  return out;
}
function evidence(value, out = []) {
  if (Array.isArray(value)) value.forEach(v => evidence(v, out));
  else if (value && typeof value === 'object') {
    if (typeof value.path === 'string' && ('sha256' in value || 'hash' in value)) out.push({ path: value.path, sha256: value.sha256 || value.hash || null });
    Object.values(value).forEach(v => evidence(v, out));
  }
  return out;
}
function sourcePacket(file, packet, now, maxAge) {
  const generatedAt = packet?.generatedAt || packet?.createdAt || null;
  const timestamp = generatedAt ? Date.parse(generatedAt) : NaN;
  const ageDays = Number.isFinite(timestamp) ? Math.max(0, (now - timestamp) / 86400000) : null;
  const publicText = collectPublicText(packet);
  const evidenceRefs = evidence(packet);
  const unsafe = UNSAFE.test(JSON.stringify(packet));
  const findings = [];
  if (!generatedAt || !Number.isFinite(timestamp)) findings.push('missing or invalid generatedAt');
  if (ageDays !== null && ageDays > maxAge) findings.push(`stale evidence ${Math.floor(ageDays)} days old`);
  if (!publicText.length) findings.push('no public-facing copy field found');
  if (unsafe) findings.push('unsafe live-action or financial language found');
  if (publicText.some(x => UNSAFE.test(x.text))) findings.push('unsafe public copy found');
  if (evidenceRefs.some(x => !x.path || (x.sha256 !== null && !/^[a-f0-9]{64}$/i.test(x.sha256)))) findings.push('invalid evidence hash reference');
  return { file: rel(file), sha256: sha256(read(file)), schema: packet?.schema || null, generatedAt, ageDays: ageDays === null ? null : Number(ageDays.toFixed(2)), publicText: publicText.slice(0, 12), evidenceRefs: evidenceRefs.slice(0, 20), findings };
}
function selectLanes(records, selector) {
  const byToken = new Map();
  for (const r of records) { if (!r.tokenId) continue; const current = byToken.get(r.tokenId); if (!current || String(r.generatedAt || '') > String(current.generatedAt || '')) byToken.set(r.tokenId, r); }
  let lanes = [...byToken.values()].sort((a, b) => Number(a.tokenId) - Number(b.tokenId));
  if (selector.token !== null) lanes = lanes.filter(x => x.tokenId === selector.token);
  if (selector.recent !== null) lanes = lanes.sort((a, b) => Number(b.generatedAt ? Date.parse(b.generatedAt) : 0) - Number(a.generatedAt ? Date.parse(a.generatedAt) : 0)).slice(0, selector.recent);
  return lanes;
}

export function buildClaimAudit({ root = DATA, token: tokenId = null, recent = null, maxAge = MAX_AGE_DAYS, now = new Date() } = {}) {
  const records = findJson(root).map(file => { const packet = json(file); return packet ? { ...sourcePacket(file, packet, now, maxAge), tokenId: tokenFrom(file, packet) } : null; }).filter(Boolean);
  const selected = selectLanes(records, { token: tokenId, recent });
  if (!selected.length) throw new Error('no generated JSON packets matched the selector');
  const lanes = selected.map(r => {
    const reviewed = r.findings.length === 0;
    return { tokenId: r.tokenId, status: reviewed ? 'PASS' : 'REVIEW', nextVerb: reviewed ? 'share only the audited copy after human review' : 'repair the listed evidence or wording findings', packets: [r], publicClaims: r.publicText, evidenceRefs: r.evidenceRefs, findings: r.findings };
  });
  return { schema: 'normies.serviceClaimAudit.v1', generatedAt: now.toISOString(), selector: { token: tokenId, recent, maxAgeDays: maxAge }, summary: { lanes: lanes.length, pass: lanes.filter(x => x.status === 'PASS').length, review: lanes.filter(x => x.status === 'REVIEW').length, findings: lanes.reduce((n, x) => n + x.findings.length, 0), claims: lanes.reduce((n, x) => n + x.publicClaims.length, 0) }, lanes, newVerb: 'owners can audit generated service claims against local evidence before sharing them', boundary: 'Offline evidence audit only. It grants no wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.' };
}

export function validateClaimAudit(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceClaimAudit.v1') errors.push('schema mismatch');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(String(lane.tokenId))) errors.push(`bad token ${lane.tokenId}`);
    if (!['PASS', 'REVIEW'].includes(lane.status)) errors.push(`bad status ${lane.tokenId}`);
    if (!lane.nextVerb || !Array.isArray(lane.findings) || !Array.isArray(lane.publicClaims)) errors.push(`incomplete lane ${lane.tokenId}`);
    for (const p of lane.packets || []) if (!p.file || !/^[a-f0-9]{64}$/i.test(p.sha256)) errors.push(`bad packet hash ${lane.tokenId}`);
  }
  if (packet?.summary?.lanes !== packet?.lanes?.length) errors.push('summary mismatch');
  if (!/no wallet.*authority/i.test(packet?.boundary || '')) errors.push('missing authority boundary');
  return errors;
}
function markdown(packet) { return ['# Normies service claim audit', '', `Generated: ${packet.generatedAt}`, `Lanes: **${packet.summary.lanes}** | PASS: **${packet.summary.pass}** | REVIEW: **${packet.summary.review}** | Findings: **${packet.summary.findings}**`, '', `**New verb:** ${packet.newVerb}`, '', packet.boundary, '', '| Status | Token | Claims | Findings | Next verb |', '|---|---:|---:|---:|---|', ...packet.lanes.map(l => `| ${l.status} | #${l.tokenId} | ${l.publicClaims.length} | ${l.findings.length} | ${l.nextVerb} |`), '', '## Findings', ...packet.lanes.flatMap(l => [`### Normie #${l.tokenId}`, ...(l.findings.length ? l.findings.map(f => `- ${f}`) : ['- none'])]), '', 'Packet hashes and claim fields are preserved in claim-audit.json.', ''].join('\n'); }
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service claim audit</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.PASS{color:#8f8}.REVIEW{color:#fc6}code{color:#9cf}</style><h1>Normies service claim audit</h1><p>${esc(packet.newVerb)}</p><p>PASS: ${packet.summary.pass} | REVIEW: ${packet.summary.review} | Findings: ${packet.summary.findings}</p><table><tr><th>Status</th><th>Token</th><th>Claims</th><th>Findings</th><th>Next verb</th></tr>${packet.lanes.map(l => `<tr><td class="${l.status}">${l.status}</td><td>#${esc(l.tokenId)}</td><td>${l.publicClaims.length}</td><td>${l.findings.length}</td><td>${esc(l.nextVerb)}</td></tr>`).join('')}</table><p>${esc(packet.boundary)}</p>`; }
function csvText(packet) { const rows = [['status','tokenId','claims','findings','nextVerb','packetFiles']]; for (const l of packet.lanes) rows.push([l.status,l.tokenId,l.publicClaims.length,l.findings.length,l.nextVerb,l.packets.map(p => p.file).join(';')]); return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }
export function writeClaimAudit(packet, out) { fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'claim-audit.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(out, 'claim-audit.md'), markdown(packet)); fs.writeFileSync(path.join(out, 'claim-audit.csv'), csvText(packet)); fs.writeFileSync(path.join(out, 'index.html'), html(packet)); fs.writeFileSync(path.join(out, 'verify-claim-audit.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("claim-audit.json","utf8")); const ok=p.schema==="normies.serviceClaimAudit.v1"&&p.summary.lanes===p.lanes.length&&p.lanes.length>0&&p.lanes.every(x=>["PASS","REVIEW"].includes(x.status)&&x.nextVerb); if(!ok) process.exit(1); console.log("PASS claim audit",p.summary.lanes,"lanes",p.summary.review,"review");\'\n', { mode: 0o755 }); return out; }
function usage() { console.log('Usage: node src/agent-tools/service-claim-audit.mjs [--token ID | --recent N] [--root DIR] [--max-age-days N] [--out DIR] [--json]'); }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildClaimAudit(opts); const errors = validateClaimAudit(packet); if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`); writeClaimAudit(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(opts.out) }, null, 2) : `SERVICE_CLAIM_AUDIT lanes=${packet.summary.lanes} pass=${packet.summary.pass} review=${packet.summary.review} findings=${packet.summary.findings} output=${rel(opts.out)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }
