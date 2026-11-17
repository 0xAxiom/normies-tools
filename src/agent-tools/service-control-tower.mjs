#!/usr/bin/env node
/**
 * Offline service control tower for Normie services.
 *
 * Aggregates local service packets into a ranked operator queue. Unlike a
 * single readiness board, this packet explains why a lane needs attention,
 * which evidence is stale or missing, and the safest local command to rerun.
 * It is deliberately local-only: no RPC, API calls, signing, payments,
 * transfers, deployment, posting, or broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-control-tower.mjs --token 7593
 *   node src/agent-tools/service-control-tower.mjs --recent 5 --json
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-control-towers');
const MAX_TOKEN = 9999;
const STATUS_RANK = { READY: 0, REVIEW: 1, BLOCK: 2, MISSING: 3 };
const SOURCES = [
  ['compliance', 'service-compliance-rooms', 'compliance-room.json', 'Compliance controls'],
  ['launch', 'service-launch-readiness', 'launch-readiness.json', 'Launch readiness'],
  ['release', 'service-release-rooms', 'release-room.json', 'Release evidence'],
  ['audit', 'service-audit-trails', 'audit-trail.json', 'Evidence audit'],
  ['resilience', 'service-resilience-labs', 'resilience-lab.json', 'Resilience rehearsal'],
  ['continuity', 'service-continuity-briefs', 'continuity-brief.json', 'Continuity checkpoints'],
  ['approval', 'service-approval-rooms', 'approval-room.json', 'Approval decision'],
  ['rollback', 'service-rollback-rooms', 'rollback-room.json', 'Rollback rehearsal'],
];
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|--broadcast|--send\b|--live\b|cast\s+send|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const parseJson = p => { try { return JSON.parse(read(p)); } catch { return null; } };
const list = p => { try { return fs.readdirSync(p); } catch { return []; } };
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const token = v => { if (!/^\d+$/.test(String(v)) || Number(v) > MAX_TOKEN) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); };
const positive = (v, flag, max = 250) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; };

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, out: DEFAULT_OUT, sinceDays: 180, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = token(value(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = value(argv, ++i, a).split(',').map(x => token(x.trim()));
    else if (a === '--recent') opts.recent = positive(value(argv, ++i, a), a);
    else if (a === '--since-days') opts.sinceDays = positive(value(argv, ++i, a), a, 3650);
    else if (a === '--out') opts.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, Boolean(opts.tokens), opts.recent !== null].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error('Choose exactly one selector: --token, --tokens, or --recent');
  return opts;
}

function latestCensus(dataDir = DATA) {
  const dir = path.join(dataDir, 'census');
  const file = list(dir).filter(x => x.endsWith('.json')).sort().at(-1);
  const data = file ? parseJson(path.join(dir, file)) : null;
  return data?.agents || data?.tokens || data?.results || [];
}
function selectedIds(opts) {
  if (opts.token !== null) return [opts.token];
  if (opts.tokens) return opts.tokens;
  return latestCensus().slice(0, opts.recent).map(row => String(row.tokenId)).filter(Boolean);
}
function locate(root, tokenId, file, dataDir = DATA) {
  const base = path.join(dataDir, root); if (!exists(base)) return null;
  const dirs = list(base).filter(x => x.includes(`token-${tokenId}`) || x.split(/[^0-9]+/).includes(tokenId)).sort().reverse();
  for (const dir of dirs) { const candidate = path.join(base, dir, file); if (exists(candidate)) return candidate; }
  return null;
}
function statusOf(data, body) {
  const raw = String(data?.status || data?.decision || data?.overallStatus || data?.result || '').toUpperCase();
  if (/BLOCK|REFUSE|HOLD/.test(raw) || /\bBLOCK\b/i.test(body)) return 'BLOCK';
  if (/REVIEW|REPAIR|ESCALATE/.test(raw) || /\b(REVIEW|REPAIR|ESCALATE)\b/i.test(body)) return 'REVIEW';
  return 'READY';
}
function identity(id, dataDir = DATA) {
  const row = latestCensus(dataDir).find(x => String(x.tokenId) === id);
  return { tokenId: id, name: String(row?.name || `Normie #${id}`), type: String(row?.type || 'Unknown'), operator: String(row?.operator || row?.registeredBy || 'unknown') };
}

export function collectTowerEvidence(tokenId, dataDir = DATA, sinceDays = 180, now = Date.now()) {
  const cutoff = now - sinceDays * 86400000;
  return SOURCES.map(([kind, root, file, label]) => {
    const source = locate(root, tokenId, file, dataDir);
    if (!source) return { kind, label, source: null, status: 'MISSING', stale: true, unsafe: false, bytes: 0, sha256: null };
    const body = read(source); const data = parseJson(source); const stat = fs.statSync(source);
    return { kind, label, source: path.relative(dataDir, source).replaceAll(path.sep, '/'), status: statusOf(data, body), stale: stat.mtimeMs < cutoff, unsafe: UNSAFE.test(body), modifiedAt: stat.mtime.toISOString(), bytes: stat.size, sha256: sha(body) };
  });
}
function effectiveStatus(row) { return row.unsafe || row.status === 'BLOCK' ? 'BLOCK' : row.stale || row.status === 'REVIEW' ? 'REVIEW' : row.status; }
function laneStatus(evidence) { return evidence.reduce((worst, row) => STATUS_RANK[effectiveStatus(row)] > STATUS_RANK[worst] ? effectiveStatus(row) : worst, 'READY'); }
function priority(status, missing, stale, blocked) { return status === 'BLOCK' ? 100 + blocked * 10 : status === 'MISSING' ? 80 + missing * 5 : status === 'REVIEW' ? 50 + stale * 3 : 10; }
function nextAction(lane) {
  if (lane.blocked.length) return `inspect blocked evidence: ${lane.blocked.join(', ')}`;
  if (lane.missing.length) return `generate missing evidence: ${lane.missing[0]}`;
  if (lane.stale.length) return `refresh stale evidence: ${lane.stale[0]}`;
  return 'run the verifier and hand the lane to the next reviewer';
}

export function buildControlTower({ ids, sinceDays = 180, dataDir = DATA, out = null, now = new Date() }) {
  if (!ids?.length) throw new Error('No token ids found in census');
  const lanes = ids.map(id => {
    const evidence = collectTowerEvidence(id, dataDir, sinceDays, now.getTime());
    const missing = evidence.filter(x => !x.source).map(x => x.kind);
    const stale = evidence.filter(x => x.source && x.stale).map(x => x.kind);
    const blocked = evidence.filter(x => x.status === 'BLOCK' || x.unsafe).map(x => x.kind);
    const status = laneStatus(evidence);
    const lane = { ...identity(id, dataDir), status, evidence, missing, stale, blocked, priority: priority(status, missing.length, stale.length, blocked.length), safeCommands: [
      `node src/agent-tools/service-control-tower.mjs --token ${id} --since-days ${sinceDays}`,
      `node src/agent-tools/service-fleet-board.mjs --token ${id} --since-days ${sinceDays}`,
      `node src/agent-tools/service-audit-trail.mjs --token ${id} --since-days ${sinceDays}`,
    ].filter(x => !UNSAFE.test(x)) };
    lane.nextAction = nextAction(lane);
    lane.newVerb = `owners and builders can route ${lane.name} service work from one evidence-ranked queue`;
    return lane;
  }).sort((a, b) => b.priority - a.priority || Number(a.tokenId) - Number(b.tokenId));
  const summary = { lanes: lanes.length, ready: lanes.filter(x => x.status === 'READY').length, review: lanes.filter(x => x.status === 'REVIEW').length, blocked: lanes.filter(x => x.status === 'BLOCK').length, missingEvidence: lanes.reduce((n, x) => n + x.missing.length, 0), staleEvidence: lanes.reduce((n, x) => n + x.stale.length, 0), blockedEvidence: lanes.reduce((n, x) => n + x.blocked.length, 0) };
  const status = summary.blocked ? 'BLOCK' : summary.review || summary.missingEvidence ? 'REVIEW' : 'READY';
  const packet = { schema: 'normies.serviceControlTower.v1', generatedAt: now.toISOString(), selector: ids.length === 1 ? `token-${ids[0]}` : `tokens-${ids.join('-')}`, sinceDays, status, summary, lanes, newVerb: 'owners and builders can prioritize a whole Normie service fleet from one evidence-ranked control tower', boundary: 'Offline local service operations only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.' };
  const errors = validateControlTower(packet); if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`);
  if (out) packet.outputDir = writeTower(packet, out);
  return packet;
}

export function validateControlTower(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceControlTower.v1') errors.push('schema mismatch');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(String(lane.tokenId))) errors.push(`bad token id ${lane.tokenId}`);
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`bad status ${lane.tokenId}`);
    if (!Number.isInteger(lane.priority) || lane.priority < 0) errors.push(`bad priority ${lane.tokenId}`);
    for (const row of lane.evidence || []) if (row.source && (!/^[a-f0-9]{64}$/.test(row.sha256) || row.bytes < 1)) errors.push(`bad evidence hash ${lane.tokenId}/${row.kind}`);
    if ((lane.safeCommands || []).some(cmd => UNSAFE.test(cmd))) errors.push(`unsafe command ${lane.tokenId}`);
  }
  return errors;
}
function markdown(p) {
  const lines = ['# Normies service control tower', '', `Status: **${p.status}**`, `Generated: ${p.generatedAt}`, '', p.newVerb, '', p.boundary, '', '| Priority | Normie | Status | Missing | Stale | Blocked | Next action |', '|---:|---|---|---:|---:|---:|---|'];
  for (const l of p.lanes) lines.push(`| ${l.priority} | ${l.name} (#${l.tokenId}) | ${l.status} | ${l.missing.length} | ${l.stale.length} | ${l.blocked.length} | ${l.nextAction} |`);
  lines.push('', '## Ranked safe commands', '');
  for (const l of p.lanes) lines.push(`### ${l.name} (#${l.tokenId})`, `**Next action:** ${l.nextAction}`, ...l.safeCommands.map(c => `- \`${c}\``), '');
  lines.push('Local only. Review BLOCK and REVIEW lanes before any live service action.', '');
  return lines.join('\n');
}
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service control tower</title><style>body{font:15px system-ui;max-width:1250px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.READY{color:#8f8}.REVIEW{color:#fc6}.BLOCK{color:#f88}code{color:#9cf}</style><h1>Normies service control tower</h1><p>Status: <b class="${p.status}">${p.status}</b> | ${esc(p.newVerb)}</p><table><tr><th>Priority</th><th>Normie</th><th>Status</th><th>Missing</th><th>Stale</th><th>Blocked</th><th>Next action</th></tr>${p.lanes.map(l => `<tr><td>${l.priority}</td><td>${esc(l.name)} (#${esc(l.tokenId)})</td><td class="${l.status}">${l.status}</td><td>${l.missing.length}</td><td>${l.stale.length}</td><td>${l.blocked.length}</td><td>${esc(l.nextAction)}</td></tr>`).join('')}</table><p>Local only. No signing, payments, transfers, deployment, posting, or broadcasts.</p>`; }
function csvText(p) { const rows = [['priority','tokenId','name','status','missing','stale','blocked','nextAction']]; for (const l of p.lanes) rows.push([l.priority,l.tokenId,l.name,l.status,l.missing.join(';'),l.stale.join(';'),l.blocked.join(';'),l.nextAction]); return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }
function writeTower(p, root) { const dir = path.join(root, p.selector); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'control-tower.json'), JSON.stringify(p, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'control-tower.md'), markdown(p)); fs.writeFileSync(path.join(dir, 'control-tower.csv'), csvText(p)); fs.writeFileSync(path.join(dir, 'index.html'), html(p)); fs.writeFileSync(path.join(dir, 'safe-tower-commands.sh'), `#!/bin/sh\nset -eu\n# Local-only commands. Review before running.\n${[...new Set(p.lanes.flatMap(x => x.safeCommands))].join('\n')}\n`, { mode: 0o755 }); fs.writeFileSync(path.join(dir, 'verify-control-tower.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("control-tower.json","utf8")); const ok=p.schema==="normies.serviceControlTower.v1"&&p.lanes.length>0&&p.lanes.every(x=>["READY","REVIEW","BLOCK"].includes(x.status)&&Number.isInteger(x.priority)); if(!ok) process.exit(1); console.log("PASS",p.status,p.summary.lanes,"lanes",p.summary.blocked,"blocked");\'\n', { mode: 0o755 }); fs.writeFileSync(path.join(dir, 'README.md'), '# Service control tower\n\nRun `./verify-control-tower.sh` to validate this local evidence-ranked operations packet.\n'); return rel(dir); }
function usage() { console.log('Usage: node src/agent-tools/service-control-tower.mjs --token <id> | --tokens <id,id> | --recent <N> [--since-days N] [--out DIR] [--json]'); }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) { usage(); process.exit(0); } const packet = buildControlTower({ ids: selectedIds(opts), sinceDays: opts.sinceDays, out: opts.out }); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_CONTROL_TOWER ${packet.status} lanes=${packet.summary.lanes} ready=${packet.summary.ready} review=${packet.summary.review} blocked=${packet.summary.blocked} output=${packet.outputDir || 'not-written'}`); } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }
