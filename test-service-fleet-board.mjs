import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs, collectFleetEvidence, buildFleetBoard, validateFleetBoard } from './src/agent-tools/service-fleet-board.mjs';

test('parseArgs requires one selector and validates bounds', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.equal(parseArgs(['--token', '7593', '--since-days', '30']).token, '7593');
  assert.deepEqual(parseArgs(['--tokens', '1,2']).tokens, ['1', '2']);
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
});

test('collectFleetEvidence hashes fresh local packets and marks missing sources', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-fleet-evidence-'));
  const dir = path.join(tmp, 'service-release-rooms', '2026-token-7593-service');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'release-room.json'), JSON.stringify({ status: 'READY' }));
  const rows = collectFleetEvidence('7593', tmp, 3650, Date.now());
  assert.equal(rows.find(x => x.kind === 'release').status, 'READY');
  assert.match(rows.find(x => x.kind === 'release').sha256, /^[a-f0-9]{64}$/);
  assert.equal(rows.find(x => x.kind === 'compliance').status, 'MISSING');
});

test('buildFleetBoard creates a ranked, verifiable packet', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-fleet-board-'));
  const packet = buildFleetBoard({ ids: ['7593'], out, sinceDays: 3650, now: new Date('2026-11-14T18:00:00Z') });
  assert.equal(packet.schema, 'normies.serviceFleetBoard.v1');
  assert.equal(packet.lanes.length, 1);
  assert.deepEqual(validateFleetBoard(packet), []);
  const dir = path.join(out, 'token-7593');
  for (const file of ['fleet-board.json', 'fleet-board.md', 'fleet-board.csv', 'index.html', 'verify-fleet-board.sh', 'README.md']) assert.ok(fs.existsSync(path.join(dir, file)), file);
  const run = spawnSync('sh', ['verify-fleet-board.sh'], { cwd: dir, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

test('validator rejects malformed evidence and unsafe command shapes', () => {
  const bad = { schema: 'normies.serviceFleetBoard.v1', lanes: [{ tokenId: '1', status: 'READY', evidence: [{ source: 'x', sha256: 'bad', bytes: 1 }], safeCommands: ['node --live'] }] };
  assert.ok(validateFleetBoard(bad).some(x => /bad evidence hash|unsafe command/.test(x)));
});
