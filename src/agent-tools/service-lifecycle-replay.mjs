#!/usr/bin/env node
/**
 * Offline service lifecycle replay for Normies.
 *
 * Reconstructs the local evidence timeline for one token, groups packets by
 * lifecycle stage, detects status transitions, and emits a portable replay
 * room. This gives owners and builders a new verb: replay what changed before
 * trusting a service handoff or release.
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
const DEFAULT_OUT = path.join(DATA, 'service-lifecycle-replays');
const MAX_TOKEN = 9999;
const STAGES = [
  ['discovery', ['service-playbooks', 'eval-packs', 'proof-packs']],
  ['consumer', ['service-receipt-studios', 'service-client-kits', 'service-testbenches', 'service-consumer-contracts']],
  ['safety', ['compliance-rooms', 'service-compliance-rooms', 'service-risk-registers', 'public-surface-reviews']],
  ['operations', ['service-observability-rooms', 'service-slo-boards', 'service-support-desks', 'service-incident-drills', 'service-recovery-rooms']],
  ['change', ['service-change-requests', 'service-change-impacts', 'service-release-rooms', 'service-release-candidates']],
  ['continuity', ['service-continuity-briefs', 'service-maintenance-calendars', 'service-renewal-rooms', 'service-retrospective-rooms']],
];
const STATUS_RANK = { BLOCK: 3, REVIEW: 2, READY: 1, PASS: 1, MISSING: 0, UNKNOWN: 0 };
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|buy now|sell now)/i;

const list = p => { try { return fs.readdirSync(p); } catch { return []; } };
const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const json = p => { try { return JSON.parse(read(p)); } catch { return null; } };
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const token = v => { if (!/^\d+$/.test(String(v)) || Number(v) > MAX_TOKEN) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); };
const positive = (v, flag, max = 3650) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; };

export function parseArgs(argv) {
  const opts = { token: null, sinceDays: 3650, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = token(value(argv, ++i, a));
    else if (a === '--since-days') opts.sinceDays = positive(value(argv, ++i, a), a);
    else if (a === '--out') opts.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!opts.help && opts.token === null) throw new Error('--token is required');
  return opts;
}

function statusFrom(body, packet) {
  const raw = String(packet?.status || packet?.decision || packet?.overallStatus || packet?.route || '').toUpperCase();
  if (/BLOCK|REFUSE|HOLD/.test(raw) || /\bBLOCK\b/i.test(body)) return 'BLOCK';
  if (/REVIEW|REPAIR|ESCALATE/.test(raw) || /\b(REVIEW|REPAIR|ESCALATE)\b/i.test(body)) return 'REVIEW';
  if (/READY|PASS|APPROVE|ACCEPT/.test(raw)) return raw === 'PASS' ? 'PASS' : 'READY';
  return 'UNKNOWN';
}
function tokenMatch(name, id) { return name.includes(`token-${id}`) || (name.includes('tokens-') && name.split(/[^0-9]+/).includes(id)) || name.includes('recent-'); }
function packetFile(dir) { const preferred = ['service-playbook.json', 'receipt-studio.json', 'client-kit.json', 'testbench.json', 'compliance-room.json', 'risk-register.json', 'release-room.json', 'continuity-brief.json']; for (const f of preferred) if (exists(path.join(dir, f))) return path.join(dir, f); const found = list(dir).filter(x => x.endsWith('.json')).sort(); return found.length ? path.join(dir, found.at(-1)) : null; }

export function collectTimeline({ tokenId, dataDir = DATA, sinceDays = 3650, now = new Date() }) {
  const cutoff = now.getTime() - sinceDays * 86400000;
  const stages = new Map(STAGES.flatMap(([stage, dirs]) => dirs.map(dir => [dir, stage])));
  const rows = [];
  for (const [dirName, stage] of stages) {
    const base = path.join(dataDir, dirName);
    for (const name of list(base)) {
      if (!tokenMatch(name, tokenId)) continue;
      const dir = path.join(base, name); const file = packetFile(dir); if (!file) continue;
      let stat; try { stat = fs.statSync(file); } catch { continue; }
      if (stat.mtimeMs < cutoff) continue;
      const body = read(file); const packet = json(file); const status = statusFrom(body, packet);
      rows.push({ stage, packetKind: dirName, source: rel(file), generatedAt: packet?.generatedAt || null, modifiedAt: stat.mtime.toISOString(), status, unsafe: UNSAFE.test(body), sha256: sha(body), bytes: stat.size, headline: String(packet?.headline || packet?.summary || packet?.title || dirName).slice(0, 180) });
    }
  }
  return rows.sort((a, b) => a.modifiedAt.localeCompare(b.modifiedAt) || a.source.localeCompare(b.source));
}

function transitions(events) {
  const out = []; let previous = null;
  for (const event of events) {
    if (previous && previous.status !== event.status) out.push({ from: previous.status, to: event.status, at: event.modifiedAt, source: event.source, stage: event.stage });
    previous = event;
  }
  return out;
}
function stageSummary(events) {
  return STAGES.map(([stage]) => {
    const rows = events.filter(e => e.stage === stage);
    return { stage, packets: rows.length, firstSeen: rows[0]?.modifiedAt || null, lastSeen: rows.at(-1)?.modifiedAt || null, statuses: Object.fromEntries(['BLOCK','REVIEW','READY','PASS','UNKNOWN'].map(s => [s, rows.filter(r => r.status === s).length])), unsafe: rows.filter(r => r.unsafe).length };
  }).filter(s => s.packets);
}

export function buildReplay({ tokenId, events, now = new Date() }) {
  const unsafe = events.filter(e => e.unsafe); const blocks = events.filter(e => e.status === 'BLOCK');
  const transitionsFound = transitions(events);
  const status = unsafe.length || blocks.length ? 'REVIEW' : events.length ? 'REPLAYED' : 'MISSING';
  const packet = { schema: 'normies.serviceLifecycleReplay.v1', generatedAt: now.toISOString(), tokenId: String(tokenId), status, summary: { packets: events.length, stages: stageSummary(events).length, blockedPackets: blocks.length, unsafePackets: unsafe.length, transitions: transitionsFound.length }, stages: stageSummary(events), transitions: transitionsFound, events, nextVerbs: [
    `node src/agent-tools/service-lifecycle-replay.mjs --token ${tokenId}`,
    ...(blocks.length ? [`node src/agent-tools/service-compliance-room.mjs --token ${tokenId}`, `node src/agent-tools/service-audit-trail.mjs --token ${tokenId} --since-days 365`] : []),
  ], boundary: 'Offline local lifecycle replay only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.' };
  const errors = validateReplay(packet); if (errors.length) throw new Error(errors.join('; '));
  return packet;
}
export function validateReplay(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceLifecycleReplay.v1') errors.push('schema mismatch');
  if (!['REPLAYED','REVIEW','MISSING'].includes(packet?.status)) errors.push('bad status');
  if (!Array.isArray(packet?.events)) errors.push('events required');
  for (const e of packet?.events || []) { if (!e.source || !/^[A-Za-z0-9_./-]+$/.test(e.source)) errors.push(`bad source ${e.source}`); if (!/^[a-f0-9]{64}$/.test(e.sha256)) errors.push(`bad hash ${e.source}`); if (typeof e.unsafe !== 'boolean') errors.push(`bad unsafe flag ${e.source}`); }
  for (const v of packet?.nextVerbs || []) if (UNSAFE.test(v)) errors.push(`unsafe next verb ${v}`);
  return errors;
}

function markdown(p) { return ['# Normies service lifecycle replay', '', `Token: **#${p.tokenId}**`, `Generated: ${p.generatedAt}`, `Status: **${p.status}**`, '', p.boundary, '', `Packets: ${p.summary.packets} | Stages: ${p.summary.stages} | Blocks: ${p.summary.blockedPackets} | Transitions: ${p.summary.transitions}`, '', '## Stage summary', '', '| Stage | Packets | First seen | Last seen | Unsafe |', '|---|---:|---|---|---:|', ...p.stages.map(s => `| ${s.stage} | ${s.packets} | ${s.firstSeen || 'none'} | ${s.lastSeen || 'none'} | ${s.unsafe} |`), '', '## Timeline', '', '| Time | Stage | Packet | Status | Source |', '|---|---|---|---|---|', ...p.events.map(e => `| ${e.modifiedAt} | ${e.stage} | ${e.packetKind} | ${e.status} | ${e.source} |`), '', '## Safe next verbs', '', ...p.nextVerbs.map(v => '- `' + v + '`'), ''].join('\n'); }
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service lifecycle replay</title><style>body{font:15px system-ui;max-width:1300px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY,.PASS{color:#8f8}.UNKNOWN{color:#aaa}code{color:#9cf}</style><h1>Normies service lifecycle replay</h1><p>Normie #${esc(p.tokenId)} | Status: <b>${esc(p.status)}</b> | Packets: ${p.summary.packets} | Transitions: ${p.summary.transitions}</p><p>${esc(p.boundary)}</p><table><tr><th>Time</th><th>Stage</th><th>Packet</th><th>Status</th><th>Source</th></tr>${p.events.map(e => `<tr><td>${esc(e.modifiedAt)}</td><td>${esc(e.stage)}</td><td>${esc(e.packetKind)}</td><td class="${esc(e.status)}">${esc(e.status)}</td><td>${esc(e.source)}</td></tr>`).join('')}</table>`; }
function csvText(p) { const rows = [['modifiedAt','stage','packetKind','status','unsafe','source','sha256','bytes','headline'], ...p.events.map(e => [e.modifiedAt,e.stage,e.packetKind,e.status,e.unsafe,e.source,e.sha256,e.bytes,e.headline])]; return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }
function writeReplay(p, out) { const dir = path.join(out, `token-${p.tokenId}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'lifecycle-replay.json'), JSON.stringify(p, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'lifecycle-replay.md'), markdown(p)); fs.writeFileSync(path.join(dir, 'lifecycle-replay.csv'), csvText(p)); fs.writeFileSync(path.join(dir, 'index.html'), html(p)); fs.writeFileSync(path.join(dir, 'verify-lifecycle-replay.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("lifecycle-replay.json","utf8")); if(p.schema!=="normies.serviceLifecycleReplay.v1"||!Array.isArray(p.events)||p.events.some(e=>!/^[a-f0-9]{64}$/.test(e.sha256))) process.exit(1); console.log("PASS lifecycle replay",p.tokenId,p.summary.packets,"packets",p.summary.transitions,"transitions");\'\n', { mode: 0o755 }); fs.writeFileSync(path.join(dir, 'README.md'), '# Lifecycle replay\n\nRun `./verify-lifecycle-replay.sh` to validate this local evidence timeline.\n'); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-lifecycle-replay.mjs --token <id> [--since-days N] [--out DIR] [--json]'); }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const events = collectTimeline({ tokenId: opts.token, sinceDays: opts.sinceDays }); const packet = buildReplay({ tokenId: opts.token, events }); if (!events.length) throw new Error(`No local service packets found for token ${opts.token}`); packet.outputDir = rel(writeReplay(packet, opts.out)); console.log(opts.json ? JSON.stringify(packet, null, 2) : `LIFECYCLE_REPLAY ${packet.status} token=${packet.tokenId} packets=${packet.summary.packets} transitions=${packet.summary.transitions} output=${packet.outputDir}`); } } catch (e) { console.error(`ERROR: ${e.message}`); process.exit(1); } }
