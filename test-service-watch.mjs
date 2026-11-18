import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { compareTowers, parseArgs, validateWatch, writeWatch } from './src/agent-tools/service-watch.mjs';

const lane = (tokenId, status, priority, evidence = []) => ({ tokenId: String(tokenId), name: `Normie #${tokenId}`, status, priority, evidence });
const tower = (lanes, selector = 'token-7593') => ({ schema: 'normies.serviceControlTower.v1', selector, generatedAt: '2026-11-17T16:00:00Z', lanes });

test('parseArgs requires both snapshot paths', () => {
  assert.throws(() => parseArgs([]), /Both --before and --after/);
  const opts = parseArgs(['--before', 'a.json', '--after', 'b.json', '--json']);
  assert.equal(opts.json, true);
  assert.match(opts.before, /a\.json$/);
});

test('compareTowers detects regressions and evidence changes', () => {
  const before = tower([lane(7593, 'READY', 10, [{ kind: 'launch', status: 'READY', sha256: 'a'.repeat(64), stale: false, unsafe: false }])]);
  const after = tower([lane(7593, 'BLOCK', 120, [{ kind: 'launch', status: 'BLOCK', sha256: 'b'.repeat(64), stale: false, unsafe: true }])]);
  const report = compareTowers(before, after, new Date('2026-11-17T18:00:00Z'));
  assert.equal(report.decision, 'BLOCK');
  assert.equal(report.summary.regressed, 1);
  assert.equal(report.summary.unsafe, 1);
  assert.equal(report.lanes[0].evidenceChanges[0].change, 'CHANGED');
  assert.deepEqual(validateWatch(report), []);
});

test('compareTowers routes additions, removals, and improvements', () => {
  const before = tower([lane(1, 'REVIEW', 50), lane(2, 'READY', 10)]);
  const after = tower([lane(1, 'READY', 10), lane(3, 'READY', 10)]);
  const report = compareTowers(before, after);
  assert.equal(report.summary.improved, 1);
  assert.equal(report.summary.removed, 1);
  assert.equal(report.summary.added, 1);
  assert.equal(report.decision, 'REVIEW');
});

test('writeWatch creates portable formats and verifier', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-watch-'));
  const report = compareTowers(tower([lane(7593, 'READY', 10)]), tower([lane(7593, 'REVIEW', 50)]));
  const dir = writeWatch(report, out);
  for (const file of ['service-watch.json', 'service-watch.md', 'service-watch.csv', 'index.html', 'verify-service-watch.sh', 'README.md']) assert.ok(fs.existsSync(path.join(dir, file)), file);
  const run = spawnSync('sh', ['verify-service-watch.sh'], { cwd: dir, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

test('validator rejects unsafe actions', () => {
  const bad = { schema: 'normies.serviceWatch.v1', decision: 'READY', lanes: [{ tokenId: '1', change: 'UNCHANGED', action: 'cast send now' }] };
  assert.ok(validateWatch(bad).some(x => /unsafe action/.test(x)));
});
