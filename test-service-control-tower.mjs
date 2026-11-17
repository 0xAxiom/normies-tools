import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs, collectTowerEvidence, buildControlTower, validateControlTower } from './src/agent-tools/service-control-tower.mjs';

test('parseArgs selects one lane and validates selectors', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.equal(parseArgs(['--token', '7593', '--since-days', '30']).token, '7593');
  assert.deepEqual(parseArgs(['--tokens', '1,2']).tokens, ['1', '2']);
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
});

test('collectTowerEvidence hashes packets and reports missing sources', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-control-tower-'));
  const dir = path.join(tmp, 'service-release-rooms', '2026-token-7593-service');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'release-room.json'), JSON.stringify({ status: 'READY' }));
  const rows = collectTowerEvidence('7593', tmp, 3650, Date.now());
  assert.equal(rows.find(x => x.kind === 'release').status, 'READY');
  assert.match(rows.find(x => x.kind === 'release').sha256, /^[a-f0-9]{64}$/);
  assert.equal(rows.find(x => x.kind === 'compliance').status, 'MISSING');
});

test('buildControlTower creates ranked multi-format packet and verifier', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-control-tower-out-'));
  const packet = buildControlTower({ ids: ['7593', '294'], out, sinceDays: 3650, now: new Date('2026-11-17T16:00:00Z') });
  assert.equal(packet.schema, 'normies.serviceControlTower.v1');
  assert.equal(packet.lanes.length, 2);
  assert.deepEqual(validateControlTower(packet), []);
  const dir = path.join(out, 'tokens-7593-294');
  for (const file of ['control-tower.json', 'control-tower.md', 'control-tower.csv', 'index.html', 'verify-control-tower.sh', 'README.md']) assert.ok(fs.existsSync(path.join(dir, file)), file);
  const run = spawnSync('sh', ['verify-control-tower.sh'], { cwd: dir, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

test('validator rejects unsafe commands and malformed evidence', () => {
  const bad = { schema: 'normies.serviceControlTower.v1', lanes: [{ tokenId: '1', status: 'READY', priority: 1, evidence: [{ source: 'x', sha256: 'bad', bytes: 1 }], safeCommands: ['node --live'] }] };
  assert.ok(validateControlTower(bad).some(x => /bad evidence hash|unsafe command/.test(x)));
});
