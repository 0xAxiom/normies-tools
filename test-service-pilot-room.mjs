import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs, buildPilotLane, buildPilotRoom, validatePilotRoom } from './src/agent-tools/service-pilot-room.mjs';

test('parseArgs requires one selector and validates goal/audience', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one selector/);
  const opts = parseArgs(['--token', '7593', '--goal', 'handoff', '--audience', 'owners']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.goal, 'handoff');
  assert.equal(opts.audience, 'owners');
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--goal', 'moon']), /--goal/);
});

test('buildPilotLane creates service blocker without receipt evidence', () => {
  const lane = buildPilotLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', operator: '0xoperator' },
    evidence: { dirs: {}, data: {}, serviceId: 'normie-7593-service' },
    goal: 'service',
    audience: 'builders',
    now: new Date('2026-10-06T00:00:00Z'),
  });
  assert.equal(lane.status, 'BLOCK');
  assert.ok(lane.blockers.some(b => b.includes('receipt schema')));
  assert.ok(lane.trialCases.some(c => c.id === 'mock-consumer'));
  assert.equal(lane.feedbackPrompts.length, 4);
});

test('buildPilotRoom writes packet files and verifier', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-pilot-room-'));
  const dataDir = path.join(tmp, 'data');
  const studioDir = path.join(dataDir, 'service-receipt-studios', '2026-10-06-token-7593');
  const benchDir = path.join(dataDir, 'service-testbenches', '2026-10-06-token-7593');
  const handoffDir = path.join(dataDir, 'service-operator-handoffs', '2026-10-06-token-7593');
  fs.mkdirSync(studioDir, { recursive: true });
  fs.mkdirSync(benchDir, { recursive: true });
  fs.mkdirSync(handoffDir, { recursive: true });
  fs.writeFileSync(path.join(studioDir, 'receipt-schema.json'), JSON.stringify({ required: ['status', 'receipt'] }));
  fs.writeFileSync(path.join(benchDir, 'testbench.json'), JSON.stringify({ scenarios: ['READY', 'REVIEW', 'BLOCK'] }));
  fs.writeFileSync(path.join(handoffDir, 'handoff.json'), JSON.stringify({ lanes: [{ tokenId: '7593', serviceId: 'normie-7593-service' }] }));
  const result = buildPilotRoom({
    agents: [{ tokenId: '7593', name: 'Normie #7593', type: 'Human', registeredBy: '0xoperator' }],
    selector: 'token-7593',
    goal: 'service',
    audience: 'builders',
    dataDir,
    outDir: path.join(tmp, 'out'),
    now: new Date('2026-10-06T00:00:00Z'),
  });
  assert.equal(result.packet.summary.tokens, 1);
  assert.ok(result.packet.summary.evidenceFiles >= 3);
  assert.ok(fs.existsSync(path.join(result.dir, 'README.md')));
  assert.ok(fs.existsSync(path.join(result.dir, 'pilot-room.json')));
  assert.ok(fs.existsSync(path.join(result.dir, 'verify-pilot-room.sh')));
  assert.equal(validatePilotRoom(result.packet).ok, true);
});
