import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs, buildSloLane, buildSloBoard, validateSloBoard } from './src/agent-tools/service-slo-board.mjs';

test('parseArgs requires one selector and validates options', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one selector/);
  assert.deepEqual(parseArgs(['--token', '7593', '--window', '7d', '--tier', 'production', '--goal', 'recovery']).token, '7593');
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--tier', 'moon']), /--tier/);
});

test('buildSloLane creates measurable objectives and fail-closed status', () => {
  const now = new Date('2026-10-06T00:00:00Z');
  const agent = { tokenId: '7593', name: 'Normie #7593', type: 'Human', operator: '0xoperator' };
  const lane = buildSloLane({
    agent,
    evidence: { dirs: {}, data: {}, serviceId: 'normie-7593-service' },
    window: '30d',
    tier: 'beta',
    goal: 'service',
    now,
  });
  assert.equal(lane.status, 'BLOCK');
  assert.equal(lane.objectives.length, 4);
  assert.equal(lane.alertRoutes.length, 3);
  assert.match(lane.errorBudget.freezeRule, /posting, deployment, funding, signing/);
});

test('buildSloBoard writes packet files and manifest', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-slo-board-'));
  const dataDir = path.join(tmp, 'data');
  const studioDir = path.join(dataDir, 'service-receipt-studios', '2026-10-06-token-7593');
  const benchDir = path.join(dataDir, 'service-testbenches', '2026-10-06-token-7593');
  fs.mkdirSync(studioDir, { recursive: true });
  fs.mkdirSync(benchDir, { recursive: true });
  fs.writeFileSync(path.join(studioDir, 'receipt-schema.json'), JSON.stringify({ required: ['status', 'receipt'] }));
  fs.writeFileSync(path.join(benchDir, 'testbench.json'), JSON.stringify({ scenarios: ['READY', 'REVIEW', 'BLOCK'] }));
  const packet = buildSloBoard({
    agents: [{ tokenId: '7593', name: 'Normie #7593', type: 'Human', registeredBy: '0xoperator' }],
    selector: 'token-7593',
    window: '30d',
    tier: 'beta',
    goal: 'service',
    dataDir,
    outDir: path.join(tmp, 'out'),
    now: new Date('2026-10-06T00:00:00Z'),
  });
  assert.equal(packet.board.summary.tokens, 1);
  assert.equal(packet.board.summary.objectives, 4);
  assert.ok(fs.existsSync(path.join(packet.dir, 'README.md')));
  assert.ok(fs.existsSync(path.join(packet.dir, 'slo-board.json')));
  assert.ok(fs.existsSync(path.join(packet.dir, 'verify-slo-board.sh')));
  assert.equal(validateSloBoard(packet.board).ok, true);
});
