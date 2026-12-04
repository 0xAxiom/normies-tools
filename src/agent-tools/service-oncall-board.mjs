#!/usr/bin/env node
/**
 * Offline on-call board for Normie service lanes.
 *
 * Composes saved maintenance, support, observability, risk, release, and
 * continuity packets into a ranked shift queue with explicit evidence paths,
 * local reruns, and fail-closed live-action boundaries.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-oncall-boards');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now|swap now|claim now)/i;
const STATUS_RANK = { BLOCK: 0, REVIEW: 1, READY: 2, UNKNOWN: 3 };
const PACKETS = [
  ['maintenance', 'service-maintenance-calendars', ['maintenance-calendar.json', 'calendar.json']],
  ['support', 'service-support-desks', ['support-desk.json']],
  ['observability', 'service-observability-rooms', ['observability-room.json']],
  ['risk', 'service-risk-registers', ['risk-register.json']],
  ['release', 'service-release-rooms', ['service-release.json']],
  ['continuity', 'service-continuity-briefs', ['continuity-brief.json']],
];
const list = p => { try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return []; } };
const read = p => fs.readFileSync(p, 'utf8');
const hash = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const token = v => { if (!/^\d+$/.test(String(v)) || Number(v) > 9999) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); };

export function parseArgs(argv) {
  const o = { token: null, recent: null, root: DATA, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') o.token = token(value(argv, ++i, a));
    else if (a === '--recent') { const n = Number(value(argv, ++i, a)); if (!Number.isInteger(n) || n < 1 || n > 100) throw new Error('--recent must be an integer from 1 to 100'); o.recent = n; }
    else if (a === '--root') o.root = path.resolve(value(argv, ++i, a));
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!o.help && o.token !== null && o.recent !== null) throw new Error('choose either --token or --recent');
  return o;
}

function find(root, names) {
  const found = [];
  const walk = dir => { for (const e of list(dir)) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (e.isFile() && names.includes(e.name)) found.push(p); } };
  walk(root); return found;
}
function packetToken(packet, file) {
  const candidates = [packet?.tokenId, packet?.selector?.match?.(/token-(\d+)/)?.[1], ...Object.values(packet || {}).flatMap(v => Array.isArray(v) ? v.map(x => x?.tokenId) : [])];
  const match = candidates.find(v => /^\d+$/.test(String(v ?? '')));
  return match ?? file.match(/token[-_](\d+)/i)?.[1] ?? null;
}
function lane(packet, kind) {
  const rows = Array.isArray(packet?.lanes) ? packet.lanes : [];
  return rows[0] || packet;
}
function status(packet) { return String(packet?.status || packet?.summary?.status || lane(packet)?.status || 'UNKNOWN').toUpperCase(); }
function safeCommands(packet) {
  const values = [];
  const visit = x => { if (typeof x === 'string' && x.startsWith('node src/agent-tools/')) values.push(x); else if (Array.isArray(x)) x.forEach(visit); else if (x && typeof x === 'object') Object.values(x).forEach(visit); };
  visit(packet); return [...new Set(values)].slice(0, 4);
}
function findings(packet) {
  const out = [];
  const visit = x => { if (typeof x === 'string' && /\b(BLOCK|REVIEW|missing|stale|unsafe|degrad|fail|gap)\b/i.test(x) && x.length < 220) out.push(x); else if (Array.isArray(x)) x.forEach(visit); else if (x && typeof x === 'object') Object.values(x).forEach(visit); };
  visit(packet); return [...new Set(out)].slice(0, 8);
}
function latestFor(root, kind, names, wanted) {
  const files = find(path.join(root, PACKETS.find(x => x[0] === kind)?.[1] || ''), names).filter(file => !wanted || packetToken(JSON.parse(read(file)), file) === wanted);
  return files.map(file => { const packet = JSON.parse(read(file)); return { kind, file: rel(file), packet, tokenId: packetToken(packet, file), generatedAt: packet.generatedAt || lane(packet, kind)?.generatedAt || null }; })
    .sort((a, b) => String(b.generatedAt || '').localeCompare(String(a.generatedAt || '')))[0] || null;
}
function selectTokens(root) {
  const ids = new Set();
  for (const [, dir, names] of PACKETS) for (const file of find(path.join(root, dir), names)) { try { const packet = JSON.parse(read(file)); const id = packetToken(packet, file); if (id) ids.add(id); } catch {} }
  return [...ids].sort((a, b) => Number(a) - Number(b));
}

export function buildOncallBoard({ root = DATA, token: wanted = null, recent = null, now = new Date() } = {}) {
  let ids = selectTokens(root); if (wanted !== null) ids = ids.filter(x => x === wanted); if (recent !== null) ids = ids.slice(0, recent);
  if (!ids.length) throw new Error('no service evidence packets matched the selector');
  const items = ids.map(tokenId => {
    const sources = PACKETS.map(([kind, , names]) => latestFor(root, kind, names, tokenId)).filter(Boolean);
    const statuses = sources.map(s => status(s.packet));
    const priority = statuses.includes('BLOCK') ? 'BLOCK' : statuses.includes('REVIEW') ? 'REVIEW' : sources.length ? 'READY' : 'UNKNOWN';
    const commands = [...new Set(sources.flatMap(s => safeCommands(s.packet)))].filter(c => !UNSAFE.test(c));
    const unsafe = sources.flatMap(s => safeCommands(s.packet).filter(c => UNSAFE.test(c)));
    const sourceRows = sources.map(s => ({ kind: s.kind, file: s.file, sha256: hash(read(path.join(ROOT, s.file))), generatedAt: s.generatedAt }));
    const clue = sources.flatMap(s => findings(s.packet)).filter(x => !/^READY$/i.test(x)).slice(0, 6);
    const name = String(lane(sources.find(s => s.kind === 'maintenance')?.packet || sources[0]?.packet)?.normieName || `Normie #${tokenId}`);
    const handoff = priority === 'BLOCK' ? 'review blocked evidence before any live service change' : priority === 'REVIEW' ? 'resolve review findings and rerun the local receipt' : 'run the first local verification command and record its receipt';
    return { tokenId, name, priority, priorityRank: STATUS_RANK[priority], handoff, safeCommands: commands, findings: clue, unsafeCommands: unsafe, sources: sourceRows, newVerb: `Operators can start a ranked local on-call shift for ${name} before live work.` };
  }).sort((a, b) => a.priorityRank - b.priorityRank || Number(a.tokenId) - Number(b.tokenId));
  const summary = { lanes: items.length, blocked: items.filter(x => x.priority === 'BLOCK').length, review: items.filter(x => x.priority === 'REVIEW').length, ready: items.filter(x => x.priority === 'READY').length, evidenceFiles: items.reduce((n, x) => n + x.sources.length, 0) };
  const packet = { schema: 'normies.serviceOncallBoard.v1', generatedAt: now.toISOString(), selector: wanted ? `token-${wanted}` : recent ? `recent-${recent}` : 'all', decision: summary.blocked ? 'BLOCK' : summary.review ? 'REVIEW' : 'READY', summary, items, newVerb: 'Owners can run one evidence-ranked on-call board across Normie service lanes.', boundary: 'Offline on-call coordination only. It grants no wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.', localOnly: true };
  const errors = validateOncallBoard(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`); return packet;
}
export function validateOncallBoard(packet) {
  const e = [];
  if (packet?.schema !== 'normies.serviceOncallBoard.v1') e.push('schema mismatch');
  if (!packet?.localOnly || !/no .*authority/i.test(packet?.boundary || '')) e.push('local-only boundary required');
  if (!Array.isArray(packet?.items) || !packet.items.length) e.push('items required');
  for (const item of packet?.items || []) { if (!/^\d+$/.test(item.tokenId)) e.push(`bad token ${item.tokenId}`); if (!['BLOCK','REVIEW','READY','UNKNOWN'].includes(item.priority)) e.push(`bad priority ${item.tokenId}`); if (!item.handoff || !item.newVerb) e.push(`missing user surface ${item.tokenId}`); if (item.safeCommands.some(c => UNSAFE.test(c))) e.push(`unsafe command ${item.tokenId}`); for (const s of item.sources) if (!/^[a-f0-9]{64}$/i.test(s.sha256)) e.push(`bad source hash ${item.tokenId}`); }
  if (packet.summary?.lanes !== packet.items?.length) e.push('summary mismatch'); return e;
}
function markdown(p) { return ['# Normies service on-call board', '', `Generated: ${p.generatedAt}`, `Decision: **${p.decision}**`, '', p.boundary, '', `**New verb:** ${p.newVerb}`, '', `Lanes: ${p.summary.lanes} | BLOCK: ${p.summary.blocked} | REVIEW: ${p.summary.review} | READY: ${p.summary.ready} | Evidence files: ${p.summary.evidenceFiles}`, '', '| Priority | Normie | Handoff | Local commands | Findings |', '|---|---|---|---|---|', ...p.items.map(i => `| ${i.priority} | ${i.name} (#${i.tokenId}) | ${i.handoff} | ${i.safeCommands.map(c => `\`${c}\``).join('<br>') || 'none'} | ${i.findings.join('; ') || 'none'} |`), '', '## Evidence sources', ...p.items.flatMap(i => [`### ${i.name} (#${i.tokenId})`, ...i.sources.map(s => `- ${s.kind}: ${s.file} (${s.sha256})`)]), ''].join('\n'); }
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service on-call board</title><style>body{font:15px system-ui;max-width:1250px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}code{color:#9fd}</style><h1>Normies service on-call board</h1><p>Decision: <b>${esc(p.decision)}</b> | ${esc(p.boundary)}</p><p>${esc(p.newVerb)}</p><table><tr><th>Priority</th><th>Normie</th><th>Handoff</th><th>Commands</th><th>Findings</th></tr>${p.items.map(i => `<tr><td class="${i.priority}">${i.priority}</td><td>${esc(i.name)} (#${esc(i.tokenId)})</td><td>${esc(i.handoff)}</td><td>${i.safeCommands.map(c => `<code>${esc(c)}</code>`).join('<br>') || 'none'}</td><td>${esc(i.findings.join('; ') || 'none')}</td></tr>`).join('')}</table>`; }
function csvText(p) { return [['priority','tokenId','name','handoff','safeCommands','findings','evidenceFiles'], ...p.items.map(i => [i.priority,i.tokenId,i.name,i.handoff,i.safeCommands.join('; '),i.findings.join('; '),i.sources.map(s => s.file).join('; ')])].map(r => r.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return `#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module - <<'NODE'\nimport fs from 'node:fs';\nconst p=JSON.parse(fs.readFileSync('oncall-board.json','utf8'));\nif(p.schema!=='normies.serviceOncallBoard.v1'||!p.localOnly||!p.items?.length||p.items.some(i=>i.safeCommands.some(c=>/PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send/.test(c)))) process.exit(1);\nconsole.log('PASS oncall board',p.summary.lanes,'lanes',p.decision);\nNODE\n`; }
export function writeOncallBoard(packet, out = DEFAULT_OUT) { const dir = path.join(out, packet.selector); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'oncall-board.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'oncall-board.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'oncall-board.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-oncall-board.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-oncall-board.mjs [--token ID | --recent N] [--root DIR] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const o = parseArgs(process.argv.slice(2)); if (o.help) usage(); else { const p = buildOncallBoard(o); const dir = writeOncallBoard(p, o.out); console.log(o.json ? JSON.stringify({ ...p, outputDir: rel(dir) }, null, 2) : `SERVICE_ONCALL_BOARD ${p.decision} lanes=${p.summary.lanes} blocked=${p.summary.blocked} review=${p.summary.review} output=${rel(dir)}`); } } catch (e) { console.error(`ERROR: ${e.message}`); process.exit(1); } }
