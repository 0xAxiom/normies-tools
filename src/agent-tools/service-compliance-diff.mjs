#!/usr/bin/env node
/**
 * service-compliance-diff.mjs
 *
 * Compare two offline service-compliance-room packets and route control changes
 * into a regression, improvement, or unchanged queue. This gives owners and
 * builders a new verb: compare compliance cycles before trusting a service
 * handoff or release.
 *
 * Local only. No RPC, API calls, signing, payments, transfers, deployment,
 * posting, or broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-compliance-diff.mjs --current path/to/current.json --previous path/to/previous.json
 *   node src/agent-tools/service-compliance-diff.mjs --token 7593
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-compliance-diffs');
const STATUS_RANK = { PASS: 0, REVIEW: 1, BLOCK: 2, MISSING: 3 };
const STATUSES = new Set(Object.keys(STATUS_RANK));
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|--broadcast|--send\b|--live\b|cast\s+send|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;

const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const write = (p, body, mode) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body, mode ? { mode } : undefined); };
const json = p => { try { return JSON.parse(read(p)); } catch { return null; } };
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const positive = (v, flag, max = 9999) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; };
const token = v => { if (!/^\d+$/.test(String(v)) || Number(v) > 9999) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); };

export function parseArgs(argv) {
  const opts = { current: null, previous: null, token: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--current') opts.current = path.resolve(value(argv, ++i, a));
    else if (a === '--previous') opts.previous = path.resolve(value(argv, ++i, a));
    else if (a === '--token') opts.token = token(value(argv, ++i, a));
    else if (a === '--out') opts.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!opts.help && ((opts.current !== null) !== (opts.previous !== null))) throw new Error('--current and --previous must be supplied together');
  if (!opts.help && opts.current === null && opts.token === null) throw new Error('Choose --token or the --current and --previous packet paths');
  if (!opts.help && opts.current !== null && opts.token !== null) throw new Error('Choose either --token or packet paths, not both');
  return opts;
}

function latestCompliance(tokenId) {
  const root = path.join(DATA, 'service-compliance-rooms');
  const dirs = fs.existsSync(root) ? fs.readdirSync(root).filter(x => x.includes(`token-${tokenId}`)).sort() : [];
  const files = dirs.map(d => path.join(root, d, 'compliance-room.json')).filter(exists);
  if (files.length < 2) throw new Error(`Need at least two compliance-room.json packets for token ${tokenId}; found ${files.length}`);
  return { current: files.at(-1), previous: files.at(-2) };
}

function loadPacket(file, label) {
  if (!exists(file)) throw new Error(`${label} packet not found: ${file}`);
  const packet = json(file);
  if (!packet || packet.schema !== 'normies.serviceComplianceRoom.v1' || !Array.isArray(packet.lanes)) throw new Error(`${label} is not a valid service compliance packet`);
  if (packet.lanes.some(l => !Array.isArray(l.controls))) throw new Error(`${label} contains a lane without controls`);
  return packet;
}

function laneMap(packet) { return new Map(packet.lanes.map(l => [String(l.tokenId), l])); }
function controlMap(lane) { return new Map((lane?.controls || []).map(c => [String(c.id), c])); }
function classify(from, to) {
  if (!from) return 'ADDED';
  if (!to) return 'REMOVED';
  if (from.status === to.status) return 'UNCHANGED';
  return STATUS_RANK[to.status] > STATUS_RANK[from.status] ? 'REGRESSION' : 'IMPROVEMENT';
}

export function comparePackets(current, previous, now = new Date()) {
  const before = laneMap(previous); const after = laneMap(current); const tokenIds = [...new Set([...before.keys(), ...after.keys()])].sort((a, b) => Number(a) - Number(b));
  const lanes = tokenIds.map(tokenId => {
    const oldLane = before.get(tokenId); const newLane = after.get(tokenId); const controls = [...new Set([...(oldLane?.controls || []).map(c => c.id), ...(newLane?.controls || []).map(c => c.id)])].sort();
    const changes = controls.map(id => {
      const from = controlMap(oldLane).get(id) || null; const to = controlMap(newLane).get(id) || null;
      return { id, label: to?.label || from?.label || id, classification: classify(from, to), from: from?.status || null, to: to?.status || null, beforeEvidence: from?.evidence || [], afterEvidence: to?.evidence || [], reason: to?.reason || from?.reason || 'No control explanation provided' };
    });
    const regressions = changes.filter(c => ['REGRESSION', 'REMOVED'].includes(c.classification));
    const improvements = changes.filter(c => ['IMPROVEMENT', 'ADDED'].includes(c.classification));
    const status = regressions.length ? 'REVIEW' : (newLane?.status || 'MISSING');
    return { tokenId, normieName: newLane?.normieName || oldLane?.normieName || `Normie #${tokenId}`, oldStatus: oldLane?.status || 'MISSING', newStatus: newLane?.status || 'MISSING', status, regressions, improvements, unchanged: changes.filter(c => c.classification === 'UNCHANGED'), changes, safeCommands: [
      `node src/agent-tools/service-compliance-diff.mjs --token ${tokenId}`,
      ...(regressions.length ? [`node src/agent-tools/service-compliance-room.mjs --token ${tokenId}`, `node src/agent-tools/service-audit-trail.mjs --token ${tokenId} --since-days 180`] : []),
    ].filter(c => !UNSAFE.test(c)), newVerb: `owners and builders can compare ${newLane?.normieName || oldLane?.normieName || `Normie #${tokenId}`} compliance cycles and route regressions before trusting a service handoff`,
    };
  });
  const regressionCount = lanes.reduce((n, l) => n + l.regressions.length, 0);
  const improvementCount = lanes.reduce((n, l) => n + l.improvements.length, 0);
  return { schema: 'normies.serviceComplianceDiff.v1', generatedAt: now.toISOString(), currentGeneratedAt: current.generatedAt || null, previousGeneratedAt: previous.generatedAt || null, status: regressionCount ? 'REVIEW' : 'PASS', summary: { lanes: lanes.length, regressionCount, improvementCount, unchangedCount: lanes.reduce((n, l) => n + l.unchanged.length, 0) }, lanes, localOnly: true };
}

export function validateDiff(packet) {
  const problems = [];
  if (packet?.schema !== 'normies.serviceComplianceDiff.v1') problems.push('bad schema');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) problems.push('no lanes');
  for (const lane of packet.lanes || []) {
    for (const c of lane.changes || []) {
      if (!['ADDED','REMOVED','UNCHANGED','REGRESSION','IMPROVEMENT'].includes(c.classification)) problems.push(`bad classification ${lane.tokenId}/${c.id}`);
      for (const status of [c.from, c.to].filter(Boolean)) if (!STATUSES.has(status)) problems.push(`bad status ${lane.tokenId}/${c.id}`);
    }
    for (const command of lane.safeCommands || []) if (UNSAFE.test(command)) problems.push(`unsafe command ${lane.tokenId}`);
  }
  return problems;
}

function markdown(packet) {
  const lines = ['# Normies service compliance diff', '', `Generated: ${packet.generatedAt}`, `Status: **${packet.status}**`, `Lanes: ${packet.summary.lanes}`, `Regressions: ${packet.summary.regressionCount}`, `Improvements: ${packet.summary.improvementCount}`, ''];
  for (const lane of packet.lanes) {
    lines.push(`## ${lane.normieName} (#${lane.tokenId})`, '', `Cycle: ${lane.oldStatus} -> ${lane.newStatus}`, '', `**New verb:** ${lane.newVerb}`, '', '| Control | Change | Before | After |', '|---|---|---|---|');
    for (const c of lane.changes) lines.push(`| ${c.label} | ${c.classification} | ${c.from || 'none'} | ${c.to || 'none'} |`);
    lines.push('', '### Safe next commands', ...lane.safeCommands.map(c => '- `' + c + '`'), '');
  }
  lines.push('Local only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.', '');
  return lines.join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies compliance diff</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.REGRESSION,.REMOVED{color:#f88}.IMPROVEMENT,.ADDED{color:#8f8}.UNCHANGED{color:#aaa}.REVIEW{color:#fc6}.PASS{color:#8f8}</style><h1>Normies service compliance diff</h1><p>Status: <b class="${packet.status}">${packet.status}</b> | Regressions: ${packet.summary.regressionCount} | Improvements: ${packet.summary.improvementCount}</p>${packet.lanes.map(l => `<h2>${esc(l.normieName)} (#${esc(l.tokenId)})</h2><p>${esc(l.newVerb)}</p><table><tr><th>Control</th><th>Change</th><th>Before</th><th>After</th></tr>${l.changes.map(c => `<tr><td>${esc(c.label)}</td><td class="${c.classification}">${c.classification}</td><td>${esc(c.from || 'none')}</td><td>${esc(c.to || 'none')}</td></tr>`).join('')}</table>`).join('')}<p>Local only. No signing, payments, transfers, deployment, posting, or broadcasts.</p>`; }
function csvText(packet) { const rows = [['tokenId','name','classification','control','before','after','reason']]; for (const l of packet.lanes) for (const c of l.changes) rows.push([l.tokenId,l.normieName,c.classification,c.id,c.from,c.to,c.reason]); return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }
function writeRoom(packet, outRoot, selector) { const dir = path.join(outRoot, selector); fs.mkdirSync(dir, { recursive: true }); write(path.join(dir, 'compliance-diff.json'), JSON.stringify(packet, null, 2) + '\n'); write(path.join(dir, 'compliance-diff.md'), markdown(packet)); write(path.join(dir, 'compliance-diff.csv'), csvText(packet)); write(path.join(dir, 'index.html'), html(packet)); write(path.join(dir, 'safe-diff-commands.sh'), `#!/bin/sh\nset -eu\n# Local-only commands. Review before running.\n${[...new Set(packet.lanes.flatMap(l => l.safeCommands))].join('\n')}\n`, 0o755); write(path.join(dir, 'verify-compliance-diff.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("compliance-diff.json","utf8")); if(p.schema!=="normies.serviceComplianceDiff.v1" || !Array.isArray(p.lanes) || !p.lanes.length) process.exit(1); for(const l of p.lanes) for(const c of l.changes) if(!["ADDED","REMOVED","UNCHANGED","REGRESSION","IMPROVEMENT"].includes(c.classification)) process.exit(1); console.log("PASS", p.status, p.summary.regressionCount, "regressions", p.summary.improvementCount, "improvements");\'\n', 0o755); write(path.join(dir, 'README.md'), '# Compliance diff\n\nCompare two local service compliance cycles. Run `./verify-compliance-diff.sh` to validate the packet.\n'); return dir; }

export function buildDiff(opts, now = new Date()) {
  const paths = opts.current ? { current: opts.current, previous: opts.previous } : latestCompliance(opts.token);
  const packet = comparePackets(loadPacket(paths.current, 'current'), loadPacket(paths.previous, 'previous'), now);
  const selector = opts.token ? `token-${opts.token}` : `files-${sha(paths.current + paths.previous).slice(0, 12)}`;
  packet.input = { current: rel(paths.current), previous: rel(paths.previous), currentSha256: sha(read(paths.current)), previousSha256: sha(read(paths.previous)) };
  packet.outputDir = rel(writeRoom(packet, opts.out, selector));
  return packet;
}

function usage() { console.log('Usage: node src/agent-tools/service-compliance-diff.mjs --token <id> [--out DIR] [--json]\n   or: node src/agent-tools/service-compliance-diff.mjs --current <current.json> --previous <previous.json> [--out DIR] [--json]'); }
async function main() { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) return usage(); const packet = buildDiff(opts); const problems = validateDiff(packet); if (problems.length) throw new Error(`Validation failed: ${problems.join('; ')}`); console.log(opts.json ? JSON.stringify(packet, null, 2) : `COMPLIANCE_DIFF ${packet.status} lanes=${packet.summary.lanes} regressions=${packet.summary.regressionCount} improvements=${packet.summary.improvementCount} output=${packet.outputDir}`); } catch (e) { console.error(`ERROR: ${e.message}`); process.exitCode = 1; } }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();
