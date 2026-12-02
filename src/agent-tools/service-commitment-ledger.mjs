#!/usr/bin/env node
/** Offline owned-commitment ledger for Normie service lanes. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-commitment-ledgers');
const OWNERS = new Set(['owner', 'builder', 'operator', 'recipient', 'agent']);
const CADENCES = new Set(['daily', 'weekly', 'biweekly', 'monthly']);
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

export function parseArgs(argv) {
  const o = { token: null, tokens: null, recent: null, horizon: '14d', cadence: 'weekly', owner: 'builder', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') o.token = token(value(argv, ++i, a));
    else if (a === '--tokens') o.tokens = value(argv, ++i, a).split(',').map(x => token(x.trim()));
    else if (a === '--recent') o.recent = integer(value(argv, ++i, a), '--recent', 100);
    else if (a === '--horizon') o.horizon = horizon(value(argv, ++i, a));
    else if (a === '--cadence') o.cadence = choice(value(argv, ++i, a), CADENCES, '--cadence');
    else if (a === '--owner') o.owner = choice(value(argv, ++i, a), OWNERS, '--owner');
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [o.token !== null, Boolean(o.tokens), o.recent !== null].filter(Boolean).length;
  if (!o.help && selectors !== 1) throw new Error('Choose exactly one selector: --token, --tokens, or --recent');
  return o;
}
function value(a, i, f) { if (!a[i] || a[i].startsWith('--')) throw new Error(`${f} requires a value`); return a[i]; }
function token(v) { if (!/^\d+$/.test(v) || Number(v) > 9999) throw new Error('tokenId must be a number from 0 to 9999'); return String(Number(v)); }
function integer(v, f, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${f} must be an integer from 1 to ${max}`); return n; }
function horizon(v) { if (!/^\d{1,3}d$/.test(v) || Number(v.slice(0, -1)) < 1 || Number(v.slice(0, -1)) > 180) throw new Error('--horizon must be from 1d to 180d'); return v; }
function choice(v, set, f) { if (!set.has(v)) throw new Error(`${f} must be one of: ${[...set].join(', ')}`); return v; }
function readJson(f, fallback = null) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } }
function readText(f) { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } }
function list(d) { try { return fs.readdirSync(d); } catch { return []; } }
function hash(s) { return createHash('sha256').update(s).digest('hex'); }
function rel(f) { return path.relative(ROOT, f).replaceAll(path.sep, '/'); }
function csv(v) { return `"${String(v ?? '').replaceAll('"', '""')}"`; }
function esc(v) { return String(v ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function write(f, s, mode) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s, mode ? { mode } : undefined); }
function latestJson(d) { const f = list(d).filter(x => x.endsWith('.json')).sort().at(-1); return f ? readJson(path.join(d, f)) : null; }
function censusRows() { const s = latestJson(path.join(DATA, 'census')); const rows = s?.agents || s?.tokens || s?.results; if (!Array.isArray(rows) || !rows.length) throw new Error('Latest census snapshot has no agents array'); return rows; }
function select(rows, o) { if (o.token !== null) return [rows.find(r => String(r.tokenId) === o.token) || { tokenId: o.token, name: `Normie #${o.token}`, type: 'Unknown', registeredBy: 'unknown', missingFromCensus: true }]; if (o.tokens) return o.tokens.map(t => rows.find(r => String(r.tokenId) === t) || { tokenId: t, name: `Normie #${t}`, type: 'Unknown', registeredBy: 'unknown', missingFromCensus: true }); return rows.slice(0, o.recent); }
function agent(r) { return { tokenId: String(r.tokenId), name: String(r.name || `Normie #${r.tokenId}`), type: String(r.type || 'Unknown'), agentId: String(r.agentId || 'unknown'), operator: String(r.registeredBy || r.operator || 'unknown'), missingFromCensus: Boolean(r.missingFromCensus) }; }
function latestDir(root, t) { const dirs = list(root).filter(x => x.includes(`token-${t}`) || x.includes('tokens-') || x.includes('recent-')).sort(); return dirs.length ? path.join(root, dirs.at(-1)) : null; }
function evidenceFor(tokenId) { const specs = [['continuity', 'service-continuity-briefs', 'continuity-brief.json'], ['support', 'service-support-desks', 'support-desk.json'], ['release', 'service-release-rooms', 'service-release.json'], ['risk', 'service-risk-registers', 'risk-register.json'], ['observability', 'service-observability-rooms', 'observability-room.json'], ['acceptance', 'service-acceptance-reviews', 'acceptance-review.json']]; const files = []; for (const [kind, dir, name] of specs) { const d = latestDir(path.join(DATA, dir), tokenId); const f = d && path.join(d, name); if (f && fs.existsSync(f)) { const body = readText(f); files.push({ kind, path: rel(f), sha256: hash(body), bytes: Buffer.byteLength(body), body, json: readJson(f, {}) }); } } return { files }; }
function count(obj, keys) { let n = 0; const visit = x => { if (Array.isArray(x)) { n += x.length; x.forEach(visit); } else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) visit(keys.includes(k) ? v : (v && typeof v === 'object' ? v : null)); }; visit(obj); return n; }

export function buildCommitmentLane({ agent: a, evidence, horizon: h, cadence, owner, now }) {
  const unsafe = evidence.files.filter(f => UNSAFE.test(f.body)).map(f => f.path);
  const by = kind => evidence.files.find(f => f.kind === kind);
  const commitments = [];
  const add = (id, title, kind, command, proof, priority = 'P1') => commitments.push({ id, title, owner, priority, cadence, horizon: h, evidencePath: by(kind)?.path || null, command, proof, status: by(kind) ? 'READY' : 'REVIEW' });
  add('continuity-check', 'Reconfirm the next service checkpoint', 'continuity', `node src/agent-tools/service-continuity-brief.mjs --token ${a.tokenId} --cadence ${cadence}`, 'A dated continuity packet names checkpoints and local-only next actions.', 'P0');
  add('support-owner', 'Assign the top recipient or operator friction item', 'support', `node src/agent-tools/service-support-desk.mjs --token ${a.tokenId} --channel recipient --severity handoff`, 'Support evidence gives the owner a concrete ticket or an explicit no-ticket receipt.', 'P0');
  add('release-recheck', 'Recheck release gates and rollback context', 'release', `node src/agent-tools/service-release-room.mjs --token ${a.tokenId} --mode support`, 'Release evidence exposes a rollback path and recipient update boundary.', 'P1');
  add('risk-review', 'Review one service risk and its mitigation owner', 'risk', `node src/agent-tools/service-risk-register.mjs --token ${a.tokenId} --stage operate --owner ${owner}`, 'Risk evidence binds a finding to a mitigation and local rerun.', 'P1');
  add('signal-review', 'Compare the current signal and probe matrix', 'observability', `node src/agent-tools/service-observability-room.mjs --token ${a.tokenId} --cadence daily --goal service`, 'Observability evidence names a signal, threshold, owner, and probe.', 'P1');
  if (by('acceptance')) add('recipient-acceptance', 'Rerun recipient acceptance before handoff', 'acceptance', `node src/agent-tools/service-acceptance-review.mjs --token ${a.tokenId} --recipient recipient --mode operate`, 'Acceptance evidence records ACCEPT, REVIEW, or REFUSE locally.', 'P0');
  const status = a.missingFromCensus || unsafe.length ? 'BLOCK' : commitments.some(c => c.status === 'REVIEW') ? 'REVIEW' : 'READY';
  const findings = []; if (a.missingFromCensus) findings.push('local identity anchor is missing'); if (unsafe.length) findings.push(`unsafe live-action language found in ${unsafe.join(', ')}`); if (!evidence.files.length) findings.push('no service evidence packets found');
  return { tokenId: a.tokenId, normieName: a.name, type: a.type, agentId: a.agentId, operator: a.operator, owner, cadence, horizon: h, status, generatedAt: now.toISOString(), newVerb: `${owner}s can assign and review service commitments for ${a.name} before live work`, commitments, findings, recipientUpdate: `${a.name} has a ${status} commitment ledger for the next ${h}. ${commitments.filter(c => c.status === 'READY').length}/${commitments.length} commitments have local evidence.`, evidenceFiles: evidence.files.map(({ body, json, ...x }) => x) };
}

export function validateCommitmentLedger(packet) { const p = []; if (packet?.schema !== 'normies.serviceCommitmentLedger.v1') p.push('bad schema'); if (!Array.isArray(packet?.lanes) || !packet.lanes.length) p.push('no lanes'); for (const l of packet?.lanes || []) { if (!['READY', 'REVIEW', 'BLOCK'].includes(l.status)) p.push(`bad status for ${l.tokenId}`); if (!l.newVerb || !l.recipientUpdate) p.push(`missing user surface for ${l.tokenId}`); if (!Array.isArray(l.commitments) || l.commitments.length < 3) p.push(`missing commitments for ${l.tokenId}`); for (const c of l.commitments || []) if (UNSAFE.test(c.command)) p.push(`unsafe command for ${l.tokenId}: ${c.command}`); } return p; }
function markdown(packet) { const out = [`# Service commitment ledger`, '', `Generated: ${packet.generatedAt}`, `Horizon: ${packet.horizon}`, `Cadence: ${packet.cadence}`, `Owner: ${packet.owner}`, '']; for (const l of packet.lanes) { out.push(`## ${l.normieName} (#${l.tokenId})`, '', `Status: ${l.status}`, '', l.newVerb, '', '### Findings'); for (const f of l.findings) out.push(`- ${f}`); out.push('', '### Commitments'); for (const c of l.commitments) out.push(`- **${c.priority} ${c.status} ${c.id}**: ${c.title} (${c.owner})\n  - Evidence: ${c.evidencePath || 'missing'}\n  - Command: ${c.command}\n  - Proof: ${c.proof}`); out.push(''); } return `${out.join('\n')}\n`; }
function recipient(packet) { return `# Recipient update draft\n\n${packet.lanes.map(l => `## ${l.normieName} (#${l.tokenId})\n\n${l.recipientUpdate}\n\nLocal-only receipt. It does not deploy, post, sign, fund, bond, or broadcast.`).join('\n\n')}\n`; }
function csvOut(packet) { const rows = [['tokenId','normieName','status','commitmentId','commitmentStatus','priority','owner','evidencePath','command','proof']]; for (const l of packet.lanes) for (const c of l.commitments) rows.push([l.tokenId,l.normieName,l.status,c.id,c.status,c.priority,c.owner,c.evidencePath || '',c.command,c.proof]); return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Service commitment ledger</title><style>body{font:16px system-ui;max-width:1000px;margin:40px auto;background:#111;color:#ddd}section{border:1px solid #444;padding:18px;margin:16px 0}code{color:#9fd}</style><h1>Service commitment ledger</h1><p>${esc(packet.generatedAt)} · ${esc(packet.status)} · ${esc(packet.owner)}</p>${packet.lanes.map(l => `<section><h2>${esc(l.normieName)} #${esc(l.tokenId)}</h2><p>${esc(l.newVerb)}</p><strong>${esc(l.status)}</strong><ul>${l.commitments.map(c => `<li><b>${esc(c.priority)} ${esc(c.status)}</b> ${esc(c.title)} · ${esc(c.owner)}<br><code>${esc(c.command)}</code></li>`).join('')}</ul></section>`).join('')}`; }
function verifier() { return `#!/bin/sh\nset -eu\nBASE="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"\nnode --input-type=module - "$BASE/commitment-ledger.json" <<'NODE'\nimport fs from 'node:fs';\nconst p=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));\nif(p.schema!=='normies.serviceCommitmentLedger.v1'||!p.lanes?.length) process.exit(1);\nfor(const l of p.lanes) for(const c of l.commitments||[]) if(/PRIVATE_KEY|--live|--send|--broadcast|cast\\s+send/i.test(c.command)) process.exit(1);\nconsole.log('PASS commitment-ledger lanes='+p.lanes.length+' commitments='+p.lanes.reduce((n,l)=>n+l.commitments.length,0));\nNODE\n`; }
export function writeCommitmentLedger(packet, baseDir) { const dir = path.join(baseDir, packet.selector); fs.mkdirSync(dir, { recursive: true }); write(path.join(dir, 'commitment-ledger.json'), `${JSON.stringify(packet, null, 2)}\n`); write(path.join(dir, 'commitments.csv'), csvOut(packet)); write(path.join(dir, 'operator-brief.md'), markdown(packet)); write(path.join(dir, 'recipient-update.md'), recipient(packet)); write(path.join(dir, 'index.html'), html(packet)); write(path.join(dir, 'safe-commitment-commands.sh'), `#!/bin/sh\nset -eu\n# Local-only commands; review before running.\n${[...new Set(packet.lanes.flatMap(l => l.commitments.map(c => c.command)))].join('\n')}\n`, 0o755); write(path.join(dir, 'verify-commitment-ledger.sh'), verifier(), 0o755); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-commitment-ledger.mjs --token <id>|--tokens <id,id>|--recent <N> [--horizon 14d] [--cadence daily|weekly|biweekly|monthly] [--owner owner|builder|operator|recipient|agent] [--out dir] [--json]'); }
export async function main(argv = process.argv.slice(2)) { const o = parseArgs(argv); if (o.help) return usage(); const rows = select(censusRows(), o); const lanes = rows.map(r => buildCommitmentLane({ agent: agent(r), evidence: evidenceFor(r.tokenId), horizon: o.horizon, cadence: o.cadence, owner: o.owner, now: new Date() })); const packet = { schema: 'normies.serviceCommitmentLedger.v1', generatedAt: new Date().toISOString(), selector: o.token ? `token-${o.token}` : o.tokens ? `tokens-${o.tokens.join('-')}` : `recent-${o.recent}`, horizon: o.horizon, cadence: o.cadence, owner: o.owner, status: lanes.some(l => l.status === 'BLOCK') ? 'BLOCK' : lanes.some(l => l.status === 'REVIEW') ? 'REVIEW' : 'READY', lanes }; const problems = validateCommitmentLedger(packet); if (problems.length) throw new Error(problems.join('; ')); const dir = writeCommitmentLedger(packet, o.out); if (o.json) console.log(JSON.stringify({ status: packet.status, selector: packet.selector, outputDir: rel(dir), lanes: lanes.length, commitments: lanes.reduce((n,l) => n + l.commitments.length, 0) }, null, 2)); else console.log(`Wrote ${rel(dir)} (${packet.status}, ${lanes.length} lane(s), ${lanes.reduce((n,l) => n+l.commitments.length,0)} commitments)`); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error(`Commitment ledger failed: ${e.message}`); process.exit(1); });
