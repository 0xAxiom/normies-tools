#!/usr/bin/env node
/**
 * Turn a saved service portfolio dashboard into a five-minute operator briefing.
 *
 * The room converts evidence into decisions, questions, agenda prompts, and
 * safe local reruns. It is offline-only and never authorizes wallet, signer,
 * custody, spend, deployment, posting, or broadcast activity.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-briefing-rooms');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const result = argv[index]; if (!result || result.startsWith('--')) throw new Error(`${flag} requires a value`); return result; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function findLatest(root, fileName, schema) {
  const files = [];
  const walk = dir => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile() && entry.name === fileName) files.push(file);
    }
  };
  walk(root);
  const packets = files.map(file => {
    const raw = fs.readFileSync(file, 'utf8');
    let packet;
    try { packet = JSON.parse(raw); } catch { throw new Error(`invalid JSON: ${file}`); }
    if (packet?.schema !== schema || !packet.generatedAt || Number.isNaN(Date.parse(packet.generatedAt))) throw new Error(`invalid ${schema} packet: ${file}`);
    return { file, packet, generatedAt: packet.generatedAt, sha256: sha256(raw) };
  }).sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt));
  if (!packets.length) throw new Error(`no ${schema} packet found under ${root}`);
  return packets[0];
}

function decisionForLane(lane) {
  const tokenId = String(lane.tokenId);
  const status = String(lane.status || 'UNKNOWN').toUpperCase();
  const alerts = Array.isArray(lane.alerts) ? lane.alerts : [];
  const severity = alerts.some(a => String(a.severity).toUpperCase() === 'HIGH') ? 'HIGH' : alerts.length ? 'MEDIUM' : 'LOW';
  if (status === 'BLOCK') return { tokenId, status, severity, decision: 'REPAIR', title: `Repair evidence for token ${tokenId}`, reason: alerts[0]?.title || 'The dashboard marks this lane blocked.', nextVerb: lane.nextVerb || `inspect local evidence for token ${tokenId}`, question: `What local evidence must change before token ${tokenId} can leave BLOCK?` };
  if (status === 'REVIEW') return { tokenId, status, severity, decision: 'REVIEW', title: `Review evidence for token ${tokenId}`, reason: alerts[0]?.title || 'The dashboard marks this lane for review.', nextVerb: lane.nextVerb || `review local evidence for token ${tokenId}`, question: `Which missing or stale receipt keeps token ${tokenId} in REVIEW?` };
  return { tokenId, status, severity, decision: 'HANDOFF', title: `Handoff ready evidence for token ${tokenId}`, reason: 'The lane is ready in the saved dashboard.', nextVerb: lane.nextVerb || `handoff local evidence for token ${tokenId}`, question: `What recipient check should confirm token ${tokenId} is ready?` };
}

export function buildBriefing({ root = DEFAULT_ROOT, now = new Date() } = {}) {
  const dashboard = findLatest(root, 'portfolio-dashboard.json', 'normies.servicePortfolioDashboard.v1');
  let attention = null;
  try { attention = findLatest(root, 'attention-diff.json', 'normies.servicePortfolioAttentionDiff.v1'); } catch (error) { if (!String(error.message).startsWith('no ')) throw error; }
  const decisions = (dashboard.packet.lanes || []).filter(lane => /^\d+$/.test(String(lane.tokenId))).map(decisionForLane).sort((a, b) => ({ REPAIR: 0, REVIEW: 1, HANDOFF: 2 }[a.decision] - ({ REPAIR: 0, REVIEW: 1, HANDOFF: 2 }[b.decision]) || Number(a.tokenId) - Number(b.tokenId)));
  const moves = attention?.packet?.summary?.attentionMoves || 0;
  const status = decisions.some(d => d.decision === 'REPAIR') ? 'REVIEW' : decisions.some(d => d.decision === 'REVIEW') ? 'REVIEW' : 'READY';
  const agenda = [
    { minutes: 1, prompt: decisions.some(d => d.decision === 'REPAIR') ? 'Name the blocking evidence and the smallest safe repair.' : 'Confirm whether any lane is blocking the next local handoff.' },
    { minutes: 2, prompt: decisions.length ? 'Walk the ranked decisions in order and assign one owner per next verb.' : 'Confirm the portfolio is empty before adding new evidence work.' },
    { minutes: 1, prompt: moves ? `Explain the ${moves} attention movement(s) since the last saved diff.` : 'Check whether the saved dashboard has a newer comparison packet.' },
    { minutes: 1, prompt: 'Close with the evidence receipt that must be read back before any live action is considered.' },
  ];
  const questions = decisions.map(d => d.question);
  const packet = {
    schema: 'normies.servicePortfolioBriefingRoom.v1', generatedAt: now.toISOString(), status,
    summary: { decisions: decisions.length, repair: decisions.filter(d => d.decision === 'REPAIR').length, review: decisions.filter(d => d.decision === 'REVIEW').length, handoff: decisions.filter(d => d.decision === 'HANDOFF').length, attentionMoves: moves },
    newVerb: 'Owners can run a five-minute evidence briefing and leave with an ordered safe local decision queue.',
    agenda, decisions, questions,
    safeBoundary: 'Offline briefing only. It records local evidence decisions, not wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
    sources: { dashboard: { file: rel(dashboard.file), generatedAt: dashboard.generatedAt, sha256: dashboard.sha256 }, attention: attention ? { file: rel(attention.file), generatedAt: attention.generatedAt, sha256: attention.sha256 } : null },
    localOnly: true,
  };
  const errors = validateBriefing(packet);
  if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateBriefing(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioBriefingRoom.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true || !/not .*authority/i.test(packet?.safeBoundary || '')) errors.push('local-only boundary required');
  if (!Array.isArray(packet?.agenda) || packet.agenda.length !== 4) errors.push('four-part agenda required');
  if (!Array.isArray(packet?.decisions) || !Array.isArray(packet?.questions)) errors.push('decision fields required');
  for (const decision of packet?.decisions || []) {
    if (!/^\d+$/.test(decision.tokenId) || !['REPAIR', 'REVIEW', 'HANDOFF'].includes(decision.decision)) errors.push(`invalid decision ${decision.tokenId}`);
    if (UNSAFE.test(JSON.stringify(decision))) errors.push(`unsafe decision ${decision.tokenId}`);
  }
  for (const item of [...(packet?.agenda || []), ...(packet?.questions || [])]) if (UNSAFE.test(JSON.stringify(item))) errors.push('unsafe briefing text');
  if (!/^[a-f0-9]{64}$/.test(packet?.sources?.dashboard?.sha256 || '')) errors.push('dashboard source hash required');
  return errors;
}

function markdown(p) {
  const lines = ['# Normies service portfolio briefing room', '', `Generated: ${p.generatedAt}`, `Status: **${p.status}**`, '', p.safeBoundary, '', `**New verb:** ${p.newVerb}`, '', `Decisions: ${p.summary.decisions} | Repair: ${p.summary.repair} | Review: ${p.summary.review} | Handoff: ${p.summary.handoff} | Attention moves: ${p.summary.attentionMoves}`, '', '## Five-minute agenda', '', '| Minutes | Prompt |', '|---:|---|', ...p.agenda.map(a => `| ${a.minutes} | ${a.prompt} |`), '', '## Decision queue', '', '| Decision | Token | Severity | Next verb | Reason |', '|---|---:|---|---|---|', ...p.decisions.map(d => `| ${d.decision} | #${d.tokenId} | ${d.severity} | ${d.nextVerb} | ${d.reason} |`), '', '## Owner questions', ...p.questions.map(q => `- ${q}`), '', '## Sources', `- Dashboard: ${p.sources.dashboard.file} (${p.sources.dashboard.sha256})`, `- Attention diff: ${p.sources.attention ? `${p.sources.attention.file} (${p.sources.attention.sha256})` : 'not found'}`, '', 'Run `./verify-portfolio-briefing.sh` before trusting this room.', ''];
  return lines.join('\n');
}
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies portfolio briefing room</title><style>body{font:15px system-ui;max-width:1150px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.REPAIR{color:#f88}.REVIEW{color:#fc6}.HANDOFF{color:#8f8}</style><h1>Normies service portfolio briefing room</h1><p>Status: <b>${esc(p.status)}</b> | Decisions: ${p.summary.decisions} | Attention moves: ${p.summary.attentionMoves}</p><p>${esc(p.safeBoundary)}</p><h2>Five-minute agenda</h2><ol>${p.agenda.map(a => `<li><b>${a.minutes} min</b> ${esc(a.prompt)}</li>`).join('')}</ol><h2>Decision queue</h2><table><tr><th>Decision</th><th>Token</th><th>Severity</th><th>Next verb</th><th>Reason</th></tr>${p.decisions.map(d => `<tr><td class="${d.decision}">${d.decision}</td><td>#${esc(d.tokenId)}</td><td>${esc(d.severity)}</td><td>${esc(d.nextVerb)}</td><td>${esc(d.reason)}</td></tr>`).join('')}</table><h2>Owner questions</h2><ul>${p.questions.map(q => `<li>${esc(q)}</li>`).join('')}</ul>`; }
function csvText(p) { return [['decision','tokenId','severity','nextVerb','reason','question'], ...p.decisions.map(d => [d.decision,d.tokenId,d.severity,d.nextVerb,d.reason,d.question])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("portfolio-briefing.json","utf8")); if(p.schema!=="normies.servicePortfolioBriefingRoom.v1"||p.localOnly!==true||p.agenda.length!==4||p.decisions.some(d=>/PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send/.test(JSON.stringify(d)))) process.exit(1); console.log("PASS portfolio briefing",p.summary.decisions,"decisions");\'\n'; }

export function writeBriefing(packet, out = DEFAULT_OUT) {
  const dir = path.join(out, `briefing-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'portfolio-briefing.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'portfolio-briefing.md'), markdown(packet));
  fs.writeFileSync(path.join(dir, 'portfolio-briefing.csv'), csvText(packet));
  fs.writeFileSync(path.join(dir, 'index.html'), html(packet));
  fs.writeFileSync(path.join(dir, 'verify-portfolio-briefing.sh'), verifier(), { mode: 0o755 });
  return dir;
}

function usage() { console.log('Usage: node src/agent-tools/service-portfolio-briefing-room.mjs [--root DIR] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildBriefing(opts); const dir = writeBriefing(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_BRIEFING ${packet.status} decisions=${packet.summary.decisions} output=${rel(dir)}`); } }
  catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}
