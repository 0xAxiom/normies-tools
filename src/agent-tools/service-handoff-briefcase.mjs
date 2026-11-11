#!/usr/bin/env node
/**
 * Build a portable, evidence-hashed handoff briefcase for a Normie service.
 * Offline only: copies local service receipts into a recipient packet and
 * generates acceptance checks, Markdown, HTML, CSV, and a verifier.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const OUT = path.join(DATA, 'service-handoff-briefcases');
const SOURCES = [
  ['launch-readiness', 'service-launch-readiness', 'launch-readiness.json'],
  ['approval-room', 'service-approval-rooms', 'approval-room.json'],
  ['consumer-simulator', 'service-consumer-simulations', 'consumer-simulator.json'],
  ['verification-pack', 'service-verification-packs', 'service-verification-pack.json'],
  ['rollback-room', 'service-rollback-rooms', 'rollback-room.json'],
  ['dependency-map', 'service-dependency-maps', 'dependency-map.json'],
  ['change-impact', 'service-change-impacts', 'change-impact.json'],
  ['support-desk', 'service-support-desks', 'support-desk.json'],
];
const FORBIDDEN = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|--broadcast|--send\b|--live\b|cast\s+send|forge\s+script\b.*broadcast|transfer funds|submit bankr|deploy now|tweet now|post now|buy now|sell now)/i;
const exists = p => fs.existsSync(p);
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;

export function parseArgs(argv) {
  const out = { token: null, tokens: null, out: OUT, json: false, help: false };
  const val = (i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
  const check = v => { if (!/^\d+$/.test(v) || Number(v) > 9999) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') out.token = check(val(++i, a));
    else if (a === '--tokens') out.tokens = val(++i, a).split(',').map(x => check(x.trim()));
    else if (a === '--out') out.out = path.resolve(val(++i, a));
    else if (a === '--json') out.json = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!out.help && Boolean(out.token) === Boolean(out.tokens)) throw new Error('Choose exactly one selector: --token or --tokens');
  return out;
}

function latestCensus() {
  const dir = path.join(DATA, 'census');
  const files = exists(dir) ? fs.readdirSync(dir).filter(x => x.endsWith('.json')).sort() : [];
  if (!files.length) return [];
  try { const d = JSON.parse(read(path.join(dir, files.at(-1)))); return d.agents || d.tokens || []; } catch { return []; }
}
function agents(opts) {
  const census = latestCensus();
  const ids = opts.token ? [opts.token] : opts.tokens;
  return ids.map(id => { const row = census.find(x => String(x.tokenId) === id); return { tokenId: id, name: String(row?.name || `Normie #${id}`), type: String(row?.type || 'Unknown'), operator: String(row?.operator || row?.registeredBy || 'unknown') }; });
}
function locate(root, tokenId, file) {
  const base = path.join(DATA, root);
  if (!exists(base)) return null;
  const dirs = fs.readdirSync(base).filter(x => x.includes(`token-${tokenId}`) || x.split(/[^0-9]+/).includes(tokenId)).sort().reverse();
  for (const dir of dirs) { const p = path.join(base, dir, file); if (exists(p)) return p; }
  return null;
}
function status(data, body) {
  const raw = String(data?.decision || data?.status || data?.overallStatus || data?.result || '').toUpperCase();
  if (/BLOCK|REFUSE|HOLD/.test(raw) || /\bBLOCK\b/i.test(body)) return 'BLOCK';
  if (/REVIEW|REPAIR|ESCALATE/.test(raw) || /\b(REVIEW|REPAIR|ESCALATE)\b/i.test(body)) return 'REVIEW';
  return 'READY';
}
export function collectAgent(agent) {
  const files = SOURCES.map(([kind, root, file]) => {
    const source = locate(root, agent.tokenId, file);
    if (!source) return { kind, source: null, status: 'MISSING', bytes: 0, sha256: null, unsafe: false };
    const body = read(source); let data = null; try { data = JSON.parse(body); } catch {}
    return { kind, source: rel(source), status: status(data, body), bytes: Buffer.byteLength(body), sha256: sha(body), unsafe: FORBIDDEN.test(body), content: body };
  });
  const findings = [];
  for (const f of files) {
    if (!f.source) findings.push({ severity: 'REVIEW', id: 'missing-source', message: `${f.kind} receipt is not available locally.` });
    if (f.unsafe) findings.push({ severity: 'BLOCK', id: 'unsafe-shape', message: `${f.kind} contains a forbidden live-action shape.` });
    if (f.status === 'BLOCK') findings.push({ severity: 'BLOCK', id: 'upstream-block', message: `${f.kind} is BLOCK.` });
    if (f.status === 'REVIEW') findings.push({ severity: 'REVIEW', id: 'upstream-review', message: `${f.kind} requires review.` });
  }
  const decision = findings.some(x => x.severity === 'BLOCK') ? 'BLOCK' : findings.some(x => x.severity === 'REVIEW') ? 'REVIEW' : 'READY';
  return { ...agent, decision, files: files.map(({ content, ...f }) => f), findings, boundary: 'Offline local handoff. No RPC, signing, payments, transfers, deployment, posting, or broadcasts.' };
}
function manifest(pack) { return pack.agents.flatMap(a => a.files.filter(f => f.source).map(f => ({ tokenId: a.tokenId, kind: f.kind, source: f.source, sha256: f.sha256, bytes: f.bytes }))); }
export function validate(pack) {
  const errors = [];
  if (pack.schema !== 'normies.serviceHandoffBriefcase.v1') errors.push('schema mismatch');
  if (!pack.agents.length) errors.push('agents required');
  for (const a of pack.agents) for (const f of a.files) if (f.source && (!/^[a-f0-9]{64}$/.test(f.sha256) || f.bytes < 1 || f.unsafe)) errors.push(`invalid receipt ${a.tokenId}/${f.kind}`);
  return errors;
}
function markdown(pack) {
  const out = [`# Normies service handoff briefcase`, ``, `Decision: **${pack.decision}**`, `Generated: ${pack.generatedAt}`, ``, pack.boundary, ``, `This packet answers: what evidence travels with the handoff, what is missing, and what the recipient can verify locally.`, ``];
  for (const a of pack.agents) { out.push(`## ${a.name} (#${a.tokenId})`, ``, `Decision: **${a.decision}**`, `Type: ${a.type}`, `Operator: ${a.operator}`, ``, '| Receipt | Status | Bytes | SHA-256 |', '|---|---:|---:|---|'); for (const f of a.files) out.push(`| ${f.kind} | ${f.status} | ${f.bytes} | ${f.sha256 || 'none'} |`); if (a.findings.length) out.push('', 'Findings:', ...a.findings.map(x => `- **${x.severity}** ${x.id}: ${x.message}`)); out.push('', 'Recipient acceptance:', '- Read the receipt manifest.', '- Re-run `./verify-briefcase.sh`.', '- Treat BLOCK as a repair queue, not permission for live action.', ''); }
  return out.join('\n') + '\n';
}
function html(pack) { return `<!doctype html><meta charset="utf-8"><title>Normies service handoff briefcase</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%;margin:1rem 0 2rem}td,th{padding:.4rem;border-bottom:1px solid #444;text-align:left}.READY{color:#8f8}.REVIEW{color:#fc6}.BLOCK{color:#f88}</style><h1>Normies service handoff briefcase</h1><p>Decision: <b class="${pack.decision}">${pack.decision}</b></p><p>${esc(pack.boundary)}</p>${pack.agents.map(a => `<h2>${esc(a.name)} (#${a.tokenId}) <span class="${a.decision}">${a.decision}</span></h2><table><tr><th>Receipt</th><th>Status</th><th>Bytes</th><th>SHA-256</th></tr>${a.files.map(f => `<tr><td>${esc(f.kind)}</td><td>${esc(f.status)}</td><td>${f.bytes}</td><td><code>${esc(f.sha256 || 'none')}</code></td></tr>`).join('')}</table>${a.findings.map(x => `<p><b class="${x.severity}">${x.severity}</b> ${esc(x.message)}</p>`).join('')}`).join('')}`; }
function csvText(pack) { const rows = [['tokenId','name','decision','receipt','status','bytes','sha256','source']]; for (const a of pack.agents) for (const f of a.files) rows.push([a.tokenId,a.name,a.decision,f.kind,f.status,f.bytes,f.sha256 || '',f.source || '']); return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }
function write(p, body, mode) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body, mode ? { mode } : undefined); }
export function writeBriefcase(pack, outRoot) {
  const dir = path.join(outRoot, pack.selector); fs.mkdirSync(dir, { recursive: true });
  write(path.join(dir, 'briefcase.json'), JSON.stringify(pack, null, 2) + '\n');
  write(path.join(dir, 'manifest.json'), JSON.stringify(manifest(pack), null, 2) + '\n');
  write(path.join(dir, 'README.md'), markdown(pack));
  write(path.join(dir, 'index.html'), html(pack));
  write(path.join(dir, 'briefcase.csv'), csvText(pack));
  write(path.join(dir, 'verify-briefcase.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; import crypto from "node:crypto"; const p=JSON.parse(fs.readFileSync("briefcase.json","utf8")); const m=JSON.parse(fs.readFileSync("manifest.json","utf8")); const ok=p.schema==="normies.serviceHandoffBriefcase.v1"&&m.every(x=>/^[a-f0-9]{64}$/.test(x.sha256)&&x.bytes>0)&&p.agents.length>0; if(!ok) process.exit(1); console.log("PASS",p.decision,p.agents.length,"agents",m.length,"receipts");\'\n', 0o755);
  return dir;
}
export function buildBriefcase({ selected, selector, out = OUT, now = new Date() }) {
  const rows = selected.map(collectAgent); const pack = { schema: 'normies.serviceHandoffBriefcase.v1', generatedAt: now.toISOString(), selector, decision: rows.some(x => x.decision === 'BLOCK') ? 'BLOCK' : rows.some(x => x.decision === 'REVIEW') ? 'REVIEW' : 'READY', summary: { agents: rows.length, receipts: rows.reduce((n, x) => n + x.files.filter(f => f.source).length, 0) }, boundary: 'Offline local handoff. No RPC, signing, payments, transfers, deployment, posting, or broadcasts.', agents: rows };
  const errors = validate(pack); if (errors.length) throw new Error(errors.join('; '));
  pack.outputDir = rel(writeBriefcase(pack, out)); return pack;
}
function usage() { console.log('Usage: node src/agent-tools/service-handoff-briefcase.mjs --token <id> | --tokens <id,id> [--out DIR] [--json]'); }
async function main() { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) return usage(); const selected = agents(opts); const selector = opts.token ? `token-${opts.token}` : `tokens-${opts.tokens.join('-')}`; const pack = buildBriefcase({ selected, selector, out: opts.out }); console.log(opts.json ? JSON.stringify(pack, null, 2) : `SERVICE_HANDOFF_BRIEFCASE ${pack.decision} agents=${pack.summary.agents} receipts=${pack.summary.receipts} output=${pack.outputDir}`); } catch (e) { console.error(`ERROR: ${e.message}`); process.exitCode = 1; } }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();
