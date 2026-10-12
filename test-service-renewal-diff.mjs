import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs, buildRenewalDiffLane, validateRenewalDiff, writeRenewalDiff } from './src/agent-tools/service-renewal-diff.mjs';

test('parseArgs requires one selector and validates window goal owner', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one selector/);
  const opts = parseArgs(['--token', '7593', '--window', '30', '--goal', 'service', '--owner', 'operator']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.window, 30);
  assert.equal(opts.goal, 'service');
  assert.equal(opts.owner, 'operator');
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--window', '366']), /--window/);
  assert.throws(() => parseArgs(['--token', '1', '--owner', 'trader']), /--owner/);
});

test('buildRenewalDiffLane creates baseline block when no renewal room exists', () => {
  const lane = buildRenewalDiffLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    rooms: [],
    evidence: [
      { kind: 'renewal', present: false, path: null, sha256: null, status: 'MISSING' },
      { kind: 'risk', present: false, path: null, sha256: null, status: 'MISSING' },
      { kind: 'support', present: true, path: 'data/support/support-desk.json', sha256: 'abc', status: 'READY' },
    ],
    window: 30,
    goal: 'service',
    owner: 'operator',
    now: new Date('2026-10-12T12:00:00Z'),
  });
  assert.equal(lane.status, 'BLOCK');
  assert.equal(lane.direction, 'BASELINE');
  assert.ok(lane.actionQueue.some(item => item.title.includes('first renewal room')));
  assert.ok(lane.safeCommands.every(cmd => !cmd.includes('--live')));
});

test('buildRenewalDiffLane detects resolved and new findings between cycles', () => {
  const previous = { relPath: 'data/service-renewal-rooms/a/renewal-room.json', lane: { status: 'BLOCK', findings: [{ id: 'risk-missing', status: 'BLOCK', finding: 'risk missing', repair: 'node src/agent-tools/service-risk-register.mjs --token 7593 --stage operate --owner operator' }] } };
  const latest = { relPath: 'data/service-renewal-rooms/b/renewal-room.json', lane: { status: 'REVIEW', findings: [{ id: 'support-missing', status: 'REVIEW', finding: 'support missing', repair: 'node src/agent-tools/service-support-desk.mjs --token 7593 --channel recipient --severity handoff' }] } };
  const lane = buildRenewalDiffLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    rooms: [previous, latest],
    evidence: [{ kind: 'renewal', present: true, path: latest.relPath, sha256: 'abc', status: 'REVIEW' }, { kind: 'risk', present: true, path: 'risk.json', sha256: 'def', status: 'READY' }],
    window: 21,
    goal: 'support',
    owner: 'builder',
    now: new Date('2026-10-12T12:00:00Z'),
  });
  assert.equal(lane.direction, 'IMPROVED');
  assert.equal(lane.resolvedFindings[0].id, 'risk-missing');
  assert.equal(lane.newFindings[0].id, 'support-missing');
});

test('writeRenewalDiff writes all review artifacts and verifier', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-renewal-diff-'));
  const lane = buildRenewalDiffLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    rooms: [{ relPath: 'data/service-renewal-rooms/x/renewal-room.json', lane: { status: 'READY', findings: [], renewalActions: [] } }],
    evidence: [{ kind: 'renewal', present: true, path: 'data/service-renewal-rooms/x/renewal-room.json', sha256: 'abc', status: 'READY' }, { kind: 'risk', present: true, path: 'risk.json', sha256: 'def', status: 'READY' }],
    window: 14,
    goal: 'release',
    owner: 'recipient',
    now: new Date('2026-10-12T12:00:00Z'),
  });
  const packet = { schema: 'normies.serviceRenewalDiff.v1', generatedAt: '2026-10-12T12:00:00.000Z', selector: 'token-7593', window: 14, goal: 'release', owner: 'recipient', status: lane.status, lanes: [lane] };
  assert.deepEqual(validateRenewalDiff(packet), []);
  const dir = writeRenewalDiff(packet, tmp);
  for (const file of ['renewal-diff.json', 'README.md', 'renewal-delta.md', 'renewal-delta.csv', 'safe-delta-commands.sh', 'index.html', 'verify-renewal-diff.sh']) {
    assert.ok(fs.existsSync(path.join(dir, file)), file);
  }
});
