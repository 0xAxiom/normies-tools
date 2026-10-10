import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs, buildRetrospectiveLane, validateRetrospective, writeRetrospectiveRoom } from './src/agent-tools/service-retrospective-room.mjs';

test('parseArgs requires one selector and validates window goal and audience', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one selector/);
  const opts = parseArgs(['--token', '7593', '--window', '30d', '--goal', 'support', '--audience', 'operators']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.window, '30d');
  assert.equal(opts.goal, 'support');
  assert.equal(opts.audience, 'operators');
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--window', '0d']), /--window/);
  assert.throws(() => parseArgs(['--token', '1', '--goal', 'moon']), /--goal/);
});

test('buildRetrospectiveLane produces review experiments when baseline evidence is missing', () => {
  const lane = buildRetrospectiveLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    evidence: { dirs: { risk: '/tmp/risk' }, files: [{ kind: 'risk', path: 'data/service-risk-registers/x/risk-register.json', sha256: 'abc', bytes: 2, body: '{}', json: { risks: [{ id: 'risk-1' }] } }] },
    window: '14d',
    goal: 'release',
    audience: 'builders',
    now: new Date('2026-10-09T00:00:00Z'),
  });
  assert.equal(lane.status, 'REVIEW');
  assert.ok(lane.observations.some(o => o.id === 'release-baseline'));
  assert.ok(lane.experiments.some(e => e.id === 'name-release-baseline'));
  assert.ok(lane.newVerb.includes('review what the last service packet taught'));
});

test('writeRetrospectiveRoom writes artifacts and verifier from complete packet', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-retrospective-room-'));
  const lane = buildRetrospectiveLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    evidence: {
      dirs: { release: '/tmp/release', support: '/tmp/support', risk: '/tmp/risk', observability: '/tmp/obs' },
      files: [
        { kind: 'release', path: 'data/service-release-rooms/x/service-release.json', sha256: 'a', bytes: 2, body: '{}', json: { lanes: [{ id: 'lane' }] } },
        { kind: 'support', path: 'data/service-support-desks/x/support-desk.json', sha256: 'b', bytes: 2, body: '{}', json: { tickets: [{ id: 'ticket' }] } },
        { kind: 'risk', path: 'data/service-risk-registers/x/risk-register.json', sha256: 'c', bytes: 2, body: '{}', json: { risks: [{ id: 'risk' }] } },
        { kind: 'observability', path: 'data/service-observability-rooms/x/observability-room.json', sha256: 'd', bytes: 2, body: '{}', json: { signals: [{ id: 'signal' }] } },
      ],
    },
    window: '14d',
    goal: 'release',
    audience: 'builders',
    now: new Date('2026-10-09T00:00:00Z'),
  });
  const packet = { schema: 'normies.serviceRetrospectiveRoom.v1', generatedAt: '2026-10-09T00:00:00.000Z', selector: 'token-7593', window: '14d', goal: 'release', audience: 'builders', status: lane.status, lanes: [lane] };
  assert.deepEqual(validateRetrospective(packet), []);
  const dir = writeRetrospectiveRoom(packet, tmp);
  assert.ok(fs.existsSync(path.join(dir, 'retrospective.json')));
  assert.ok(fs.existsSync(path.join(dir, 'learning-ledger.csv')));
  assert.ok(fs.existsSync(path.join(dir, 'followup-experiments.md')));
  assert.ok(fs.existsSync(path.join(dir, 'owner-questions.md')));
  assert.ok(fs.existsSync(path.join(dir, 'safe-retrospective-commands.sh')));
  assert.ok(fs.existsSync(path.join(dir, 'index.html')));
  assert.ok(fs.existsSync(path.join(dir, 'verify-retrospective-room.sh')));
});
