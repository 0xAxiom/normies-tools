#!/usr/bin/env node
/**
 * Offline portfolio review for Normie service lanes.
 *
 * Scans saved service evidence across tokens, ranks blocked or stale lanes,
 * and emits a portable owner review room. No RPC, API calls, signing,
 * payments, transfers, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-portfolio-reviews');
const MAX_TOKEN = 9999;
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|buy now|sell now)/i;
const STATUS_RANK = { BLOCKED: 4, REVIEW: 3, STALE: 2, READY: 1, UNCLASSIFIED: 0 };
const SOURCE_KINDS = [
  ['service-control-towers', 'operations'],
  ['service-lifecycle-replays', 'lifecycle'],
  ['service-renewal-rooms', 'continuity'],
  ['service-release-rooms', 'change'],
  ['service-continuity-briefs', 'continuity'],
  ['service-compliance-rooms', 'safety'],
  ['service-approval-rooms', 'governance'],
];

const list = p => { try { return fs.readdirSync(p); } catch { return []; } };
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const json = p => { try { return JSON.parse(read(p)); } catch { return null; } };
const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const positive = (v, flag, max) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; };
const token = v => { if (!/^\d+$/.test(String(v)) || Number(v) > MAX_TOKEN) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); };

export function parseArgs(argv) {
  const opts = { token: null, recent: null, staleDays: 30, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = token(value(argv, ++i, a));
    else if (a === '--recent') opts.recent = positive(value(argv, ++i, a), a, 1000);
    else if (a === '--stale-days') opts.staleDays = positive(value(argv, ++i, a), a, 3650);
    else if (a === '--out') opts.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!opts.help && opts.token === null && opts.recent === null) throw new Error('selector is required: use --token or --recent');
  return opts;
}

function tokenFromName(name) {
  const match = name.match(/(?:^|[-_])token[-_](\d+)(?:[-_]|$)/i);
  return match ? token(match[1]) : null;
}
function firstJson(dir) {
  const preferred = ['control-tower.json', 'lifecycle-replay.json', 'renewal-room.json', 'release-room.json', 'continuity-brief.json', 'compliance-room.json', 'approval-room.json'];
  for (const name of preferred) if (exists(path.join(dir, name))) return path.join(dir, name);
  const found = list(dir).filter(name => name.endsWith('.json')).sort();
  return found.length ? path.join(dir, found.at(-1)) : null;
}
function rawStatus(packet, body) {
  const raw = String(packet?.status || packet?.decision || packet?.overallStatus || packet?.route || '').toUpperCase();
  if (/BLOCK|REFUSE|HOLD/.test(raw) || /\bBLOCK\b/i.test(body)) return 'BLOCK';
  if (/REVIEW|REPAIR|ESCALATE/.test(raw) || /\b(REVIEW|REPAIR|ESCALATE)\b/i.test(body)) return 'REVIEW';
  if (/READY|PASS|APPROVE|ACCEPT/.test(raw)) return raw === 'PASS' ? 'PASS' : 'READY';
  return 'UNKNOWN';
}
function modifiedAt(file, packet) {
  try { return packet?.generatedAt || fs.statSync(file).mtime.toISOString(); } catch { return packet?.generatedAt || null; }
}
function lanePriority(status, stale) { return status === 'BLOCK' ? 'BLOCKED' : status === 'REVIEW' ? 'REVIEW' : stale ? 'STALE' : status === 'UNKNOWN' ? 'UNCLASSIFIED' : 'READY'; }

export function collectLanes({ dataDir = DATA, tokenId = null, now = new Date(), staleDays = 30 } = {}) {
  const cutoff = now.getTime() - staleDays * 86400000;
  const byToken = new Map();
  for (const [kind, stage] of SOURCE_KINDS) {
    const base = path.join(dataDir, kind);
    for (const name of list(base)) {
      const id = tokenFromName(name);
      if (!id || (tokenId && id !== tokenId)) continue;
      const file = firstJson(path.join(base, name));
      if (!file) continue;
      const body = read(file); const packet = json(file); if (!packet) continue;
      const at = modifiedAt(file, packet); const time = Date.parse(at || '');
      const row = { kind, stage, source: rel(file), status: rawStatus(packet, body), modifiedAt: at, unsafe: UNSAFE.test(body), sha256: sha(body), bytes: Buffer.byteLength(body) };
      if (!byToken.has(id)) byToken.set(id, []);
      byToken.get(id).push(row);
      if (!Number.isNaN(time) && time < cutoff) row.staleSource = true;
    }
  }
  return [...byToken.entries()].map(([id, sources]) => {
    const statuses = sources.map(s => s.status);
    const status = statuses.includes('BLOCK') ? 'BLOCK' : statuses.includes('REVIEW') ? 'REVIEW' : statuses.length ? 'READY' : 'UNKNOWN';
    const newest = sources.map(s => Date.parse(s.modifiedAt || '')).filter(Number.isFinite).sort((a, b) => b - a)[0] || 0;
    const stale = newest > 0 && newest < cutoff;
    const stageSet = [...new Set(sources.map(s => s.stage))].sort();
    return { tokenId: id, status, priority: lanePriority(status, stale), stale, stages: stageSet.length, packets: sources.length, blockedPackets: sources.filter(s => s.status === 'BLOCK').length, unsafePackets: sources.filter(s => s.unsafe).length, newestAt: newest ? new Date(newest).toISOString() : null, source: sources[0]?.source || null, sources, sha256: sha(JSON.stringify(sources)) };
  }).sort((a, b) => (STATUS_RANK[b.priority] || 0) - (STATUS_RANK[a.priority] || 0) || (b.newestAt || '').localeCompare(a.newestAt || '') || a.tokenId.localeCompare(b.tokenId));
}

export function aggregatePortfolio({ lanes, now = new Date(), staleDays = 30 }) {
  const cutoff = now.getTime() - staleDays * 86400000;
  const normalized = [...lanes].map(lane => {
    const candidate = lane.newestAt || lane.modifiedAt || null;
    const parsed = candidate ? Date.parse(candidate) : NaN;
    const stale = Boolean(lane.stale) || (Number.isFinite(parsed) && parsed < cutoff);
    return { ...lane, stale, priority: lane.priority && !(stale && lane.priority === 'READY') ? lane.priority : lanePriority(lane.status, stale) };
  }).sort((a, b) => (STATUS_RANK[b.priority] || 0) - (STATUS_RANK[a.priority] || 0) || (b.newestAt || b.modifiedAt || '').localeCompare(a.newestAt || a.modifiedAt || '') || String(a.tokenId).localeCompare(String(b.tokenId)));
  const blocked = normalized.filter(lane => lane.status === 'BLOCK').length;
  const review = normalized.filter(lane => lane.status === 'REVIEW').length;
  const stale = normalized.filter(lane => lane.stale).length;
  const status = blocked || review || stale ? 'REVIEW' : normalized.length ? 'READY' : 'MISSING';
  const packet = {
    schema: 'normies.servicePortfolioReview.v1',
    generatedAt: now.toISOString(),
    status,
    summary: { lanes: normalized.length, blocked, review, stale, packets: normalized.reduce((sum, lane) => sum + Number(lane.packets || 0), 0), unsafePackets: normalized.reduce((sum, lane) => sum + Number(lane.unsafePackets || 0), 0), staleDays },
    lanes: normalized,
    nextVerbs: normalized.slice(0, 5).map(lane => lane.status === 'BLOCK' ? `node src/agent-tools/service-compliance-room.mjs --token ${lane.tokenId}` : `node src/agent-tools/service-lifecycle-replay.mjs --token ${lane.tokenId}`),
    boundary: 'Offline local service portfolio review only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.',
  };
  const errors = validatePortfolio(packet); if (errors.length) throw new Error(errors.join('; '));
  return packet;
}

export function validatePortfolio(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioReview.v1') errors.push('schema mismatch');
  if (!['READY', 'REVIEW', 'MISSING'].includes(packet?.status)) errors.push('bad status');
  if (!Array.isArray(packet?.lanes)) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(String(lane.tokenId))) errors.push(`bad token ${lane.tokenId}`);
    if (!/^[a-f0-9]{64}$/.test(lane.sha256 || '')) errors.push(`bad hash ${lane.tokenId}`);
    if (!['BLOCKED', 'REVIEW', 'STALE', 'READY', 'UNCLASSIFIED'].includes(lane.priority)) errors.push(`bad priority ${lane.tokenId}`);
    if (typeof lane.stale !== 'boolean') errors.push(`bad stale flag ${lane.tokenId}`);
  }
  for (const verb of packet?.nextVerbs || []) if (UNSAFE.test(verb)) errors.push(`unsafe next verb ${verb}`);
  return errors;
}

function markdown(p) {
  return ['# Normies service portfolio review', '', `Generated: ${p.generatedAt}`, `Status: **${p.status}**`, '', p.boundary, '', `Lanes: ${p.summary.lanes} | Packets: ${p.summary.packets} | Blocked: ${p.summary.blocked} | Review: ${p.summary.review} | Stale: ${p.summary.stale}`, '', '## Ranked lanes', '', '| Token | Priority | Status | Stages | Packets | Newest | Source |', '|---:|---|---|---:|---:|---|---|', ...p.lanes.map(l => `| #${l.tokenId} | ${l.priority} | ${l.status} | ${l.stages} | ${l.packets} | ${l.newestAt || 'none'} | ${l.source || 'none'} |`), '', '## Safe next verbs', '', ...p.nextVerbs.map(v => `- [0m\`${v}\``), ''].join('\n').replaceAll('\u001b[0m', '');
}
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio review</title><style>body{font:15px system-ui;max-width:1250px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.BLOCKED{color:#f88}.REVIEW,.STALE{color:#fc6}.READY{color:#8f8}code{color:#9cf}</style><h1>Normies service portfolio review</h1><p>Status: <b>${esc(p.status)}</b> | Lanes: ${p.summary.lanes} | Blocked: ${p.summary.blocked} | Stale: ${p.summary.stale}</p><p>${esc(p.boundary)}</p><table><tr><th>Token</th><th>Priority</th><th>Status</th><th>Stages</th><th>Packets</th><th>Newest</th><th>Source</th></tr>${p.lanes.map(l => `<tr><td>#${esc(l.tokenId)}</td><td class="${esc(l.priority)}">${esc(l.priority)}</td><td>${esc(l.status)}</td><td>${l.stages}</td><td>${l.packets}</td><td>${esc(l.newestAt || 'none')}</td><td><code>${esc(l.source || 'none')}</code></td></tr>`).join('')}</table>`; }
function csvText(p) { return [['tokenId','priority','status','stale','stages','packets','blockedPackets','unsafePackets','newestAt','source','sha256'], ...p.lanes.map(l => [l.tokenId,l.priority,l.status,l.stale,l.stages,l.packets,l.blockedPackets,l.unsafePackets,l.newestAt,l.source,l.sha256])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function writeReview(p, out) { const dir = path.join(out, `portfolio-${p.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'portfolio-review.json'), JSON.stringify(p, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'portfolio-review.md'), markdown(p)); fs.writeFileSync(path.join(dir, 'portfolio-review.csv'), csvText(p)); fs.writeFileSync(path.join(dir, 'index.html'), html(p)); fs.writeFileSync(path.join(dir, 'verify-portfolio-review.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("portfolio-review.json","utf8")); if(p.schema!=="normies.servicePortfolioReview.v1"||!Array.isArray(p.lanes)||p.lanes.some(l=>!/^[a-f0-9]{64}$/.test(l.sha256))) process.exit(1); console.log("PASS portfolio review",p.summary.lanes,"lanes",p.summary.packets,"packets");\'\n', { mode: 0o755 }); fs.writeFileSync(path.join(dir, 'README.md'), '# Portfolio review\n\nRun `./verify-portfolio-review.sh` to validate this local review packet.\n'); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-review.mjs --token <id> | --recent <N> [--stale-days N] [--out DIR] [--json]'); }

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) usage();
    else {
      const lanes = collectLanes({ tokenId: opts.token, staleDays: opts.staleDays });
      const selected = opts.recent ? lanes.slice(0, opts.recent) : lanes;
      if (!selected.length) throw new Error('No local service evidence found for the selected scope');
      const packet = aggregatePortfolio({ lanes: selected, staleDays: opts.staleDays });
      packet.outputDir = rel(writeReview(packet, opts.out));
      console.log(opts.json ? JSON.stringify(packet, null, 2) : `PORTFOLIO_REVIEW ${packet.status} lanes=${packet.summary.lanes} blocked=${packet.summary.blocked} stale=${packet.summary.stale} output=${packet.outputDir}`);
    }
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}
