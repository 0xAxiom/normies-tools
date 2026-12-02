#!/usr/bin/env node
/** Offline recipient acceptance gate for a service portfolio handoff. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-acceptance');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const read = file => fs.readFileSync(file, 'utf8');
const exists = file => { try { return fs.existsSync(file); } catch { return false; } };
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const result = argv[index]; if (!result || result.startsWith('--')) throw new Error(`${flag} requires a value`); return result; };

export function parseArgs(argv) {
  const opts = { handoff: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--handoff') opts.handoff = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && !opts.handoff) throw new Error('--handoff is required');
  return opts;
}

export function readHandoff(file) {
  if (!exists(file)) throw new Error(`handoff file not found: ${file}`);
  let handoff;
  try { handoff = JSON.parse(read(file)); } catch (error) { throw new Error(`invalid handoff JSON: ${error.message}`); }
  if (handoff?.schema !== 'normies.servicePortfolioHandoff.v1' || !handoff.localOnly) throw new Error('invalid local service portfolio handoff');
  if (!Array.isArray(handoff.laneQueue) || !Array.isArray(handoff.safeCommands)) throw new Error('handoff queue and commands are required');
  return handoff;
}

function check(kind, result, detail, nextVerb) { return { kind, result, detail, nextVerb }; }

export function buildAcceptance({ handoff, now = new Date() }) {
  if (!handoff || handoff.schema !== 'normies.servicePortfolioHandoff.v1' || !handoff.localOnly) throw new Error('a local service portfolio handoff is required');
  const blocked = handoff.laneQueue.filter(row => row.status === 'BLOCK');
  const stale = handoff.laneQueue.filter(row => row.stale || row.status === 'REVIEW');
  const unsafe = [...(handoff.safeCommands || []), ...(handoff.nextVerbs || [])].filter(value => UNSAFE.test(value));
  const checks = [
    check('handoff-boundary', /not .*authority/i.test(handoff.boundary || '') ? 'PASS' : 'FAIL', 'Handoff must explicitly deny live authority.', 'repair the handoff boundary text'),
    check('source-binding', /^[a-f0-9]{64}$/.test(handoff.digest?.sha256 || '') ? 'PASS' : 'FAIL', 'Digest hash must be a 64-character hexadecimal binding.', 'regenerate the digest and handoff'),
    check('blocked-lane', blocked.length ? 'FAIL' : 'PASS', `${blocked.length} blocked lane(s) remain in the queue.`, blocked.length ? `inspect blocked evidence for token ${blocked[0].tokenId}` : 'review the lane queue'),
    check('stale-review', stale.length ? 'REVIEW' : 'PASS', `${stale.length} lane(s) require review or refresh.`, stale.length ? `rerun the smallest local verifier for token ${stale[0].tokenId}` : 'verify the current service packets'),
    check('command-safety', unsafe.length ? 'FAIL' : 'PASS', unsafe.length ? `${unsafe.length} unsafe command or verb detected.` : 'No unsafe command or verb detected.', unsafe.length ? 'remove the unsafe live-action shape and rerun locally' : 'run the listed safe commands after review'),
  ];
  const blockers = checks.filter(item => item.result === 'FAIL');
  const decision = blockers.length ? 'REFUSE' : stale.length || handoff.status === 'REVIEW' ? 'REVIEW' : 'ACCEPT';
  const repairQueue = [...blocked.map(row => ({ tokenId: String(row.tokenId), reason: 'blocked-lane', nextVerb: `inspect blocked evidence for token ${row.tokenId}` })), ...stale.filter(row => !blocked.includes(row)).map(row => ({ tokenId: String(row.tokenId), reason: 'stale-or-review', nextVerb: `rerun the smallest local verifier for token ${row.tokenId}` }))];
  const packet = {
    schema: 'normies.servicePortfolioAcceptance.v1', generatedAt: now.toISOString(), decision,
    handoff: { source: handoff.outputDir || null, digestSha256: handoff.digest.sha256, generatedAt: handoff.generatedAt },
    summary: { lanes: handoff.laneQueue.length, checks: checks.length, blockers: blockers.length, reviewItems: stale.length, repairs: repairQueue.length },
    checks, repairQueue,
    safeCommands: ['node src/agent-tools/service-portfolio-handoff.mjs --help', ...repairQueue.slice(0, 5).map(row => `node src/agent-tools/service-portfolio-review.mjs --token ${row.tokenId}`)],
    boundary: 'Offline local service portfolio acceptance only. This decision is review context, not wallet, signer, facilitator, custody, spend authority, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
  const errors = validateAcceptance(packet);
  if (errors.length) throw new Error(errors.join('; '));
  return packet;
}

export function validateAcceptance(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioAcceptance.v1') errors.push('schema mismatch');
  if (!packet?.localOnly) errors.push('localOnly boundary required');
  if (!/^(ACCEPT|REVIEW|REFUSE)$/.test(packet?.decision || '')) errors.push('invalid decision');
  if (!/^[a-f0-9]{64}$/.test(packet?.handoff?.digestSha256 || '')) errors.push('digest hash required');
  if (!Array.isArray(packet?.checks) || !Array.isArray(packet?.repairQueue)) errors.push('acceptance arrays required');
  for (const item of packet?.checks || []) if (!/^(PASS|REVIEW|FAIL)$/.test(item.result) || !item.kind || !item.detail || !item.nextVerb) errors.push(`invalid check ${item.kind}`);
  for (const command of [...(packet?.safeCommands || []), ...(packet?.checks || []).map(item => item.nextVerb)]) if (UNSAFE.test(command)) errors.push(`unsafe command or verb: ${command}`);
  if (UNSAFE.test(packet?.boundary || '')) errors.push('unsafe boundary');
  return errors;
}

function markdown(packet) { return ['# Normies service portfolio acceptance', '', `Decision: **${packet.decision}**`, `Generated: ${packet.generatedAt}`, '', packet.boundary, '', `Lanes: ${packet.summary.lanes} | Checks: ${packet.summary.checks} | Blockers: ${packet.summary.blockers} | Review items: ${packet.summary.reviewItems}`, '', '## Checks', '', '| Kind | Result | Detail | Next verb |', '|---|---|---|---|', ...packet.checks.map(item => `| ${item.kind} | ${item.result} | ${item.detail} | ${item.nextVerb} |`), '', '## Repair queue', '', ...packet.repairQueue.map(row => `- #${row.tokenId}: ${row.reason}; ${row.nextVerb}`), '', '## Safe reruns', '', ...packet.safeCommands.map(command => `- \`${command}\``), ''].join('\n'); }
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio acceptance</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.FAIL{color:#f88}.REVIEW{color:#fc6}.PASS{color:#8f8}</style><h1>Normies service portfolio acceptance</h1><p>Decision: <b>${esc(packet.decision)}</b> | Lanes: ${packet.summary.lanes} | Blockers: ${packet.summary.blockers}</p><p>${esc(packet.boundary)}</p><table><tr><th>Kind</th><th>Result</th><th>Detail</th><th>Next verb</th></tr>${packet.checks.map(item => `<tr><td>${esc(item.kind)}</td><td class="${esc(item.result)}">${esc(item.result)}</td><td>${esc(item.detail)}</td><td>${esc(item.nextVerb)}</td></tr>`).join('')}</table><h2>Repair queue</h2><ul>${packet.repairQueue.map(row => `<li>#${esc(row.tokenId)}: ${esc(row.nextVerb)}</li>`).join('')}</ul>`; }
function csvText(packet) { return [['kind','result','detail','nextVerb'], ...packet.checks.map(item => [item.kind,item.result,item.detail,item.nextVerb])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }

export function writeAcceptance(packet, out) {
  const dir = path.join(out, `acceptance-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'acceptance.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'OPEN_ME.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'checks.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet));
  fs.writeFileSync(path.join(dir, 'verify-acceptance.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("acceptance.json","utf8")); if(p.schema!=="normies.servicePortfolioAcceptance.v1"||!p.localOnly||!/^(ACCEPT|REVIEW|REFUSE)$/.test(p.decision)||p.checks.length<1) process.exit(1); console.log("PASS service portfolio acceptance",p.decision,p.summary.blockers,"blockers");\'\n', { mode: 0o755 });
  return rel(dir);
}
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-acceptance.mjs --handoff FILE [--out DIR] [--json]'); }

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const handoff = readHandoff(opts.handoff); const packet = buildAcceptance({ handoff }); packet.outputDir = writeAcceptance(packet, opts.out); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_PORTFOLIO_ACCEPTANCE ${packet.decision} blockers=${packet.summary.blockers} output=${packet.outputDir}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}
