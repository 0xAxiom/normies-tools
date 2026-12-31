#!/usr/bin/env node
/**
 * Offline portfolio coverage map for saved Normies service reviews.
 *
 * Turns the newest portfolio review into a stage matrix, shared-source map,
 * gap queue, and self-verifying packet. No RPC, API calls, signing, payments,
 * transfers, deployment, posting, or broadcast authority.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-portfolio-reviews');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-coverage-maps');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const entries = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const argValue = (argv, index, flag) => { const value = argv[index]; if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`); return value; };

function newestReview(root) {
  if (!fs.existsSync(root)) throw new Error(`review root not found: ${root}`);
  const files = [];
  const walk = dir => { for (const entry of entries(dir)) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else if (entry.isFile() && entry.name === 'portfolio-review.json') files.push(file); } };
  walk(root);
  const candidates = files.map(file => {
    const raw = fs.readFileSync(file, 'utf8');
    let packet;
    try { packet = JSON.parse(raw); } catch (error) { throw new Error(`invalid JSON ${file}: ${error.message}`); }
    if (packet?.schema !== 'normies.servicePortfolioReview.v1' || !Array.isArray(packet.lanes) || !packet.generatedAt) return null;
    return { file, raw, packet, time: Date.parse(packet.generatedAt) };
  }).filter(item => item && Number.isFinite(item.time)).sort((a, b) => b.time - a.time || b.file.localeCompare(a.file));
  if (!candidates.length) throw new Error('no valid portfolio-review.json packets found');
  return candidates[0];
}

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, token: '', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--token') { opts.token = argValue(argv, ++i, arg); if (!/^\d+$/.test(opts.token)) throw new Error('--token must be numeric'); }
    else if (arg === '--out') opts.out = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function sourceRows(lanes) {
  const rows = [];
  const seen = new Set();
  for (const lane of lanes) {
    for (const source of Array.isArray(lane.sources) ? lane.sources : []) {
      const key = source.source || `${lane.tokenId}:${source.kind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({ tokenId: String(lane.tokenId), kind: source.kind || 'unknown', stage: source.stage || 'unknown', status: String(source.status || 'UNKNOWN').toUpperCase(), stale: Boolean(source.staleSource), source: source.source || '', sha256: source.sha256 || '', bytes: Number(source.bytes || 0) });
    }
  }
  return rows;
}

export function buildCoverageMap({ root = DEFAULT_ROOT, token = '', now = new Date() } = {}) {
  const review = newestReview(root);
  const lanes = review.packet.lanes.filter(lane => !token || String(lane.tokenId) === token);
  if (!lanes.length) throw new Error(token ? `no portfolio lane found for token ${token}` : 'portfolio review contains no lanes');
  if (lanes.some(lane => UNSAFE.test(JSON.stringify(lane)))) throw new Error('unsafe content in portfolio review');
  const sources = sourceRows(lanes);
  const stages = [...new Set(sources.map(source => source.stage))].sort();
  const stageRows = lanes.map(lane => {
    const laneSources = sources.filter(source => source.tokenId === String(lane.tokenId));
    const covered = stages.filter(stage => laneSources.some(source => source.stage === stage));
    const blocked = laneSources.filter(source => source.status === 'BLOCK').length;
    const stale = laneSources.filter(source => source.stale).length;
    return { tokenId: String(lane.tokenId), status: String(lane.status || 'UNKNOWN').toUpperCase(), priority: lane.priority || 'UNCLASSIFIED', coveredStages: covered, missingStages: stages.filter(stage => !covered.includes(stage)), blockedSources: blocked, staleSources: stale, coveragePercent: stages.length ? Math.round((covered.length / stages.length) * 100) : 0 };
  });
  const shared = [...new Map(sources.map(source => [source.kind, source])).values()].map(source => ({ kind: source.kind, stage: source.stage, laneCount: new Set(sources.filter(row => row.kind === source.kind).map(row => row.tokenId)).size, sourceCount: sources.filter(row => row.kind === source.kind).length }));
  const gaps = stageRows.flatMap(row => row.missingStages.map(stage => ({ tokenId: row.tokenId, stage, nextVerb: `collect ${stage} evidence for token ${row.tokenId}` }))).concat(stageRows.filter(row => row.blockedSources > 0).map(row => ({ tokenId: row.tokenId, stage: 'blocked', nextVerb: `review blocked evidence for token ${row.tokenId}` })));
  const packet = {
    schema: 'normies.servicePortfolioCoverageMap.v1', generatedAt: now.toISOString(), sourceReview: { path: rel(review.file), generatedAt: review.packet.generatedAt, sha256: sha256(review.raw) },
    filters: { token }, summary: { lanes: stageRows.length, stages: stages.length, sources: sources.length, averageCoveragePercent: stageRows.length ? Math.round(stageRows.reduce((sum, row) => sum + row.coveragePercent, 0) / stageRows.length) : 0, gaps: gaps.length, blockedLanes: stageRows.filter(row => row.status === 'BLOCK').length, staleSources: sources.filter(source => source.stale).length },
    stages, lanes: stageRows, sharedSources: shared, sources, gaps,
    newVerb: 'Owners can map portfolio evidence coverage and shared source dependencies before choosing the next service review.',
    boundary: 'Offline portfolio coverage map only. This packet does not authorize wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.', localOnly: true,
  };
  const errors = validateCoverageMap(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateCoverageMap(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioCoverageMap.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true || !/does not authorize .*authority/i.test(packet?.boundary || '')) errors.push('local-only boundary required');
  if (!Array.isArray(packet?.stages) || !Array.isArray(packet?.lanes) || !Array.isArray(packet?.sources) || !Array.isArray(packet?.gaps)) errors.push('arrays required');
  if (packet?.summary?.lanes !== packet?.lanes?.length || packet?.summary?.sources !== packet?.sources?.length) errors.push('summary count mismatch');
  for (const lane of packet?.lanes || []) { if (!/^\d+$/.test(lane.tokenId)) errors.push(`invalid token ${lane.tokenId}`); if (lane.coveragePercent < 0 || lane.coveragePercent > 100) errors.push(`invalid coverage ${lane.tokenId}`); }
  for (const source of packet?.sources || []) if (UNSAFE.test(JSON.stringify(source))) errors.push(`unsafe source ${source.source}`);
  for (const gap of packet?.gaps || []) if (UNSAFE.test(JSON.stringify(gap))) errors.push(`unsafe gap ${gap.tokenId}`);
  return errors;
}

function markdown(packet) {
  return ['# Normies service portfolio coverage map', '', `Generated: ${packet.generatedAt}`, packet.boundary, '', `**New verb:** ${packet.newVerb}`, '', `Lanes: ${packet.summary.lanes} | Stages: ${packet.summary.stages} | Sources: ${packet.summary.sources} | Average coverage: ${packet.summary.averageCoveragePercent}% | Gaps: ${packet.summary.gaps}`, '', '## Lane coverage', '', '| Token | Status | Covered | Missing | Coverage | Blocked | Stale |', '|---:|---|---|---|---:|---:|---:|', ...packet.lanes.map(row => `| #${row.tokenId} | ${row.status} | ${row.coveredStages.join(', ') || 'none'} | ${row.missingStages.join(', ') || 'none'} | ${row.coveragePercent}% | ${row.blockedSources} | ${row.staleSources} |`), '', '## Shared source kinds', '', '| Kind | Stage | Lanes | Sources |', '|---|---|---:|---:|', ...packet.sharedSources.map(row => `| ${row.kind} | ${row.stage} | ${row.laneCount} | ${row.sourceCount} |`), '', '## Safe gap queue', ...packet.gaps.map(gap => `- #${gap.tokenId}: ${gap.nextVerb}`), '', 'Run `./verify-coverage-map.sh` before trusting this packet.', ''].join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies portfolio coverage map</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}code{color:#9cf}</style><h1>Normies service portfolio coverage map</h1><p>${esc(packet.newVerb)}</p><p>${esc(packet.boundary)}</p><p>Lanes ${packet.summary.lanes} | Stages ${packet.summary.stages} | Sources ${packet.summary.sources} | Average coverage ${packet.summary.averageCoveragePercent}% | Gaps ${packet.summary.gaps}</p><table><tr><th>Token</th><th>Status</th><th>Covered</th><th>Missing</th><th>Coverage</th><th>Blocked</th><th>Stale</th></tr>${packet.lanes.map(row => `<tr><td>#${esc(row.tokenId)}</td><td class="${esc(row.status)}">${esc(row.status)}</td><td>${esc(row.coveredStages.join(', ') || 'none')}</td><td>${esc(row.missingStages.join(', ') || 'none')}</td><td>${row.coveragePercent}%</td><td>${row.blockedSources}</td><td>${row.staleSources}</td></tr>`).join('')}</table><h2>Safe gap queue</h2><ul>${packet.gaps.map(gap => `<li>#${esc(gap.tokenId)}: <code>${esc(gap.nextVerb)}</code></li>`).join('')}</ul>`; }
function csvText(packet) { return [['tokenId','status','coveredStages','missingStages','coveragePercent','blockedSources','staleSources'], ...packet.lanes.map(row => [row.tokenId,row.status,row.coveredStages.join('|'),row.missingStages.join('|'),row.coveragePercent,row.blockedSources,row.staleSources])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("coverage-map.json","utf8")); if(p.schema!=="normies.servicePortfolioCoverageMap.v1"||p.localOnly!==true||p.summary.lanes!==p.lanes.length||p.summary.sources!==p.sources.length||p.lanes.some(l=>!/^[0-9]+$/.test(l.tokenId)||l.coveragePercent<0||l.coveragePercent>100)||p.sources.some(s=>/(PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--(live|send|broadcast)|submit\\s+bankr|transfer\\s+funds)/i.test(JSON.stringify(s)))) process.exit(1); console.log("PASS coverage map",p.summary.lanes,"lanes",p.summary.gaps,"gaps");\'\n'; }

export function writeCoverageMap(packet, out = DEFAULT_OUT) { const dir = path.join(out, `map-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'coverage-map.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'coverage-map.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'coverage-map.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-coverage-map.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-coverage-map.mjs [--root DIR] [--token ID] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildCoverageMap(opts); const dir = writeCoverageMap(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_COVERAGE_MAP lanes=${packet.summary.lanes} stages=${packet.summary.stages} gaps=${packet.summary.gaps} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }
