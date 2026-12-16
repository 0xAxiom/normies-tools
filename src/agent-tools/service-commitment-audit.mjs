#!/usr/bin/env node
/**
 * Audit saved service commitment closeouts for evidence drift, stale receipts,
 * and unsafe action shapes. Offline only: no RPC, signing, spend, deployment,
 * posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-commitment-closeouts');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-commitment-audits');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|claim\s+now|swap\s+now)/i;

function value(argv, index, flag) { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, closeout: null, maxAgeDays: 30, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--closeout') opts.closeout = path.resolve(value(argv, ++i, arg));
    else if (arg === '--max-age-days') { opts.maxAgeDays = Number(value(argv, ++i, arg)); if (!Number.isInteger(opts.maxAgeDays) || opts.maxAgeDays < 0) throw new Error('--max-age-days must be a non-negative integer'); }
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && !opts.closeout && !opts.root) throw new Error('--closeout or --root is required');
  return opts;
}

function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { throw new Error(`invalid closeout JSON: ${error.message}`); } }
function findCloseout(root) {
  if (root.endsWith('.json')) return root;
  const dirs = fs.existsSync(root) ? fs.readdirSync(root, { withFileTypes: true }).filter(x => x.isDirectory()).map(x => path.join(root, x.name)).sort() : [];
  const files = dirs.map(dir => path.join(dir, 'commitment-closeout.json')).filter(fs.existsSync);
  if (!files.length) throw new Error('no commitment closeout found');
  return files.at(-1);
}
function ageDays(iso, now) { const time = Date.parse(iso); return Number.isFinite(time) ? Math.max(0, (now.getTime() - time) / 86400000) : Infinity; }

export function auditCloseout({ closeout, now = new Date(), maxAgeDays = 30 }) {
  if (closeout?.schema !== 'normies.serviceCommitmentCloseout.v1') throw new Error('unsupported closeout schema');
  if (!closeout.localOnly || !/does not authorize/i.test(closeout.safeBoundary || '')) throw new Error('closeout boundary is missing');
  if (!Array.isArray(closeout.commitments) || !closeout.commitments.length) throw new Error('closeout has no commitments');
  const findings = [];
  const rows = closeout.commitments.map(row => {
    const rowFindings = [];
    const stale = ageDays(closeout.generatedAt, now) > maxAgeDays;
    if (!row.evidencePresent || !row.sourcePath || !/^[a-f0-9]{64}$/.test(String(row.sourceSha256 || ''))) rowFindings.push({ severity: 'BLOCK', code: 'MISSING_OR_INVALID_EVIDENCE', message: 'Commitment lacks a usable evidence path and SHA-256.' });
    if (UNSAFE.test(JSON.stringify(row))) rowFindings.push({ severity: 'BLOCK', code: 'UNSAFE_ACTION_SHAPE', message: 'Commitment contains a blocked live-action shape.' });
    if (stale) rowFindings.push({ severity: 'REVIEW', code: 'STALE_CLOSEOUT', message: `Closeout is older than ${maxAgeDays} days.` });
    const result = rowFindings.some(f => f.severity === 'BLOCK') ? 'BLOCK' : rowFindings.length ? 'REVIEW' : 'CLEAN';
    const audited = { id: row.id, tokenId: row.tokenId, title: row.title, closeout: row.closeout, result, findings: rowFindings, sourcePath: row.sourcePath || null, sourceSha256: row.sourceSha256 || null };
    findings.push(...rowFindings.map(f => ({ ...f, id: row.id, tokenId: row.tokenId })));
    return audited;
  });
  const summary = { commitments: rows.length, clean: rows.filter(r => r.result === 'CLEAN').length, review: rows.filter(r => r.result === 'REVIEW').length, blocked: rows.filter(r => r.result === 'BLOCK').length, stale: findings.filter(f => f.code === 'STALE_CLOSEOUT').length };
  const status = summary.blocked ? 'BLOCK' : summary.review ? 'REVIEW' : 'READY';
  const packet = {
    schema: 'normies.serviceCommitmentAudit.v1', generatedAt: now.toISOString(), status,
    source: { schema: closeout.schema, generatedAt: closeout.generatedAt || null, sha256: sha256(JSON.stringify(closeout)) },
    maxAgeDays, summary, commitments: rows, findings,
    nextActions: rows.filter(r => r.result !== 'CLEAN').map(r => `${r.result === 'BLOCK' ? 'repair evidence' : 're-run closeout'} for ${r.title} on Normie #${r.tokenId}.`),
    newVerb: 'Owners can audit saved service commitment closeouts for evidence drift before trusting the next handoff.',
    safeBoundary: 'Offline audit receipt only. This packet does not authorize wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast activity.',
    localOnly: true,
  };
  const errors = validateAudit(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateAudit(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceCommitmentAudit.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/does not authorize/i.test(packet?.safeBoundary || '')) errors.push('negative authority boundary required');
  if (!['READY', 'REVIEW', 'BLOCK'].includes(packet?.status)) errors.push('invalid status');
  if (!Array.isArray(packet?.commitments) || !packet.commitments.length) errors.push('commitments required');
  for (const row of packet?.commitments || []) if (!['CLEAN', 'REVIEW', 'BLOCK'].includes(row.result)) errors.push(`bad result ${row.id}`);
  for (const finding of packet?.findings || []) if (!['REVIEW', 'BLOCK'].includes(finding.severity)) errors.push(`bad finding severity ${finding.code || finding.id || 'unknown'}`);
  if (packet?.status === 'READY' && (packet.summary?.review || packet.summary?.blocked)) errors.push('READY status has findings');
  if (packet?.status === 'BLOCK' && !packet.summary?.blocked) errors.push('BLOCK status has no blocked rows');
  return errors;
}

function markdown(packet) {
  const lines = ['# Service commitment audit', '', `Generated: ${packet.generatedAt}`, `Status: **${packet.status}**`, '', `**New verb:** ${packet.newVerb}`, '', packet.safeBoundary, '', `Commitments: ${packet.summary.commitments} | Clean: ${packet.summary.clean} | Review: ${packet.summary.review} | Blocked: ${packet.summary.blocked} | Stale: ${packet.summary.stale}`, '', '| Commitment | Token | Closeout | Audit | Evidence |', '|---|---:|---|---|---|'];
  for (const row of packet.commitments) lines.push(`| ${row.title} | #${row.tokenId} | ${row.closeout} | ${row.result} | ${row.sourcePath || 'MISSING'} |`);
  lines.push('', '## Findings', '', ...(packet.findings.length ? packet.findings.map(f => `- **${f.severity}** ${f.code} on #${f.tokenId}: ${f.message}`) : ['- No evidence drift found.']), '', '## Next safe actions', '', ...(packet.nextActions.length ? packet.nextActions.map(x => `- ${x}`) : ['- No repair action required.']), '', 'Run `./verify-audit.sh` before trusting this packet.', '');
  return lines.join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Service commitment audit</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.CLEAN{color:#8f8}.REVIEW{color:#fc6}.BLOCK{color:#f88}</style><h1>Service commitment audit</h1><p>Status: <b>${esc(packet.status)}</b> | ${packet.summary.commitments} commitments</p><p>${esc(packet.safeBoundary)}</p><table><tr><th>Commitment</th><th>Token</th><th>Closeout</th><th>Audit</th><th>Evidence</th></tr>${packet.commitments.map(row => `<tr><td>${esc(row.title)}</td><td>#${esc(row.tokenId)}</td><td>${esc(row.closeout)}</td><td class="${esc(row.result)}">${esc(row.result)}</td><td>${esc(row.sourcePath || 'MISSING')}</td></tr>`).join('')}</table><h2>Findings</h2><ul>${(packet.findings.length ? packet.findings : [{ severity: 'READY', message: 'No evidence drift found.' }]).map(f => `<li><b>${esc(f.severity)}</b> ${esc(f.code || '')} ${esc(f.message)}</li>`).join('')}</ul>`; }
function csvText(packet) { return [['id','tokenId','title','closeout','result','sourcePath','sourceSha256'], ...packet.commitments.map(r => [r.id,r.tokenId,r.title,r.closeout,r.result,r.sourcePath || '',r.sourceSha256 || ''])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("commitment-audit.json","utf8")); const ok=p.schema==="normies.serviceCommitmentAudit.v1"&&p.localOnly===true&&["READY","REVIEW","BLOCK"].includes(p.status)&&p.commitments.length>0&&p.commitments.every(r=>["CLEAN","REVIEW","BLOCK"].includes(r.result))&&p.findings.every(f=>["REVIEW","BLOCK"].includes(f.severity)); if(!ok) process.exit(1); console.log("PASS commitment audit",p.status,"commitments="+p.summary.commitments);\'\n'; }
export function writeAudit(packet, out = DEFAULT_OUT) { const dir = path.join(out, `audit-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'commitment-audit.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'commitment-audit.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'commitment-audit.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-audit.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-commitment-audit.mjs [--closeout FILE|--root DIR] [--out DIR] [--max-age-days N] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const closeout = readJson(opts.closeout || findCloseout(opts.root)); const packet = auditCloseout({ closeout, maxAgeDays: opts.maxAgeDays }); const dir = writeAudit(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_COMMITMENT_AUDIT ${packet.status} commitments=${packet.summary.commitments} blocked=${packet.summary.blocked} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }
