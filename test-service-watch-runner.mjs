import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { discoverTowers, buildWatchRun, parseArgs, validateWatchRun } from './src/agent-tools/service-watch-runner.mjs';

const tower = (selector, generatedAt, status = 'READY') => ({
  schema: 'normies.serviceControlTower.v1',
  selector,
  generatedAt,
  status,
  summary: { lanes: 1 },
  lanes: [{ tokenId: '7593', name: 'Normie #7593', status, priority: status === 'BLOCK' ? 120 : 10, evidence: [] }],
});

function save(root, name, packet) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'control-tower.json'), JSON.stringify(packet));
  return dir;
}

test('parseArgs requires a root and accepts selector and limit', () => {
  assert.throws(() => parseArgs([]), /--root/);
  const opts = parseArgs(['--root', 'snapshots', '--selector', 'token-7593', '--limit', '2', '--json']);
  assert.equal(opts.selector, 'token-7593');
  assert.equal(opts.limit, 2);
  assert.equal(opts.json, true);
});

test('discoverTowers finds valid packets and ignores unrelated JSON', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-watch-runner-'));
  save(root, 'old', tower('token-7593', '2026-11-16T00:00:00Z'));
  save(root, 'new', tower('token-7593', '2026-11-17T00:00:00Z'));
  fs.writeFileSync(path.join(root, 'notes.json'), '{}');
  const found = discoverTowers(root, 'token-7593');
  assert.equal(found.length, 2);
  assert.equal(found[0].generatedAt, '2026-11-17T00:00:00Z');
});

test('buildWatchRun compares latest snapshots and records provenance', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-watch-runner-'));
  save(root, 'old', tower('token-7593', '2026-11-16T00:00:00Z', 'READY'));
  save(root, 'new', tower('token-7593', '2026-11-17T00:00:00Z', 'BLOCK'));
  const run = buildWatchRun({ root, selector: 'token-7593', now: new Date('2026-11-18T00:00:00Z') });
  assert.equal(run.schema, 'normies.serviceWatchRun.v1');
  assert.equal(run.watch.decision, 'BLOCK');
  assert.equal(run.sources.before.generatedAt, '2026-11-16T00:00:00Z');
  assert.equal(run.sources.after.generatedAt, '2026-11-17T00:00:00Z');
  assert.deepEqual(validateWatchRun(run), []);
});

test('buildWatchRun fails closed with fewer than two snapshots', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-watch-runner-'));
  save(root, 'only', tower('token-7593', '2026-11-17T00:00:00Z'));
  assert.throws(() => buildWatchRun({ root, selector: 'token-7593' }), /at least two/);
});
