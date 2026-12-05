#!/usr/bin/env node
/** Offline evidence-bound safety case for a Normie service lane. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-safety-cases');
const PACKETS = [
  ['consumer', 'service-consumer-paths', ['consumer-path.json', 'consumer-contract.json']],
  ['simulation', 'service-consumer-simulations', ['consumer-simulation.json']],
  ['verification', 'service-verification-packs', ['verification-pack.json']],
  ['launch', 'service-launch-readiness', ['launch-readiness.json']],
  ['risk', 'service-risk-registers', ['risk-register.json']],
  ['continuity', 'service-continuity-briefs', ['continuity-brief.json']],
  ['approval', 'service-approval-rooms', ['approval-room.json']],
];
const UNSAFE = /PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--(?:send|live)\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|swap\s+now|claim\s+now/i;
const STATUS = new Set(['READY', 'REVIEW', 'BLOCK', 'UNKNOWN']);
const read = p => fs.readFileSync(p, 'utf8');
const hash = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const entries = p => { try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return []; } };
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const o = { token: null, recent: null, root: DATA, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) { const a = argv[i];
    if (a === '--token') { const v = value(argv, ++i, a); if (!/^\d{1,4}$/.test(v)) throw new Error('token must be 1-4 digits'); o.token = String(Number(v)); }
    else if (a === '--recent') { const n = Number(value(argv, ++i, a)); if (!Number.isInteger(n) || n < 1 || n > 100) throw new Error('--recent must be 1-100'); o.recent = n; }
    else if (a === '--root') o.root = path.resolve(value(argv, ++i, a));
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!o.help && o.token && o.recent) throw new Error('choose either --token or --recent');
  return o;
}
function walk(dir, names, out = []) { for (const e of entries(dir)) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, names, out); else if (e.isFile() && names.includes(e.name)) out.push(p); } return out; }
function tokenOf(packet, file) { const vals = [packet?.tokenId, packet?.selector, ...Object.values(packet || {}).flatMap(v => Array.isArray(v) ? v.map(x => x?.tokenId) : [])]; return vals.map(String).map(v => v.match(/(?:token[- ]?)?(\d{1,4})/i)?.[1]).find(Boolean) || file.match(/token[-_](\d+)/i)?.[1] || null; }
function statusOf(packet) { const vals = [packet?.status, packet?.decision, packet?.summary?.status, packet?.result, packet?.outcome]; const s = vals.map(v => String(v || '').toUpperCase()).find(v => STATUS.has(v)); return s || 'UNKNOWN'; }
function strings(x, out = []) { if (typeof x === 'string') out.push(x); else if (Array.isArray(x)) x.forEach(v => strings(v, out)); else if (x && typeof x === 'object') Object.values(x).forEach(v => strings(v, out)); return out; }
function commands(packet) { return [...new Set(strings(packet).filter(x => x.startsWith('node src/agent-tools/')))]; }
function latest(root, kind, dir, names, token) { const files = walk(path.join(root, dir), names).filter(f => { try { return !token || tokenOf(JSON.parse(read(f)), f) === token; } catch { return false; } }); return files.map(file => { const packet = JSON.parse(read(file)); return { kind, file, packet, status: statusOf(packet), generatedAt: packet.generatedAt || packet.createdAt || '' }; }).sort((a,b) => String(b.generatedAt).localeCompare(String(a.generatedAt)))[0] || null; }
function tokens(root) { const ids = new Set(); for (const [, dir, names] of PACKETS) for (const f of walk(path.join(root, dir), names)) { try { const id = tokenOf(JSON.parse(read(f)), f); if (id) ids.add(id); } catch {} } return [...ids].sort((a,b) => Number(a)-Number(b)); }

export function buildSafetyCase({ root = DATA, token = null, recent = null, now = new Date() } = {}) {
  let ids = tokens(root); if (token) ids = ids.filter(x => x === token); if (recent) ids = ids.slice(0, recent); if (!ids.length) throw new Error('no service packets matched the selector');
  const cases = ids.map(tokenId => {
    const sources = PACKETS.map(([kind, dir, names]) => latest(root, kind, dir, names, tokenId)).filter(Boolean);
    const statuses = sources.map(s => s.status); const unsafeCommands = sources.flatMap(s => commands(s.packet).filter(c => UNSAFE.test(c)));
    const blockers = [...new Set(sources.filter(s => s.status === 'BLOCK').map(s => `${s.kind}: BLOCK`))];
    const reviews = [...new Set(sources.filter(s => s.status === 'REVIEW').map(s => `${s.kind}: REVIEW`))];
    const decision = unsafeCommands.length || blockers.length ? 'BLOCK' : reviews.length || sources.length < PACKETS.length ? 'REVIEW' : 'READY';
    const evidence = sources.map(s => ({ kind: s.kind, file: rel(s.file), status: s.status, generatedAt: s.generatedAt, sha256: hash(read(s.file)) }));
    return { tokenId, decision, evidence, blockers, reviews, unsafeCommands, nextVerb: decision === 'BLOCK' ? 'repair blocked evidence before handoff' : decision === 'REVIEW' ? 'fill missing or review evidence, then rerun this safety case' : 'hand this evidence-bound service case to the next reviewer', commands: [...new Set(sources.flatMap(s => commands(s.packet)).filter(c => !UNSAFE.test(c)))].slice(0, 8) };
  });
  const summary = { cases: cases.length, blocked: cases.filter(x => x.decision === 'BLOCK').length, review: cases.filter(x => x.decision === 'REVIEW').length, ready: cases.filter(x => x.decision === 'READY').length, evidenceFiles: cases.reduce((n,x) => n + x.evidence.length, 0) };
  const packet = { schema: 'normies.serviceSafetyCase.v1', generatedAt: now.toISOString(), selector: token ? `token-${token}` : recent ? `recent-${recent}` : 'all', decision: summary.blocked ? 'BLOCK' : summary.review ? 'REVIEW' : 'READY', summary, cases, newVerb: 'Owners can prove a Normie service handoff is evidence-bound before sharing it.', boundary: 'Offline evidence review only. No wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.', localOnly: true };
  const errors = validateSafetyCase(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`); return packet;
}
export function validateSafetyCase(p) { const e = []; if (p?.schema !== 'normies.serviceSafetyCase.v1') e.push('schema mismatch'); if (!p?.localOnly || !/No wallet.*authority/i.test(p.boundary || '')) e.push('local-only boundary required'); if (!Array.isArray(p?.cases) || !p.cases.length) e.push('cases required'); for (const c of p.cases || []) { if (!/^\d+$/.test(c.tokenId)) e.push(`bad token ${c.tokenId}`); if (!['BLOCK','REVIEW','READY'].includes(c.decision)) e.push(`bad decision ${c.tokenId}`); if (c.commands.some(x => UNSAFE.test(x)) || (c.unsafeCommands || []).some(x => UNSAFE.test(x))) e.push(`unsafe command ${c.tokenId}`); for (const s of c.evidence) if (!/^[a-f0-9]{64}$/i.test(s.sha256)) e.push(`bad hash ${c.tokenId}`); } if (p.summary?.cases !== p.cases?.length) e.push('summary mismatch'); return e; }
function markdown(p) { return ['# Normies service safety case', '', `Generated: ${p.generatedAt}`, `Decision: **${p.decision}**`, '', p.boundary, '', `**New verb:** ${p.newVerb}`, '', `Cases: ${p.summary.cases} | BLOCK: ${p.summary.blocked} | REVIEW: ${p.summary.review} | READY: ${p.summary.ready} | Evidence files: ${p.summary.evidenceFiles}`, '', '| Decision | Token | Next verb | Findings | Safe commands |', '|---|---:|---|---|---|', ...p.cases.map(c => `| ${c.decision} | #${c.tokenId} | ${c.nextVerb} | ${[...c.blockers, ...c.reviews, ...c.unsafeCommands].join('; ') || 'none'} | ${c.commands.map(x => `\`${x}\``).join('<br>') || 'none'} |`), '', '## Evidence', ...p.cases.flatMap(c => [`### #${c.tokenId}`, ...c.evidence.map(s => `- ${s.kind}: ${s.file} (${s.status}, ${s.sha256})`)]), ''].join('\n'); }
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service safety case</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}</style><h1>Normies service safety case</h1><p>Decision: <b>${esc(p.decision)}</b></p><p>${esc(p.boundary)}</p><p>${esc(p.newVerb)}</p><table><tr><th>Decision</th><th>Token</th><th>Next verb</th><th>Findings</th></tr>${p.cases.map(c => `<tr><td class="${c.decision}">${c.decision}</td><td>#${c.tokenId}</td><td>${esc(c.nextVerb)}</td><td>${esc([...c.blockers,...c.reviews,...c.unsafeCommands].join('; ') || 'none')}</td></tr>`).join('')}</table>`; }
function csvText(p) { return [['decision','tokenId','nextVerb','blockers','reviews','unsafeCommands','evidenceFiles'], ...p.cases.map(c => [c.decision,c.tokenId,c.nextVerb,c.blockers.join('; '),c.reviews.join('; '),c.unsafeCommands.join('; '),c.evidence.map(x=>x.file).join('; ')])].map(r => r.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return `#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module - <<'NODE'\nimport fs from 'node:fs';\nconst p=JSON.parse(fs.readFileSync('safety-case.json','utf8'));\nif(p.schema!=='normies.serviceSafetyCase.v1'||!p.localOnly||!p.cases?.length||p.cases.some(c=>c.commands.some(x=>/PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send/.test(x)))) process.exit(1);\nconsole.log('PASS safety case',p.summary.cases,'cases',p.decision);\nNODE\n`; }
export function writeSafetyCase(p, out = DEFAULT_OUT) { const dir = path.join(out, p.selector); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'safety-case.json'), JSON.stringify(p, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'safety-case.md'), markdown(p)); fs.writeFileSync(path.join(dir, 'safety-case.csv'), csvText(p)); fs.writeFileSync(path.join(dir, 'index.html'), html(p)); fs.writeFileSync(path.join(dir, 'verify-safety-case.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-safety-case.mjs [--token ID | --recent N] [--root DIR] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const o = parseArgs(process.argv.slice(2)); if (o.help) usage(); else { const p = buildSafetyCase(o); const dir = writeSafetyCase(p, o.out); console.log(o.json ? JSON.stringify({ ...p, outputDir: rel(dir) }, null, 2) : `SERVICE_SAFETY_CASE ${p.decision} cases=${p.summary.cases} blocked=${p.summary.blocked} review=${p.summary.review} output=${rel(dir)}`); } } catch (e) { console.error(`ERROR: ${e.message}`); process.exit(1); } }
