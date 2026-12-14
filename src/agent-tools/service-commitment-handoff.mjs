#!/usr/bin/env node
/**
 * Package saved service commitments into a recipient-ready local handoff.
 * Offline only: no RPC, signing, payments, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-commitment-ledgers');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-commitment-handoffs');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|claim\s+now|swap\s+now)/i;
const PRIORITY = { P0: 0, P1: 1, P2: 2 };
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function value(argv, index, flag) { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file, out);
    else if (entry.name === 'commitment-ledger.json') out.push(file);
  }
  return out;
}
function horizonFor(due, now) {
  const date = new Date(`${String(due ?? '').slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return 'undated';
  const today = new Date(now); today.setUTCHours(0, 0, 0, 0);
  const days = Math.ceil((date - today) / 86400000);
  return days < 0 ? 'overdue' : days <= 7 ? 'next7Days' : 'later';
}
function actionFor(row) {
  if (row.status === 'BLOCK' || row.laneStatus === 'BLOCK') return 'BLOCK';
  if (row.horizon === 'overdue') return 'REPAIR';
  if (row.horizon === 'next7Days') return 'VERIFY';
  return 'PREPARE';
}

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, token: null, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--token') { opts.token = value(argv, ++i, arg); if (!/^\d+$/.test(opts.token)) throw new Error('--token must be numeric'); }
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

export function loadLedgers(root = DEFAULT_ROOT) {
  return walk(root).sort().map(file => ({ file, raw: fs.readFileSync(file, 'utf8'), packet: readJson(file) }))
    .filter(item => item.packet?.schema === 'normies.serviceCommitmentLedger.v1');
}

export function buildHandoff({ ledgers, token = null, now = new Date() }) {
  const selected = ledgers.flatMap(({ file, raw, packet }) => (packet.lanes || [])
    .filter(lane => token === null || String(lane.tokenId) === String(token))
    .flatMap(lane => (lane.commitments || []).map(commitment => {
      const row = { ...commitment, tokenId: String(commitment.tokenId ?? lane.tokenId), normieName: lane.normieName || `Normie #${lane.tokenId}`, laneStatus: lane.status, owner: commitment.owner || lane.owner || 'unassigned', horizon: horizonFor(commitment.due, now), action: actionFor({ ...commitment, laneStatus: lane.status, horizon: horizonFor(commitment.due, now) }), sourcePath: rel(file), sourceSha256: sha256(raw) };
      return row;
    })));
  if (!selected.length) throw new Error(token === null ? 'no commitment ledgers matched' : `no commitments matched token ${token}`);
  if (selected.some(row => UNSAFE.test(JSON.stringify(row)))) throw new Error('unsafe commitment evidence cannot be handed off');
  selected.sort((a, b) => PRIORITY[a.priority] - PRIORITY[b.priority] || ({ BLOCK: 0, REPAIR: 1, VERIFY: 2, PREPARE: 3 }[a.action] - { BLOCK: 0, REPAIR: 1, VERIFY: 2, PREPARE: 3 }[b.action]) || String(a.due ?? '').localeCompare(String(b.due ?? '')) || String(a.id).localeCompare(String(b.id)));
  const owners = [...new Set(selected.map(row => row.owner))].sort();
  const questions = selected.filter(row => row.action === 'BLOCK' || row.action === 'REPAIR').map(row => `What evidence closes ${row.title} for Normie #${row.tokenId}?`);
  const packet = {
    schema: 'normies.serviceCommitmentHandoff.v1', generatedAt: now.toISOString(), selector: { token },
    status: selected.some(row => row.action === 'BLOCK') ? 'BLOCK' : selected.some(row => row.action === 'REPAIR') ? 'REVIEW' : 'READY',
    summary: { commitments: selected.length, owners: owners.length, overdue: selected.filter(row => row.horizon === 'overdue').length, blocked: selected.filter(row => row.action === 'BLOCK').length, repair: selected.filter(row => row.action === 'REPAIR').length, verify: selected.filter(row => row.action === 'VERIFY').length, prepare: selected.filter(row => row.action === 'PREPARE').length },
    recipient: { owners, questions, acceptance: ['Every commitment has a local source hash.', 'Every command is reviewable and contains no live authority flag.', 'The recipient records ACCEPT, REVIEW, or BLOCK before any separate operator action.'] },
    commitments: selected.map((row, index) => ({ order: index + 1, ...row, acceptance: row.acceptance || row.proof || 'Read the named local evidence and record the verifier result.' })),
    newVerb: 'Owners can hand off a bounded service commitment queue with evidence, acceptance checks, and safe reruns.',
    safeBoundary: 'Offline handoff packet only. This packet does not authorize wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast activity.',
    localOnly: true,
  };
  const errors = validateHandoff(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateHandoff(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceCommitmentHandoff.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/does not authorize/i.test(packet?.safeBoundary || '')) errors.push('local-only boundary required');
  if (!Array.isArray(packet?.commitments) || !packet.commitments.length) errors.push('commitments required');
  for (const row of packet?.commitments || []) {
    if (!/^\d+$/.test(String(row.tokenId)) || !row.id || !row.sourcePath || !/^[a-f0-9]{64}$/.test(row.sourceSha256)) errors.push(`invalid commitment ${row.id}`);
    if (!['BLOCK', 'REPAIR', 'VERIFY', 'PREPARE'].includes(row.action)) errors.push(`invalid action ${row.id}`);
    if (UNSAFE.test(JSON.stringify(row))) errors.push(`unsafe commitment ${row.id}`);
  }
  return errors;
}

function markdown(packet) {
  const lines = [`# Normies service commitment handoff`, '', `Generated: ${packet.generatedAt}`, `Status: **${packet.status}**`, '', `**New verb:** ${packet.newVerb}`, '', packet.safeBoundary, '', `Commitments: ${packet.summary.commitments} | Blocked: ${packet.summary.blocked} | Repair: ${packet.summary.repair} | Verify: ${packet.summary.verify} | Prepare: ${packet.summary.prepare}`, '', '## Recipient acceptance', '', ...packet.recipient.acceptance.map(item => `- ${item}`), '', '## Queue', '', '| Order | Action | Priority | Token | Owner | Commitment | Acceptance |', '|---:|---|---|---:|---|---|---|'];
  for (const row of packet.commitments) lines.push(`| ${row.order} | ${row.action} | ${row.priority} | #${row.tokenId} | ${row.owner} | ${row.title} | ${row.acceptance} |`);
  lines.push('', '## Owner questions', '', ...(packet.recipient.questions.length ? packet.recipient.questions.map(q => `- ${q}`) : ['- None']), '', 'Run `./verify-handoff.sh` before trusting this packet.', '');
  return lines.join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service commitment handoff</title><style>body{font:15px system-ui;max-width:1250px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REPAIR{color:#fc6}.VERIFY{color:#9cf}.PREPARE{color:#8f8}</style><h1>Normies service commitment handoff</h1><p>Status: <b>${esc(packet.status)}</b> | ${packet.summary.commitments} commitments</p><p>${esc(packet.safeBoundary)}</p><table><tr><th>#</th><th>Action</th><th>Priority</th><th>Token</th><th>Owner</th><th>Commitment</th><th>Acceptance</th></tr>${packet.commitments.map(row => `<tr><td>${row.order}</td><td class="${esc(row.action)}">${esc(row.action)}</td><td>${esc(row.priority)}</td><td>#${esc(row.tokenId)}</td><td>${esc(row.owner)}</td><td>${esc(row.title)}</td><td>${esc(row.acceptance)}</td></tr>`).join('')}</table>`; }
function csvText(packet) { return [['order','action','priority','tokenId','owner','title','acceptance','sourcePath','sourceSha256'], ...packet.commitments.map(row => [row.order,row.action,row.priority,row.tokenId,row.owner,row.title,row.acceptance,row.sourcePath,row.sourceSha256])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("commitment-handoff.json","utf8")); const ok=p.schema==="normies.serviceCommitmentHandoff.v1"&&p.localOnly===true&&p.commitments.length>0&&p.commitments.every(r=>["BLOCK","REPAIR","VERIFY","PREPARE"].includes(r.action)&&/^[a-f0-9]{64}$/.test(r.sourceSha256)&&!/PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send/.test(JSON.stringify(r))); if(!ok) process.exit(1); console.log("PASS commitment handoff",p.status,"commitments="+p.commitments.length);\'\n'; }
export function writeHandoff(packet, out = DEFAULT_OUT) { const dir = path.join(out, `handoff-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'commitment-handoff.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'commitment-handoff.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'commitment-handoff.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-handoff.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-commitment-handoff.mjs [--root DIR] [--token ID] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildHandoff({ ledgers: loadLedgers(opts.root), token: opts.token }); const dir = writeHandoff(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_COMMITMENT_HANDOFF ${packet.status} commitments=${packet.summary.commitments} blocked=${packet.summary.blocked} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }
