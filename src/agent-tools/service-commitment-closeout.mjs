#!/usr/bin/env node
/**
 * Close or route a saved service commitment acceptance without granting live authority.
 * Offline only: no RPC, signing, payments, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-commitment-acceptances');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-commitment-closeouts');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|claim\s+now|swap\s+now)/i;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function value(argv, index, flag) { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, acceptance: null, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--acceptance') opts.acceptance = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function findAcceptance(root) {
  if (root.endsWith('.json')) return root;
  const dirs = fs.existsSync(root) ? fs.readdirSync(root, { withFileTypes: true }).filter(x => x.isDirectory()).map(x => path.join(root, x.name)).sort() : [];
  const files = dirs.map(dir => path.join(dir, 'commitment-acceptance.json')).filter(fs.existsSync);
  if (!files.length) throw new Error('no commitment acceptance found');
  return files.at(-1);
}

function closeoutFor(row) {
  if (row.decision === 'ACCEPT' && row.evidencePresent) return 'CLOSED';
  if (row.decision === 'BLOCK' || !row.evidencePresent) return 'BLOCKED';
  return 'OPEN_REVIEW';
}

export function buildCloseout({ acceptance, now = new Date() }) {
  if (acceptance?.schema !== 'normies.serviceCommitmentAcceptance.v1') throw new Error('unsupported acceptance schema');
  if (!acceptance.localOnly || !/does not authorize/i.test(acceptance.safeBoundary || '')) throw new Error('acceptance boundary is missing');
  if (!Array.isArray(acceptance.commitments) || !acceptance.commitments.length) throw new Error('acceptance has no commitments');
  const commitments = acceptance.commitments.map(row => ({ ...row, closeout: closeoutFor(row), nextVerb: closeoutFor(row) === 'CLOSED' ? 'archive receipt' : closeoutFor(row) === 'BLOCKED' ? 'repair evidence' : 'review evidence' }));
  const summary = { commitments: commitments.length, closed: commitments.filter(x => x.closeout === 'CLOSED').length, review: commitments.filter(x => x.closeout === 'OPEN_REVIEW').length, blocked: commitments.filter(x => x.closeout === 'BLOCKED').length, missingEvidence: commitments.filter(x => !x.evidencePresent).length };
  const status = summary.blocked ? 'BLOCK' : summary.review ? 'REVIEW' : 'CLOSED';
  const packet = {
    schema: 'normies.serviceCommitmentCloseout.v1', generatedAt: now.toISOString(), source: { schema: acceptance.schema, generatedAt: acceptance.generatedAt || null, commitmentCount: acceptance.commitments.length }, status, summary,
    commitments, followUp: commitments.filter(x => x.closeout !== 'CLOSED').map(x => `Route ${x.nextVerb} for ${x.title} on Normie #${x.tokenId}.`),
    newVerb: 'Owners can close accepted service commitments while preserving review and blocked evidence as explicit follow-up.',
    safeBoundary: 'Offline closeout receipt only. This packet does not authorize wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast activity.',
    localOnly: true,
  };
  const errors = validateCloseout(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateCloseout(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceCommitmentCloseout.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/does not authorize/i.test(packet?.safeBoundary || '')) errors.push('local-only boundary required');
  if (!Array.isArray(packet?.commitments) || !packet.commitments.length) errors.push('commitments required');
  for (const row of packet?.commitments || []) {
    if (!['CLOSED', 'OPEN_REVIEW', 'BLOCKED'].includes(row.closeout)) errors.push(`invalid closeout ${row.id}`);
    if (UNSAFE.test(JSON.stringify(row))) errors.push(`unsafe commitment ${row.id}`);
  }
  return errors;
}

function markdown(packet) {
  const out = ['# Service commitment closeout', '', `Generated: ${packet.generatedAt}`, `Status: **${packet.status}**`, '', `**New verb:** ${packet.newVerb}`, '', packet.safeBoundary, '', `Commitments: ${packet.summary.commitments} | Closed: ${packet.summary.closed} | Review: ${packet.summary.review} | Blocked: ${packet.summary.blocked} | Missing evidence: ${packet.summary.missingEvidence}`, '', '## Closeout decision', '', '| Order | Closeout | Owner | Token | Commitment | Next verb | Evidence |', '|---:|---|---|---:|---|---|---|'];
  for (const row of packet.commitments) out.push(`| ${row.order ?? ''} | ${row.closeout} | ${row.owner} | #${row.tokenId} | ${row.title} | ${row.nextVerb} | ${row.evidencePresent ? row.sourcePath : 'MISSING'} |`);
  out.push('', '## Follow-up', '', ...(packet.followUp.length ? packet.followUp.map(x => `- ${x}`) : ['- All accepted commitments are closed.']), '', 'Run `./verify-closeout.sh` before trusting this packet.', '');
  return out.join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Service commitment closeout</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.CLOSED{color:#8f8}.OPEN_REVIEW{color:#fc6}.BLOCKED{color:#f88}</style><h1>Service commitment closeout</h1><p>Status: <b>${esc(packet.status)}</b> | ${packet.summary.commitments} commitments</p><p>${esc(packet.safeBoundary)}</p><table><tr><th>#</th><th>Closeout</th><th>Owner</th><th>Token</th><th>Commitment</th><th>Next verb</th><th>Evidence</th></tr>${packet.commitments.map(row => `<tr><td>${esc(row.order)}</td><td class="${esc(row.closeout)}">${esc(row.closeout)}</td><td>${esc(row.owner)}</td><td>#${esc(row.tokenId)}</td><td>${esc(row.title)}</td><td>${esc(row.nextVerb)}</td><td>${esc(row.evidencePresent ? row.sourcePath : 'MISSING')}</td></tr>`).join('')}</table>`; }
function csvText(packet) { return [['order','closeout','owner','tokenId','title','nextVerb','evidencePresent','sourcePath','sourceSha256'], ...packet.commitments.map(row => [row.order,row.closeout,row.owner,row.tokenId,row.title,row.nextVerb,row.evidencePresent,row.sourcePath || '',row.sourceSha256 || ''])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("commitment-closeout.json","utf8")); const ok=p.schema==="normies.serviceCommitmentCloseout.v1"&&p.localOnly===true&&p.commitments.length>0&&p.commitments.every(r=>["CLOSED","OPEN_REVIEW","BLOCKED"].includes(r.closeout)&&!/PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send/.test(JSON.stringify(r))); if(!ok) process.exit(1); console.log("PASS commitment closeout",p.status,"commitments="+p.commitments.length);\'\n'; }

export function writeCloseout(packet, out = DEFAULT_OUT) { const dir = path.join(out, `closeout-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'commitment-closeout.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'commitment-closeout.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'commitment-closeout.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-closeout.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-commitment-closeout.mjs [--acceptance FILE|--root DIR] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const acceptance = readJson(opts.acceptance || findAcceptance(opts.root)); const packet = buildCloseout({ acceptance }); const dir = writeCloseout(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_COMMITMENT_CLOSEOUT ${packet.status} commitments=${packet.summary.commitments} closed=${packet.summary.closed} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }
