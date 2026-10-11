import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs, buildContinuityLane, validateContinuityBrief, writeContinuityBrief } from './src/agent-tools/service-continuity-brief.mjs';

test('parseArgs requires one selector and validates window cadence and owner', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one selector/);
  const opts = parseArgs(['--token', '7593', '--window', '21d', '--cadence', 'weekly', '--owner', 'builder']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.window, '21d');
  assert.equal(opts.cadence, 'weekly');
  assert.equal(opts.owner, 'builder');
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--cadence', 'hourly']), /--cadence/);
  assert.throws(() => parseArgs(['--token', '1', '--window', '0d']), /--window/);
});

test('buildContinuityLane turns missing continuity evidence into local checkpoints', () => {
  const lane = buildContinuityLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    evidence: { dirs: { observability: '/tmp/obs' }, files: [{ kind: 'observability', path: 'data/service-observability-rooms/x/observability-room.json', sha256: 'abc', bytes: 2, body: '{}', json: { signals: [{ id: 'signal-1' }] } }] },
    window: '21d',
    cadence: 'weekly',
    owner: 'builder',
    now: new Date('2026-10-10T00:00:00Z'),
  });
  assert.equal(lane.status, 'REVIEW');
  assert.ok(lane.checkpoints.some(c => c.id === 'observability-check'));
  assert.ok(lane.findings.some(f => f.id === 'release-room-missing'));
  assert.ok(lane.newVerb.includes('run a continuity checkpoint'));
  assert.ok(lane.safeCommands.every(cmd => !cmd.includes('--live')));
});

test('writeContinuityBrief writes review artifacts and verifier from packet', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-continuity-brief-'));
  const lane = buildContinuityLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    evidence: {
      dirs: { observability: '/tmp/obs', release: '/tmp/release', support: '/tmp/support', risk: '/tmp/risk', roadmap: '/tmp/roadmap' },
      files: [
        { kind: 'observability', path: 'data/service-observability-rooms/x/observability-room.json', sha256: 'a', bytes: 2, body: '{}', json: { signals: [{ id: 'signal' }] } },
        { kind: 'release', path: 'data/service-release-rooms/x/service-release.json', sha256: 'b', bytes: 2, body: '{}', json: { releaseNotes: [{ id: 'release' }] } },
        { kind: 'support', path: 'data/service-support-desks/x/support-desk.json', sha256: 'c', bytes: 2, body: '{}', json: { tickets: [{ id: 'ticket' }] } },
        { kind: 'risk', path: 'data/service-risk-registers/x/risk-register.json', sha256: 'd', bytes: 2, body: '{}', json: { risks: [{ id: 'risk' }] } },
        { kind: 'roadmap', path: 'data/service-experiment-roadmaps/x/experiment-roadmap.json', sha256: 'e', bytes: 2, body: '{}', json: { lanes: [{ experiments: [{ id: 'experiment' }] }] } },
      ],
    },
    window: '21d',
    cadence: 'weekly',
    owner: 'builder',
    now: new Date('2026-10-10T00:00:00Z'),
  });
  const packet = { schema: 'normies.serviceContinuityBrief.v1', generatedAt: '2026-10-10T00:00:00.000Z', selector: 'token-7593', window: '21d', cadence: 'weekly', owner: 'builder', status: lane.status, lanes: [lane] };
  assert.deepEqual(validateContinuityBrief(packet), []);
  const dir = writeContinuityBrief(packet, tmp);
  assert.ok(fs.existsSync(path.join(dir, 'continuity-brief.json')));
  assert.ok(fs.existsSync(path.join(dir, 'continuity-checkpoints.csv')));
  assert.ok(fs.existsSync(path.join(dir, 'operator-brief.md')));
  assert.ok(fs.existsSync(path.join(dir, 'recipient-update.md')));
  assert.ok(fs.existsSync(path.join(dir, 'safe-continuity-commands.sh')));
  assert.ok(fs.existsSync(path.join(dir, 'index.html')));
  assert.ok(fs.existsSync(path.join(dir, 'verify-continuity-brief.sh')));
});
