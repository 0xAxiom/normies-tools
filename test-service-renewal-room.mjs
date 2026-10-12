import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs, buildRenewalLane, validateRenewalRoom, writeRenewalRoom } from './src/agent-tools/service-renewal-room.mjs';

test('parseArgs requires one selector and validates cycle owner goal', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one selector/);
  const opts = parseArgs(['--token', '7593', '--cycle', '30', '--owner', 'operator', '--goal', 'service']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.cycle, 30);
  assert.equal(opts.owner, 'operator');
  assert.equal(opts.goal, 'service');
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--cycle', '181']), /--cycle/);
  assert.throws(() => parseArgs(['--token', '1', '--goal', 'trade']), /--goal/);
});

test('buildRenewalLane creates a repair decision when required evidence is missing', () => {
  const lane = buildRenewalLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    evidence: {
      dirs: { maintenance: '/tmp/maintenance' },
      files: [
        { kind: 'maintenance', path: 'data/service-maintenance-calendars/x/maintenance-calendar.json', sha256: 'abc', bytes: 2, body: '{}', json: { status: 'READY', lanes: [{ calendar: [{ id: 'slot' }] }] } },
      ],
    },
    cycle: 30,
    owner: 'operator',
    goal: 'service',
    now: new Date('2026-10-10T12:00:00Z'),
  });
  assert.equal(lane.status, 'BLOCK');
  assert.equal(lane.renewalDecision, 'REPAIR');
  assert.ok(lane.newVerb.includes('keep, repair, or pause'));
  assert.ok(lane.safeCommands.every(cmd => !cmd.includes('--live')));
});

test('writeRenewalRoom writes all review artifacts and verifier', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-renewal-room-'));
  const evidence = {
    dirs: { maintenance: '/tmp/maintenance', risk: '/tmp/risk', support: '/tmp/support', acceptance: '/tmp/acceptance', roadmap: '/tmp/roadmap' },
    files: [
      { kind: 'maintenance', path: 'data/service-maintenance-calendars/x/maintenance-calendar.json', sha256: 'a', bytes: 2, body: '{}', json: { status: 'READY', lanes: [{ calendar: [{ id: 'slot' }] }] } },
      { kind: 'risk', path: 'data/service-risk-registers/x/risk-register.json', sha256: 'b', bytes: 2, body: '{}', json: { risks: [{ id: 'risk' }] } },
      { kind: 'support', path: 'data/service-support-desks/x/support-desk.json', sha256: 'c', bytes: 2, body: '{}', json: { tickets: [{ id: 'ticket' }] } },
      { kind: 'acceptance', path: 'data/service-acceptance-reviews/x/acceptance-review.json', sha256: 'd', bytes: 2, body: '{}', json: { criteria: [{ id: 'criterion' }] } },
      { kind: 'roadmap', path: 'data/service-experiment-roadmaps/x/experiment-roadmap.json', sha256: 'e', bytes: 2, body: '{}', json: { experiments: [{ id: 'experiment' }] } },
    ],
  };
  const lane = buildRenewalLane({ agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' }, evidence, cycle: 21, owner: 'builder', goal: 'release', now: new Date('2026-10-10T12:00:00Z') });
  const packet = { schema: 'normies.serviceRenewalRoom.v1', generatedAt: '2026-10-10T12:00:00.000Z', selector: 'token-7593', cycle: 21, owner: 'builder', goal: 'release', status: lane.status, lanes: [lane] };
  assert.deepEqual(validateRenewalRoom(packet), []);
  const dir = writeRenewalRoom(packet, tmp);
  for (const file of ['renewal-room.json', 'README.md', 'renewal-memo.md', 'renewal-decisions.csv', 'safe-renewal-commands.sh', 'index.html', 'verify-renewal-room.sh']) {
    assert.ok(fs.existsSync(path.join(dir, file)), file);
  }
});
