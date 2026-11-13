import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs, runScenario, buildLab, validateLab } from './src/agent-tools/service-resilience-lab.mjs';

const evidence = (kind, extra = {}) => ({ kind, present: true, status: 'READY', unsafe: false, path: `data/${kind}/token-7593/packet.json`, sha256: 'c'.repeat(64), ...extra });
const ready = ['consumer', 'dependency', 'incident', 'rollback', 'observability', 'continuity'].map(kind => evidence(kind));

test('parseArgs requires one selector and validates scenario', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.equal(parseArgs(['--token', '7593', '--scenario', 'dependency-drift']).scenario, 'dependency-drift');
  assert.deepEqual(parseArgs(['--tokens', '1,2']).tokens, ['1', '2']);
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--scenario', 'unknown']), /scenario/);
});

test('runScenario emits deterministic fail-closed decisions', () => {
  const agent = { tokenId: '7593', name: 'Normie #7593' };
  assert.equal(runScenario(agent, ready, 'consumer-missing').observedDecision, 'REVIEW');
  assert.equal(runScenario(agent, ready, 'receipt-stale').observedDecision, 'HOLD');
  assert.equal(runScenario(agent, ready, 'dependency-drift').observedDecision, 'REVIEW');
  assert.equal(runScenario(agent, ready, 'unsafe-action').observedDecision, 'BLOCK');
});

test('buildLab validates evidence hashes and writes a rerunnable packet', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-resilience-lab-'));
  const packet = buildLab({ agents: [{ tokenId: '1', name: 'Normie #1' }], selector: 'token-1', scenario: 'all', out, now: new Date('2026-11-13T16:00:00.000Z') });
  assert.equal(packet.decision, 'HOLD');
  assert.equal(packet.summary.cases, 4);
  assert.deepEqual(validateLab(packet), []);
  const dir = path.join(out, 'token-1');
  for (const file of ['resilience-lab.json', 'resilience-lab.md', 'resilience-lab.csv', 'index.html', 'verify-resilience-lab.sh', 'README.md']) assert.ok(fs.existsSync(path.join(dir, file)), file);
  const run = spawnSync('sh', ['verify-resilience-lab.sh'], { cwd: dir, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

test('validateLab rejects malformed evidence hashes', () => {
  const packet = buildLab({ agents: [{ tokenId: '1', name: 'Normie #1' }], selector: 'token-1', scenario: 'happy', out: null });
  packet.lanes[0].evidence.push({ kind: 'fixture', present: true, sha256: 'bad' });
  assert.match(validateLab(packet).join('; '), /bad evidence hash/);
});
