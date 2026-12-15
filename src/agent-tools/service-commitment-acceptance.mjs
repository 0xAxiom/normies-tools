#!/usr/bin/env node
/**
 * Accept or review a saved service-commitment handoff without granting live authority.
 * Offline only: no RPC, signing, payments, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-commitment-handoffs');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-commitment-acceptances');
const ACTIONS = new Set(['BLOCK', 'REPAIR', 'VERIFY', 'PREPARE']);
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|claim\s+now|swap\s+now)/i;

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function value(argv, index, flag) { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, handoff: null, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--handoff') opts.handoff = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function findHandoff(root) {
  if (root.endsWith('.json')) return root;
  const dirs = fs.existsSync(root) ? fs.readdirSync(root, { withFileTypes: true }).filter(x => x.isDirectory()).map(x => path.join(root, x.name)).sort() : [];
  const files = dirs.map(dir => path.join(dir, 'commitment-handoff.json')).filter(fs.existsSync);
  if (!files.length) throw new Error('no commitment handoff found');
  return files.at(-1);
}

function decision(row) {
  if (!ACTIONS.has(row.action)) return 'BLOCK';
  if (!row.sourcePath || !/^[a-f0-9]{64}$/.test(String(row.sourceSha256 || ''))) return 'BLOCK';
  if (row.action === 'BLOCK' || row.action === 'REPAIR') return 'REVIEW';
  return 'ACCEPT';
}

export function buildAcceptance({ handoff, now = new Date() }) {
  if (handoff?.schema !== 'normies.serviceCommitmentHandoff.v1') throw new Error('unsupported handoff schema');
  if (!handoff.localOnly || !/does not authorize/i.test(handoff.safeBoundary || '')) throw new Error('handoff boundary is missing');
  if (!Array.isArray(handoff.commitments) || !handoff.commitments.length) throw new Error('handoff has no commitments');
  const commitments = handoff.commitments.map(row => ({ ...row, decision: decision(row), evidencePresent: Boolean(row.sourcePath && /^[a-f0-9]{64}$/.test(String(row.sourceSha256 || ''))) }));
  const summary = { commitments: commitments.length, accepted: commitments.filter(x => x.decision === 'ACCEPT').length, review: commitments.filter(x => x.decision === 'REVIEW').length, blocked: commitments.filter(x => x.decision === 'BLOCK').length, missingEvidence: commitments.filter(x => !x.evidencePresent).length };
  const status = summary.blocked ? 'BLOCK' : summary.review ? 'REVIEW' : 'ACCEPT';
  const packet = {
    schema: 'normies.serviceCommitmentAcceptance.v1', generatedAt: now.toISOString(), source: { schema: handoff.schema, generatedAt: handoff.generatedAt || null, commitmentCount: handoff.commitments.length }, status, summary,
    commitments, questions: commitments.filter(x => x.decision !== 'ACCEPT').map(x => `What evidence closes ${x.title} for Normie #${x.tokenId}?`),
    acceptance: ['Every accepted commitment has a source path and SHA-256.', 'Review and blocked rows remain operator questions, not permissions.', 'A separate operator must decide any live action outside this packet.'],
    newVerb: 'Owners can accept, review, or block a saved service commitment handoff before live work.',
    safeBoundary: 'Offline acceptance receipt only. This packet does not authorize wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast activity.',
    localOnly: true,
  };
  const errors = validateAcceptance(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateAcceptance(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceCommitmentAcceptance.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/does not authorize/i.test(packet?.safeBoundary || '')) errors.push('local-only boundary required');
  if (!Array.isArray(packet?.commitments) || !packet.commitments.length) errors.push('commitments required');
  for (const row of packet?.commitments || []) {
    if (!['ACCEPT', 'REVIEW', 'BLOCK'].includes(row.decision)) errors.push(`invalid decision ${row.id}`);
    if (row.evidencePresent && (!row.sourcePath || !/^[a-f0-9]{64}$/.test(String(row.sourceSha256)))) errors.push(`invalid evidence ${row.id}`);
    if (UNSAFE.test(JSON.stringify(row))) errors.push(`unsafe commitment ${row.id}`);
  }
  return errors;
}

function markdown(packet) {
  const out = ['# Service commitment acceptance', '', `Generated: ${packet.generatedAt}`, `Status: **${packet.status}**`, '', `**New verb:** ${packet.newVerb}`, '', packet.safeBoundary, '', `Commitments: ${packet.summary.commitments} | Accepted: ${packet.summary.accepted} | Review: ${packet.summary.review} | Blocked: ${packet.summary.blocked} | Missing evidence: ${packet.summary.missingEvidence}`, '', '## Acceptance decision', '', '| Order | Decision | Priority | Token | Owner | Commitment | Evidence |', '|---:|---|---|---:|---|---|---|'];
  for (const row of packet.commitments) out.push(`| ${row.order} | ${row.decision} | ${row.priority} | #${row.tokenId} | ${row.owner} | ${row.title} | ${row.evidencePresent ? row.sourcePath : 'MISSING'} |`);
  out.push('', '## Recipient acceptance', '', ...packet.acceptance.map(x => `- ${x}`), '', '## Questions', '', ...(packet.questions.length ? packet.questions.map(x => `- ${x}`) : ['- None']), '', 'Run `./verify-acceptance.sh` before trusting this packet.', '');
  return out.join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Service commitment acceptance</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.ACCEPT{color:#8f8}.REVIEW{color:#fc6}.BLOCK{color:#f88}</style><h1>Service commitment acceptance</h1><p>Status: <b>${esc(packet.status)}</b> | ${packet.summary.commitments} commitments</p><p>${esc(packet.safeBoundary)}</p><table><tr><th>#</th><th>Decision</th><th>Priority</th><th>Token</th><th>Owner</th><th>Commitment</th><th>Evidence</th></tr>${packet.commitments.map(row => `<tr><td>${row.order}</td><td class="${esc(row.decision)}">${esc(row.decision)}</td><td>${esc(row.priority)}</td><td>#${esc(row.tokenId)}</td><td>${esc(row.owner)}</td><td>${esc(row.title)}</td><td>${esc(row.evidencePresent ? row.sourcePath : 'MISSING')}</td></tr>`).join('')}</table>`; }
function csvText(packet) { return [['order','decision','priority','tokenId','owner','title','evidencePresent','sourcePath','sourceSha256'], ...packet.commitments.map(row => [row.order,row.decision,row.priority,row.tokenId,row.owner,row.title,row.evidencePresent,row.sourcePath || '',row.sourceSha256 || ''])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("commitment-acceptance.json","utf8")); const ok=p.schema==="normies.serviceCommitmentAcceptance.v1"&&p.localOnly===true&&p.commitments.length>0&&p.commitments.every(r=>["ACCEPT","REVIEW","BLOCK"].includes(r.decision)&&!/PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send/.test(JSON.stringify(r))); if(!ok) process.exit(1); console.log("PASS commitment acceptance",p.status,"commitments="+p.commitments.length);\'\n'; }

export function writeAcceptance(packet, out = DEFAULT_OUT) { const dir = path.join(out, `acceptance-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'commitment-acceptance.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'commitment-acceptance.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'commitment-acceptance.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-acceptance.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-commitment-acceptance.mjs [--handoff FILE|--root DIR] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const handoff = readJson(opts.handoff || findHandoff(opts.root)); const packet = buildAcceptance({ handoff }); const dir = writeAcceptance(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_COMMITMENT_ACCEPTANCE ${packet.status} commitments=${packet.summary.commitments} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }
