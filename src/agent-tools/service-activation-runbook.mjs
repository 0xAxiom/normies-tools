#!/usr/bin/env node
/**
 * Convert a saved service portfolio brief into an executable local runbook.
 *
 * The runbook orders orientation, inspection, verification, and handoff steps
 * for a fresh operator. It never grants live authority: every command is
 * local-only and unsafe commands fail closed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-activation-runbooks');
const OWNERS = new Set(['owner', 'builder', 'operator', 'recipient', 'agent']);
const DECISIONS = new Set(['READY', 'REVIEW', 'BLOCK']);
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;

const read = file => fs.readFileSync(file, 'utf8');
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const result = argv[index]; if (!result || result.startsWith('--')) throw new Error(`${flag} requires a value`); return result; };

export function parseArgs(argv) {
  const opts = { brief: null, owner: 'operator', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--brief') opts.brief = path.resolve(value(argv, ++i, arg));
    else if (arg === '--owner') { opts.owner = value(argv, ++i, arg).toLowerCase(); if (!OWNERS.has(opts.owner)) throw new Error('--owner must be owner, builder, operator, recipient, or agent'); }
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && !opts.brief) throw new Error('--brief is required');
  return opts;
}

function validateBrief(brief) {
  if (brief?.schema !== 'normies.servicePortfolioBrief.v1') throw new Error('brief schema must be normies.servicePortfolioBrief.v1');
  if (!Array.isArray(brief.items) || !brief.items.length) throw new Error('brief items are required');
  for (const item of brief.items) {
    if (!/^\d+$/.test(String(item.tokenId))) throw new Error(`invalid brief token ${item.tokenId}`);
    if (!DECISIONS.has(item.status)) throw new Error(`invalid brief status ${item.tokenId}`);
    if (!/^[a-f0-9]{64}$/.test(String(item.evidence?.reviewSha256 || ''))) throw new Error(`invalid review hash ${item.tokenId}`);
  }
}

function commandFor(item) {
  const commands = Array.isArray(item.safeCommands) ? item.safeCommands.map(String) : [];
  return commands.find(command => !UNSAFE.test(command)) || `node src/agent-tools/service-lifecycle-replay.mjs --token ${item.tokenId}`;
}

export function buildRunbook({ brief, owner = 'operator', now = new Date() }) {
  if (!OWNERS.has(owner)) throw new Error('invalid owner');
  validateBrief(brief);
  const blockers = [];
  const items = brief.items.map(item => {
    const unsafe = (item.safeCommands || []).filter(command => UNSAFE.test(String(command)));
    if (unsafe.length) blockers.push(`unsafe command for token ${item.tokenId}: ${unsafe.join(', ')}`);
    if (item.status === 'BLOCK') blockers.push(`blocked brief item for token ${item.tokenId}`);
    return { tokenId: String(item.tokenId), status: item.status, attention: String(item.attention || ''), question: String(item.questions?.[0] || 'Preserve the next verifier receipt.'), command: commandFor(item), reviewSha256: item.evidence.reviewSha256, localOnly: true };
  });
  const phases = [
    { id: 'orient', title: 'Orient', purpose: 'Read the decision and boundary before touching a service lane.', stepIds: ['orient-decision'] },
    { id: 'inspect', title: 'Inspect', purpose: 'Review the highest-priority local evidence and its owner question.', stepIds: items.map(item => `inspect-${item.tokenId}`) },
    { id: 'verify', title: 'Verify', purpose: 'Run the saved local command and preserve its output as the next receipt.', stepIds: items.map(item => `verify-${item.tokenId}`) },
    { id: 'handoff', title: 'Handoff', purpose: 'Route unresolved questions to the named owner without granting live authority.', stepIds: ['handoff-owner'] },
  ];
  const steps = [
    { id: 'orient-decision', phase: 'orient', tokenId: null, action: `read the portfolio brief decision ${brief.decision}`, command: null, acceptance: 'decision and local-only boundary are understood' },
    ...items.flatMap(item => [
      { id: `inspect-${item.tokenId}`, phase: 'inspect', tokenId: item.tokenId, action: item.attention || `inspect token ${item.tokenId}`, command: null, acceptance: item.question },
      { id: `verify-${item.tokenId}`, phase: 'verify', tokenId: item.tokenId, action: `rerun local evidence for token ${item.tokenId}`, command: item.command, acceptance: `new verifier output is preserved for token ${item.tokenId}` },
    ]),
    { id: 'handoff-owner', phase: 'handoff', tokenId: null, action: `route unresolved questions to ${owner}`, command: null, acceptance: 'no live action is taken without separate operator approval' },
  ];
  const decision = blockers.length ? 'BLOCK' : brief.decision;
  const packet = {
    schema: 'normies.serviceActivationRunbook.v1', generatedAt: now.toISOString(), owner, decision,
    source: brief.source || null, sourceSha256: brief.sourceSha256 || sha(JSON.stringify(brief)),
    summary: { items: items.length, phases: phases.length, steps: steps.length, blockers: blockers.length },
    phases, steps, blockers,
    boundary: 'Offline local service runbook only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.',
    localOnly: true,
  };
  const errors = validateRunbook(packet); if (errors.length) throw new Error(errors.join('; '));
  return packet;
}

export function validateRunbook(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceActivationRunbook.v1') errors.push('schema mismatch');
  if (!DECISIONS.has(packet?.decision)) errors.push('bad decision');
  if (!OWNERS.has(packet?.owner)) errors.push('bad owner');
  if (!/^[a-f0-9]{64}$/.test(String(packet?.sourceSha256 || ''))) errors.push('bad source hash');
  if (!Array.isArray(packet?.phases) || packet.phases.length !== 4) errors.push('four phases required');
  if (!Array.isArray(packet?.steps) || !packet.steps.length) errors.push('steps required');
  if (!Array.isArray(packet?.blockers)) errors.push('blockers required');
  for (const step of packet?.steps || []) {
    if (!step.id || !step.phase || !step.acceptance) errors.push(`incomplete step ${step.id || 'unknown'}`);
    if (step.command && UNSAFE.test(step.command)) errors.push(`unsafe command ${step.id}`);
  }
  if (packet?.decision === 'BLOCK' && !packet.blockers.length) errors.push('BLOCK without blockers');
  return errors;
}

function markdown(packet) {
  const lines = ['# Normies service activation runbook', '', `Decision: **${packet.decision}**`, `Owner: ${packet.owner}`, `Generated: ${packet.generatedAt}`, '', packet.boundary, '', `Items: ${packet.summary.items} | Phases: ${packet.summary.phases} | Steps: ${packet.summary.steps} | Blockers: ${packet.summary.blockers}`, '', '## Phases', ''];
  for (const phase of packet.phases) lines.push(`### ${phase.title}`, phase.purpose, '', ...phase.stepIds.map(id => `- ${id}`), '');
  lines.push('## Ordered steps', '');
  for (const step of packet.steps) lines.push(`### ${step.id}`, `- Action: ${step.action}`, `- Acceptance: ${step.acceptance}`, `- Command: ${step.command ? `\`${step.command}\`` : 'none'}`, '');
  if (packet.blockers.length) lines.push('## Blockers', '', ...packet.blockers.map(blocker => `- ${blocker}`), '');
  return `${lines.join('\n')}\n`;
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service activation runbook</title><style>body{font:15px system-ui;max-width:1000px;margin:2rem auto;background:#111;color:#ddd}section{border:1px solid #444;padding:1rem;margin:1rem 0}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}code{color:#9cf}</style><h1>Normies service activation runbook</h1><p>Decision: <b class="${packet.decision}">${packet.decision}</b> | Owner: ${esc(packet.owner)}</p><p>${esc(packet.boundary)}</p>${packet.phases.map(phase => `<section><h2>${esc(phase.title)}</h2><p>${esc(phase.purpose)}</p><ol>${phase.stepIds.map(id => `<li>${esc(id)}</li>`).join('')}</ol></section>`).join('')}<section><h2>Ordered steps</h2>${packet.steps.map(step => `<article><h3>${esc(step.id)}</h3><p>${esc(step.action)}</p><p>Acceptance: ${esc(step.acceptance)}</p><p>Command: ${step.command ? `<code>${esc(step.command)}</code>` : 'none'}</p></article>`).join('')}</section></html>`; }
function csvText(packet) { return [['stepId','phase','tokenId','action','acceptance','command'], ...packet.steps.map(step => [step.id, step.phase, step.tokenId || '', step.action, step.acceptance, step.command || ''])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
export function writeRunbook(packet, outRoot) { const dir = path.join(outRoot, `${packet.generatedAt.slice(0, 10)}-${packet.owner}-activation-runbook`); fs.mkdirSync(dir, { recursive: true }); write(path.join(dir, 'runbook.json'), JSON.stringify(packet, null, 2) + '\n'); write(path.join(dir, 'runbook.md'), markdown(packet)); write(path.join(dir, 'runbook.csv'), csvText(packet)); write(path.join(dir, 'index.html'), html(packet)); write(path.join(dir, 'verify-runbook.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("runbook.json","utf8")); if(p.schema!=="normies.serviceActivationRunbook.v1"||!Array.isArray(p.steps)||!p.steps.length||!/^[a-f0-9]{64}$/.test(p.sourceSha256)||p.steps.some(s=>s.command&&/(--live\\b|--send\\b|--broadcast|PRIVATE_KEY|wallet\\.env|cast send)/i.test(s.command))) process.exit(1); console.log("PASS activation runbook",p.decision,p.summary.steps,"steps");\'\n', 0o755); write(path.join(dir, 'README.md'), '# Service activation runbook\n\nRead `runbook.md`, then run `./verify-runbook.sh`. This packet is local planning evidence, not live-action authority.\n'); return rel(dir); }
function load(file) { const body = read(file); const packet = JSON.parse(body); packet.source = rel(file); packet.sourceSha256 = sha(body); return packet; }
function usage() { console.log('Usage: node src/agent-tools/service-activation-runbook.mjs --brief FILE [--owner owner|builder|operator|recipient|agent] [--out DIR] [--json]'); }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildRunbook({ brief: load(opts.brief), owner: opts.owner }); packet.outputDir = writeRunbook(packet, opts.out); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_ACTIVATION_RUNBOOK ${packet.decision} items=${packet.summary.items} steps=${packet.summary.steps} output=${packet.outputDir}`); } }
  catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; }
}
