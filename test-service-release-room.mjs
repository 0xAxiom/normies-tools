import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs, buildReleaseLane, buildReleaseRoom, validateReleaseRoom } from './src/agent-tools/service-release-room.mjs';

test('parseArgs requires one selector and validates train and audience', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one selector/);
  const opts = parseArgs(['--token', '7593', '--train', 'stable', '--audience', 'operators']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.train, 'stable');
  assert.equal(opts.audience, 'operators');
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--train', 'moon']), /--train/);
  assert.throws(() => parseArgs(['--token', '1', '--audience', 'traders']), /--audience/);
});

test('buildReleaseLane blocks stable release when risk or acceptance evidence is missing', () => {
  const lane = buildReleaseLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    evidence: { dirs: { change: '/tmp/change', support: '/tmp/support' }, files: [] },
    train: 'stable',
    audience: 'builders',
    now: new Date('2026-10-09T00:00:00Z'),
  });
  assert.equal(lane.status, 'BLOCK');
  assert.ok(lane.gates.some(g => g.id === 'risk-register'));
  assert.ok(lane.gates.some(g => g.id === 'acceptance-review'));
  assert.ok(lane.releaseNotes.newVerb.includes('review change scope'));
  assert.ok(lane.rollbackPlan.freezeRule.includes('Hold release'));
});

test('buildReleaseRoom writes release artifacts and verifier from complete local evidence', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-release-room-'));
  const dataDir = path.join(tmp, 'data');
  const mk = (dir, file, body) => {
    const full = path.join(dataDir, dir, '2026-10-09-token-7593');
    fs.mkdirSync(full, { recursive: true });
    fs.writeFileSync(path.join(full, file), JSON.stringify(body));
  };
  mk('service-change-requests', 'change-requests.json', { lanes: [{ requests: [{ id: 'ready-change-request' }] }] });
  mk('service-support-desks', 'support-desk.json', { summary: { status: 'READY' }, tickets: [{ id: 'ticket' }] });
  mk('service-risk-registers', 'risk-register.json', { summary: { status: 'READY' }, risks: [] });
  mk('service-acceptance-reviews', 'acceptance-review.json', { summary: { status: 'ACCEPT' }, lanes: [] });
  mk('service-client-kits', 'client-kit.json', { summary: { status: 'READY' }, fixtures: [] });
  mk('service-observability-rooms', 'observability-room.json', { summary: { status: 'READY' }, signals: [] });

  const result = buildReleaseRoom({
    agents: [{ tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', registeredBy: '0xoperator' }],
    selector: 'token-7593',
    train: 'stable',
    audience: 'builders',
    dataDir,
    outDir: path.join(tmp, 'out'),
    now: new Date('2026-10-09T00:00:00Z'),
  });

  assert.equal(result.packet.summary.tokens, 1);
  assert.equal(result.packet.summary.status, 'READY');
  assert.ok(fs.existsSync(path.join(result.dir, 'service-release.json')));
  assert.ok(fs.existsSync(path.join(result.dir, 'release-gates.csv')));
  assert.ok(fs.existsSync(path.join(result.dir, 'release-notes.md')));
  assert.ok(fs.existsSync(path.join(result.dir, 'rollback-plan.md')));
  assert.ok(fs.existsSync(path.join(result.dir, 'recipient-update.md')));
  assert.ok(fs.existsSync(path.join(result.dir, 'verify-release-room.sh')));
  assert.equal(validateReleaseRoom(result.packet).ok, true);
});
