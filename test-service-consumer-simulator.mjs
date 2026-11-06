import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs, validateReceipt, simulateAgent, buildSimulation } from './src/agent-tools/service-consumer-simulator.mjs';

test('parseArgs requires one selector and validates scenario', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.equal(parseArgs(['--token', '7593', '--scenario', 'hard-stop']).scenario, 'hard-stop');
  assert.deepEqual(parseArgs(['--tokens', '1,2']).tokens, ['1', '2']);
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--scenario', 'unknown']), /scenario/);
});

test('validateReceipt identifies missing consumer fields', () => {
  const errors = validateReceipt({ decision: 'READY' });
  assert.match(errors.join('; '), /missing tokenId/);
  assert.match(errors.join('; '), /missing artifactHashes/);
});

test('simulateAgent proves happy, review, stale, and hard-stop paths', () => {
  const now = new Date('2026-11-06T17:00:00.000Z');
  const lane = simulateAgent({ agent: { tokenId: '7593', name: 'Normie #7593' }, now });
  assert.equal(lane.total, 4);
  assert.equal(lane.passed, 4);
  assert.deepEqual(lane.cases.map(c => c.observedDecision), ['READY', 'REVIEW', 'REVIEW', 'BLOCK']);
  assert.ok(lane.cases.every(c => c.pass));
});

test('buildSimulation writes a rerunnable consumer packet', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-consumer-simulation-'));
  const packet = buildSimulation({ agents: [{ tokenId: '1', name: 'Normie #1' }], selector: 'token-1', out, now: new Date('2026-11-06T17:00:00.000Z') });
  assert.equal(packet.status, 'PASS');
  const dir = path.join(out, 'token-1');
  for (const file of ['consumer-simulation.json', 'consumer-simulation.md', 'consumer-simulation.csv', 'index.html', 'safe-consumer-commands.sh', 'verify-consumer-simulation.sh', 'README.md']) assert.ok(fs.existsSync(path.join(dir, file)), file);
  const run = spawnSync('sh', ['verify-consumer-simulation.sh'], { cwd: dir, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});
