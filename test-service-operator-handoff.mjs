import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs, buildHandoffLane, buildOperatorHandoff, validateHandoff } from './src/agent-tools/service-operator-handoff.mjs';

test('parseArgs requires one selector and validates recipient/mode', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one selector/);
  assert.equal(parseArgs(['--token', '7593', '--recipient', 'builder', '--mode', 'cutover']).token, '7593');
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--mode', 'moon']), /--mode/);
});

test('buildHandoffLane creates gates, runbook, and fail-closed status', () => {
  const now = new Date('2026-10-06T00:00:00Z');
  const agent = { tokenId: '7593', name: 'Normie #7593', type: 'Human', operator: '0xoperator' };
  const lane = buildHandoffLane({
    agent,
    evidence: { dirs: {}, data: {}, serviceId: 'normie-7593-service' },
    recipient: 'operator',
    mode: 'cutover',
    now,
  });
  assert.equal(lane.status, 'BLOCK');
  assert.ok(lane.acceptanceGates.some(g => g.id === 'cutover-rehearsed'));
  assert.equal(lane.runbook.length, 4);
  assert.equal(lane.escalation.length, 3);
});

test('buildOperatorHandoff writes packet files and verifier', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-operator-handoff-'));
  const dataDir = path.join(tmp, 'data');
  const studioDir = path.join(dataDir, 'service-receipt-studios', '2026-10-06-token-7593');
  const benchDir = path.join(dataDir, 'service-testbenches', '2026-10-06-token-7593');
  const sloDir = path.join(dataDir, 'service-slo-boards', '2026-10-06-token-7593');
  fs.mkdirSync(studioDir, { recursive: true });
  fs.mkdirSync(benchDir, { recursive: true });
  fs.mkdirSync(sloDir, { recursive: true });
  fs.writeFileSync(path.join(studioDir, 'receipt-schema.json'), JSON.stringify({ required: ['status', 'receipt'] }));
  fs.writeFileSync(path.join(benchDir, 'testbench.json'), JSON.stringify({ scenarios: ['READY', 'REVIEW', 'BLOCK'] }));
  fs.writeFileSync(path.join(sloDir, 'slo-board.json'), JSON.stringify({ lanes: [{ tokenId: '7593', serviceId: 'normie-7593-service' }] }));
  const result = buildOperatorHandoff({
    agents: [{ tokenId: '7593', name: 'Normie #7593', type: 'Human', registeredBy: '0xoperator' }],
    selector: 'token-7593',
    recipient: 'builder',
    mode: 'handoff',
    dataDir,
    outDir: path.join(tmp, 'out'),
    now: new Date('2026-10-06T00:00:00Z'),
  });
  assert.equal(result.packet.summary.tokens, 1);
  assert.ok(result.packet.summary.evidenceFiles >= 3);
  assert.ok(fs.existsSync(path.join(result.dir, 'README.md')));
  assert.ok(fs.existsSync(path.join(result.dir, 'handoff.json')));
  assert.ok(fs.existsSync(path.join(result.dir, 'verify-handoff.sh')));
  assert.equal(validateHandoff(result.packet).ok, true);
});
