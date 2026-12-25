#!/usr/bin/env node
/**
 * Offline decision log for a saved Normies service portfolio.
 *
 * Converts the latest scorecard, alert board, and commitment ledger into
 * explicit OPEN / HOLD / CLOSE decisions with acceptance checks and safe
 * local reruns. It never authorizes wallets, signers, spend, deployment,
 * posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-portfolio-decision-logs');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const read = file => fs.readFileSync(file, 'utf8');
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const entries = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };

function argValue(argv, index, flag) { const value = argv[index]; if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`); return value; }
export function parseArgs(argv) {
  const opts = { root: DATA, out: DEFAULT_OUT, token: null, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--token') opts.token = argValue(argv, ++i, arg).replace(/^token-/, '');
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && opts.token !== null && !/^\d+$/.test(opts.token)) throw new Error('--token must be numeric');
  return opts;
}

function latestJson(root, directory, fileNames, token = null) {
  const base = path.join(root, directory);
  const names = Array.isArray(fileNames) ? fileNames : [fileNames];
  const candidates = entries(base).filter(e => e.isDirectory()).flatMap(e => names.map(name => path.join(base, e.name, name))).filter(file => fs.existsSync(file));
  const tokenScoped = candidates.filter(file => file.includes(`token-${token}-`) || file.includes(`-${token}-`));
  return (token && tokenScoped.length ? tokenScoped : candidates).sort().at(-1) || null;
}
function loadSources(root, token) {
  const specs = [
    ['service-portfolio-scorecards', ['portfolio-scorecard.json'], 'scorecard'],
    ['service-portfolio-alerts', ['alerts.json', 'portfolio-alerts.json'], 'alerts'],
    ['service-commitment-ledgers', 'commitment-ledger.json', 'commitments'],
  ];
  return specs.map(([directory, fileName, kind]) => ({ file: latestJson(root, directory, fileName, token), kind })).filter(item => item.file);
}
function lanesFrom(packet, kind) {
  if (kind === 'scorecard') return (packet.lanes || []).map(l => ({ tokenId: String(l.tokenId), status: String(l.status || 'UNKNOWN').toUpperCase(), blocked: Number(l.blockedPackets ?? l.blocked ?? 0), stale: Boolean(l.stale), issue: l.nextVerb || l.issue || 'inspect scorecard evidence', owner: l.owner || 'operator', sourceKind: kind }));
  if (kind === 'alerts') return (packet.alerts || packet.lanes || []).map(l => ({ tokenId: String(l.tokenId), status: String(l.status || l.severity || 'REVIEW').toUpperCase(), blocked: Number(l.blocked || 0), stale: Boolean(l.stale), issue: l.summary || l.issue || l.nextVerb || 'review alert evidence', owner: l.owner || 'operator', sourceKind: kind }));
  return (packet.lanes || []).map(l => ({ tokenId: String(l.tokenId), status: String(l.status || 'REVIEW').toUpperCase(), blocked: Number(l.overdue || l.blocked || 0), stale: Boolean(l.overdue), issue: l.commitment || l.nextVerb || 'review commitment evidence', owner: l.owner || packet.owner || 'operator', sourceKind: kind }));
}
function decisionFor(items) {
  const blocked = items.some(i => i.status === 'BLOCK' || i.blocked > 0);
  const stale = items.some(i => i.stale);
  if (blocked) return 'HOLD';
  if (stale || items.some(i => i.status === 'REVIEW' || i.status === 'OPEN')) return 'OPEN';
  return 'CLOSE';
}
export function buildDecisionLog({ lanes, sourceFiles = [], now = new Date() } = {}) {
  if (!Array.isArray(lanes) || !lanes.length) throw new Error('at least one service lane is required');
  const grouped = new Map();
  for (const lane of lanes) {
    if (!/^\d+$/.test(String(lane.tokenId))) throw new Error(`invalid tokenId ${lane.tokenId}`);
    const key = String(lane.tokenId);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(lane);
  }
  const decisions = [...grouped.entries()].map(([tokenId, items]) => {
    const decision = decisionFor(items);
    const reasons = [...new Set(items.map(i => i.issue).filter(Boolean))].slice(0, 4);
    const acceptance = decision === 'HOLD' ? ['remove blocked evidence', 'rerun the failing local verifier', 're-open this decision after the packet hash changes'] : decision === 'OPEN' ? ['resolve stale or review findings', 'rerun the affected local packet', 'record the new evidence hash'] : ['preserve the current packet hashes', 'verify no new alerts before handoff'];
    return { tokenId, decision, owner: items.find(i => i.owner)?.owner || 'operator', reasons, acceptance, safeCommand: `node src/agent-tools/service-portfolio-review.mjs --token ${tokenId}`, evidenceKinds: [...new Set(items.map(i => i.sourceKind))] };
  }).sort((a, b) => ({ HOLD: 0, OPEN: 1, CLOSE: 2 }[a.decision] - ({ HOLD: 0, OPEN: 1, CLOSE: 2 }[b.decision]) || Number(a.tokenId) - Number(b.tokenId)));
  const summary = { lanes: decisions.length, hold: decisions.filter(d => d.decision === 'HOLD').length, open: decisions.filter(d => d.decision === 'OPEN').length, close: decisions.filter(d => d.decision === 'CLOSE').length };
  const packet = { schema: 'normies.servicePortfolioDecisionLog.v1', generatedAt: now.toISOString(), status: summary.hold ? 'HOLD' : summary.open ? 'OPEN' : 'CLOSED', summary, decisions, sourceFiles, newVerb: 'Owners can turn saved service evidence into explicit portfolio decisions with acceptance checks.', boundary: 'Offline portfolio decision log only. No wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.', localOnly: true };
  const errors = validateDecisionLog(packet);
  if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}
export function validateDecisionLog(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioDecisionLog.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/No wallet.*authority/i.test(packet?.boundary || '')) errors.push('local-only boundary required');
  if (!packet?.summary || !Array.isArray(packet?.decisions) || !packet.decisions.length) errors.push('decision fields required');
  for (const d of packet?.decisions || []) {
    if (!/^\d+$/.test(d.tokenId)) errors.push(`invalid token ${d.tokenId}`);
    if (!['HOLD', 'OPEN', 'CLOSE'].includes(d.decision)) errors.push(`invalid decision ${d.tokenId}`);
    if (!Array.isArray(d.acceptance) || !d.acceptance.length) errors.push(`missing acceptance ${d.tokenId}`);
    if (UNSAFE.test(JSON.stringify(d))) errors.push(`unsafe decision ${d.tokenId}`);
  }
  if (UNSAFE.test(JSON.stringify(packet?.sourceFiles || []))) errors.push('unsafe source');
  return errors;
}
function markdown(packet) { return ['# Normies service portfolio decision log', '', `Generated: ${packet.generatedAt}`, `Status: **${packet.status}**`, '', packet.boundary, '', `**New verb:** ${packet.newVerb}`, '', `Lanes: ${packet.summary.lanes} | Hold: ${packet.summary.hold} | Open: ${packet.summary.open} | Close: ${packet.summary.close}`, '', '| Token | Decision | Owner | Reasons |', '|---:|---|---|---|', ...packet.decisions.map(d => `| #${d.tokenId} | ${d.decision} | ${d.owner} | ${d.reasons.join('; ')} |`), '', '## Acceptance checks', ...packet.decisions.flatMap(d => [`### #${d.tokenId} ${d.decision}`, ...d.acceptance.map(a => `- ${a}`), `- Safe rerun: \`${d.safeCommand}\``]), '', '## Source packets', ...(packet.sourceFiles.length ? packet.sourceFiles.map(s => `- ${s.file} (${s.sha256})`) : ['- direct input']), ''].join('\n'); }
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio decision log</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.6rem;border-bottom:1px solid #444;text-align:left}.HOLD{color:#f88}.OPEN{color:#fc6}.CLOSE{color:#8f8}</style><h1>Normies service portfolio decision log</h1><p>Status: <b>${esc(packet.status)}</b> | Hold: ${packet.summary.hold} | Open: ${packet.summary.open} | Close: ${packet.summary.close}</p><p>${esc(packet.boundary)}</p><table><tr><th>Token</th><th>Decision</th><th>Owner</th><th>Reasons</th></tr>${packet.decisions.map(d => `<tr><td>#${esc(d.tokenId)}</td><td class="${d.decision}">${d.decision}</td><td>${esc(d.owner)}</td><td>${esc(d.reasons.join('; '))}</td></tr>`).join('')}</table><h2>Acceptance checks</h2>${packet.decisions.map(d => `<h3>#${esc(d.tokenId)} ${d.decision}</h3><ul>${d.acceptance.map(a => `<li>${esc(a)}</li>`).join('')}</ul><code>${esc(d.safeCommand)}</code>`).join('')}`; }
function csvText(packet) { return [['tokenId','decision','owner','reasons','acceptance','safeCommand'], ...packet.decisions.map(d => [d.tokenId,d.decision,d.owner,d.reasons.join('|'),d.acceptance.join('|'),d.safeCommand])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("decision-log.json","utf8")); const unsafe=/(PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send)/i; const ok=p.schema==="normies.servicePortfolioDecisionLog.v1"&&p.localOnly&&p.decisions.length>0&&p.decisions.every(d=>["HOLD","OPEN","CLOSE"].includes(d.decision))&&!unsafe.test(JSON.stringify(p)); if(!ok) process.exit(1); console.log("PASS decision log",p.status,p.summary.lanes,"lanes");\'\n'; }
export function writeDecisionLog(packet, out = DEFAULT_OUT) { const dir = path.join(out, `decision-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'decision-log.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'decision-log.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'decision-log.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-decision-log.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-decision-log.mjs [--root DIR] [--token ID] [--out DIR] [--json]'); }
function main() { const opts = parseArgs(process.argv.slice(2)); if (opts.help) return usage(); const sources = loadSources(opts.root, opts.token); if (!sources.length) throw new Error('no scorecard, alert, or commitment packets found for the selected scope'); const lanes = sources.flatMap(s => lanesFrom(JSON.parse(read(s.file)), s.kind)).filter(l => !opts.token || l.tokenId === opts.token); if (!lanes.length) throw new Error('no service lanes found for the selected scope'); const sourceFiles = sources.map(s => ({ file: rel(s.file), sha256: sha256(read(s.file)) })); const packet = buildDecisionLog({ lanes, sourceFiles }); const outputDir = writeDecisionLog(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(outputDir) }, null, 2) : `SERVICE_PORTFOLIO_DECISION_LOG ${packet.status} lanes=${packet.summary.lanes} hold=${packet.summary.hold} output=${rel(outputDir)}`); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { main(); } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; } }
