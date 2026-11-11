#!/usr/bin/env node
/**
 * Offline service verification pack for Normies services.
 *
 * Turns the local service evidence graph into one consumer-facing verification
 * packet. It checks packet presence, JSON readability, evidence hashes, token
 * consistency, and forbidden live-action shapes before a service is handed to
 * an operator or recipient.
 *
 * No RPC, API calls, signing, payments, transfers, deployment, posting, or
 * broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-verification-packs');
const MAX_TOKEN = 9999;
const PACKETS = [
  ['service-launch-readiness', 'launch-readiness.json', 'launch-readiness'],
  ['service-approval-rooms', 'approval-room.json', 'approval'],
  ['service-consumer-simulations', 'consumer-simulator.json', 'consumer-simulator'],
  ['service-compliance-rooms', 'compliance-room.json', 'compliance'],
  ['service-audit-trails', 'audit-trail.json', 'audit-trail'],
  ['service-dependency-maps', 'dependency-map.json', 'dependency-map'],
  ['service-change-impacts', 'change-impact.json', 'change-impact'],
  ['service-rollback-rooms', 'rollback-room.json', 'rollback'],
];
const FORBIDDEN = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|--broadcast|--send\b|--live\b|cast\s+send|forge\s+script\b.*broadcast|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const SAFE_BOUNDARY = /(?:offline|local|dry[- ]run|read[- ]only|no\s+(?:rpc|api|sign|signing|payment|transfer|deployment|posting|broadcast))/i;
const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const parseJson = p => { try { return JSON.parse(read(p)); } catch { return null; } };
const list = p => { try { return fs.readdirSync(p); } catch { return []; } };
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const token = v => { if (!/^\d+$/.test(String(v)) || Number(v) > MAX_TOKEN) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); };
const positive = (v, flag, max = 100) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; };

export function parseArgs(argv) {
  const o = { token: null, tokens: null, recent: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') o.token = token(value(argv, ++i, a));
    else if (a === '--tokens') o.tokens = value(argv, ++i, a).split(',').map(x => token(x.trim()));
    else if (a === '--recent') o.recent = positive(value(argv, ++i, a), a);
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [o.token !== null, Boolean(o.tokens), o.recent !== null].filter(Boolean).length;
  if (!o.help && selectors !== 1) throw new Error('Choose exactly one selector: --token, --tokens, or --recent');
  return o;
}

function latestCensus() {
  const root = path.join(DATA, 'census');
  const files = list(root).filter(x => x.endsWith('.json')).sort();
  const data = files.length ? parseJson(path.join(root, files.at(-1))) : null;
  return Array.isArray(data?.agents) ? data.agents : Array.isArray(data?.tokens) ? data.tokens : [];
}
function selectedAgents(opts) {
  const rows = latestCensus();
  const byId = id => {
    const row = rows.find(x => String(x.tokenId) === String(id));
    return { tokenId: String(id), name: String(row?.name || `Normie #${id}`), type: String(row?.type || 'Unknown'), operator: String(row?.operator || row?.registeredBy || 'unknown') };
  };
  if (opts.token !== null) return [byId(opts.token)];
  if (opts.tokens) return opts.tokens.map(byId);
  return rows.slice(0, opts.recent).map(row => byId(row.tokenId));
}
function packetPath(tokenId, rootName, fileName, dataDir = DATA) {
  const root = path.join(dataDir, rootName);
  const dirs = list(root).filter(name => name.includes(`token-${tokenId}`) || name.split(/[^0-9]+/).includes(String(tokenId))).sort().reverse();
  for (const dir of dirs) {
    const candidate = path.join(root, dir, fileName);
    if (exists(candidate)) return candidate;
  }
  return null;
}
function statusOf(data, body) {
  const raw = String(data?.status || data?.decision || data?.overallStatus || data?.result || '').toUpperCase();
  if (/BLOCK|REFUSE|HOLD/.test(raw) || /\bBLOCK\b/i.test(body)) return 'BLOCK';
  if (/REVIEW|REPAIR|ESCALATE/.test(raw) || /\b(REVIEW|REPAIR|ESCALATE)\b/i.test(body)) return 'REVIEW';
  return 'READY';
}
function finding(severity, id, message, file = null) { return { severity, id, message, file }; }
function packetTokenId(data, body) {
  const candidate = data?.tokenId ?? data?.token ?? data?.normie?.tokenId;
  if (candidate !== undefined && /^\d+$/.test(String(candidate))) return String(Number(candidate));
  const match = body.match(/(?:tokenId|token id|Normie\s+#)\s*[:#]?\s*(\d{1,4})/i);
  return match ? String(Number(match[1])) : null;
}

export function inspectAgent(agent, dataDir = DATA) {
  const packets = PACKETS.map(([root, file, kind]) => {
    const full = packetPath(agent.tokenId, root, file, dataDir);
    if (!full) return { kind, present: false, path: null, status: 'MISSING', parseable: false, tokenMatch: false, safeBoundary: false, unsafe: false, sha256: null, bytes: 0 };
    const body = read(full);
    const data = parseJson(full);
    const packetId = packetTokenId(data, body);
    return { kind, present: true, path: rel(full), status: statusOf(data, body), parseable: Boolean(data), tokenMatch: packetId === null || packetId === agent.tokenId, safeBoundary: SAFE_BOUNDARY.test(body), unsafe: FORBIDDEN.test(body), sha256: sha256(body), bytes: Buffer.byteLength(body), packetTokenId: packetId };
  });
  const findings = [];
  for (const packet of packets) {
    if (!packet.present) findings.push(finding('REVIEW', 'missing-packet', `${packet.kind} packet is missing.`));
    else {
      if (!packet.parseable) findings.push(finding('BLOCK', 'invalid-json', `${packet.kind} is not valid JSON.`, packet.path));
      if (!packet.tokenMatch) findings.push(finding('BLOCK', 'token-mismatch', `${packet.kind} identifies a different token.`, packet.path));
      if (packet.unsafe) findings.push(finding('BLOCK', 'unsafe-command-shape', `${packet.kind} contains a forbidden live-action shape.`, packet.path));
      if (!packet.safeBoundary) findings.push(finding('REVIEW', 'boundary-not-explicit', `${packet.kind} does not state a local or dry-run boundary.`, packet.path));
      if (packet.status === 'BLOCK') findings.push(finding('BLOCK', 'upstream-block', `${packet.kind} is already BLOCK.`, packet.path));
      else if (packet.status === 'REVIEW') findings.push(finding('REVIEW', 'upstream-review', `${packet.kind} requires review.`, packet.path));
    }
  }
  const blocks = findings.filter(x => x.severity === 'BLOCK').length;
  const reviews = findings.filter(x => x.severity === 'REVIEW').length;
  const decision = blocks ? 'BLOCK' : reviews ? 'REVIEW' : 'READY';
  return { tokenId: agent.tokenId, normieName: agent.name, type: agent.type, operator: agent.operator, decision, nextVerb: decision === 'READY' ? `hand ${agent.name} to a service recipient with local evidence` : decision === 'BLOCK' ? `repair blocked service evidence for ${agent.name}` : `review service evidence gaps for ${agent.name}`, packets, findings, boundary: 'Offline verification only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.' };
}

export function validatePack(pack) {
  const errors = [];
  if (pack?.schema !== 'normies.serviceVerificationPack.v1') errors.push('schema mismatch');
  if (!Array.isArray(pack?.agents) || !pack.agents.length) errors.push('agents required');
  for (const agent of pack?.agents || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(agent.decision)) errors.push(`bad decision ${agent.tokenId}`);
    for (const p of agent.packets || []) {
      if (p.present && (!p.parseable || !/^[a-f0-9]{64}$/.test(p.sha256))) errors.push(`bad packet receipt ${agent.tokenId}/${p.kind}`);
      if (p.unsafe) errors.push(`unsafe packet ${agent.tokenId}/${p.kind}`);
    }
  }
  return errors;
}
function markdown(pack) {
  const lines = ['# Normies service verification pack', '', `Generated: ${pack.generatedAt}`, `Overall decision: **${pack.decision}**`, '', 'This is an offline evidence check. It is not permission to deploy, post, sign, pay, transfer, or broadcast.', ''];
  for (const a of pack.agents) {
    lines.push(`## ${a.normieName} (#${a.tokenId})`, '', `Decision: **${a.decision}**`, `Next verb: ${a.nextVerb}`, '', '| Packet | Status | JSON | Token match | Safe boundary | SHA-256 |', '|---|---|---|---|---|---|');
    for (const p of a.packets) lines.push(`| ${p.kind} | ${p.present ? p.status : 'MISSING'}${p.unsafe ? ' / UNSAFE' : ''} | ${p.parseable ? 'yes' : 'no'} | ${p.tokenMatch ? 'yes' : 'no'} | ${p.safeBoundary ? 'yes' : 'no'} | ${p.sha256 || 'none'} |`);
    if (a.findings.length) lines.push('', 'Findings:', ...a.findings.map(f => `- **${f.severity}** ${f.id}: ${f.message}${f.file ? ` (${f.file})` : ''}`));
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}
function html(pack) { return `<!doctype html><meta charset="utf-8"><title>Normies service verification pack</title><style>body{font:15px system-ui;max-width:1150px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%;margin-bottom:2rem}td,th{padding:.45rem;border-bottom:1px solid #444;text-align:left}.READY{color:#8f8}.REVIEW{color:#fc6}.BLOCK{color:#f88}.finding{margin:.3rem 0}</style><h1>Normies service verification pack</h1><p>Decision: <b class="${pack.decision}">${pack.decision}</b> | ${esc(pack.generatedAt)}</p>${pack.agents.map(a => `<h2>${esc(a.normieName)} (#${esc(a.tokenId)}) <span class="${a.decision}">${a.decision}</span></h2><p>${esc(a.nextVerb)}</p><table><tr><th>Packet</th><th>Status</th><th>JSON</th><th>Token</th><th>Boundary</th><th>Hash</th></tr>${a.packets.map(p => `<tr><td>${esc(p.kind)}</td><td>${p.present ? esc(p.status) : 'MISSING'}${p.unsafe ? ' / UNSAFE' : ''}</td><td>${p.parseable ? 'yes' : 'no'}</td><td>${p.tokenMatch ? 'yes' : 'no'}</td><td>${p.safeBoundary ? 'yes' : 'no'}</td><td><code>${esc(p.sha256 || 'none')}</code></td></tr>`).join('')}</table>${a.findings.map(f => `<p class="finding"><b class="${f.severity}">${f.severity}</b> ${esc(f.id)}: ${esc(f.message)}</p>`).join('')}`).join('')}<p>Offline only. No signing, payments, transfers, deployment, posting, or broadcasts.</p>`; }
function csvText(pack) { const rows = [['tokenId','name','decision','packet','status','present','parseable','tokenMatch','safeBoundary','unsafe','sha256','path']]; for (const a of pack.agents) for (const p of a.packets) rows.push([a.tokenId,a.normieName,a.decision,p.kind,p.status,p.present,p.parseable,p.tokenMatch,p.safeBoundary,p.unsafe,p.sha256 || '',p.path || '']); return rows.map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function write(p, body, mode) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body, mode ? { mode } : undefined); }
export function writePack(pack, outRoot) {
  const dir = path.join(outRoot, pack.selector); fs.mkdirSync(dir, { recursive: true });
  write(path.join(dir, 'service-verification-pack.json'), JSON.stringify(pack, null, 2) + '\n');
  write(path.join(dir, 'service-verification-pack.md'), markdown(pack));
  write(path.join(dir, 'service-verification-pack.csv'), csvText(pack));
  write(path.join(dir, 'index.html'), html(pack));
  write(path.join(dir, 'verify-pack.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("service-verification-pack.json","utf8")); const ok=p.schema==="normies.serviceVerificationPack.v1"&&p.agents.length>0&&p.agents.every(a=>["READY","REVIEW","BLOCK"].includes(a.decision)&&a.packets.every(x=>!x.present||(/^[a-f0-9]{64}$/.test(x.sha256)&&x.parseable&&!x.unsafe))); if(!ok) process.exit(1); console.log("PASS",p.decision,p.agents.length,"agents; evidence-bound verification");\'\n', 0o755);
  write(path.join(dir, 'README.md'), '# Service verification pack\n\nReview `service-verification-pack.md` or `index.html`, then run `./verify-pack.sh`. READY means the local packet checks passed. It is not permission for live action.\n');
  return dir;
}
export function buildPack({ agents, selector, out = DEFAULT_OUT, now = new Date() }) {
  const rows = agents.map(agent => inspectAgent(agent));
  const decision = rows.some(x => x.decision === 'BLOCK') ? 'BLOCK' : rows.some(x => x.decision === 'REVIEW') ? 'REVIEW' : 'READY';
  const pack = { schema: 'normies.serviceVerificationPack.v1', generatedAt: now.toISOString(), selector, decision, summary: { agents: rows.length, ready: rows.filter(x => x.decision === 'READY').length, review: rows.filter(x => x.decision === 'REVIEW').length, blocked: rows.filter(x => x.decision === 'BLOCK').length }, agents: rows, localOnly: true };
  const errors = validatePack(pack); if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`);
  pack.outputDir = rel(writePack(pack, out)); return pack;
}
function usage() { console.log('Usage: node src/agent-tools/service-verification-pack.mjs --token <id> | --tokens <id,id> | --recent <N> [--out DIR] [--json]'); }
async function main() { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) return usage(); const agents = selectedAgents(opts); if (!agents.length) throw new Error('No agents found in census'); const selector = opts.token ? `token-${opts.token}` : opts.tokens ? `tokens-${opts.tokens.join('-')}` : `recent-${opts.recent}`; const pack = buildPack({ agents, selector, out: opts.out }); console.log(opts.json ? JSON.stringify(pack, null, 2) : `SERVICE_VERIFICATION_PACK ${pack.decision} agents=${pack.summary.agents} ready=${pack.summary.ready} review=${pack.summary.review} blocked=${pack.summary.blocked} output=${pack.outputDir}`); } catch (e) { console.error(`ERROR: ${e.message}`); process.exitCode = 1; } }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();
