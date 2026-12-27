import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs, buildTriageRoom, validateTriageRoom, writeTriageRoom } from './src/agent-tools/service-portfolio-triage-room.mjs';

function writePacket(root, relative, packet) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(packet, null, 2));
  return file;
}

function fixtureRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-triage-room-'));
  writePacket(root, 'reviews/portfolio-review.json', {
    schema: 'normies.servicePortfolioReview.v1', generatedAt: '2026-12-27T00:00:00.000Z', status: 'REVIEW',
    lanes: [{ tokenId: '7593', status: 'BLOCK', stale: false, packets: 4, blockedPackets: 2, unsafePackets: 0, source: 'review.json' }],
  });
  writePacket(root, 'alerts/alerts.json', {
    schema: 'normies.servicePortfolioAlerts.v1', generatedAt: '2026-12-27T01:00:00.000Z',
    alerts: [{ severity: 'BLOCK', kind: 'persistent-block', tokenId: '7593', title: 'Lane remains blocked', detail: 'Inspect local evidence.', nextVerb: 'inspect' }],
  });
  writePacket(root, 'commitments/commitment-fleet.json', {
    schema: 'normies.serviceCommitmentFleet.v1', generatedAt: '2026-12-27T02:00:00.000Z',
    commitments: [{ id: 'repair', title: 'Repair evidence', priority: 'P0', status: 'READY', owner: 'operator', tokenId: '7593', command: 'node local-check.mjs', proof: 'local receipt' }],
  });
  return root;
}

test('parseArgs accepts bounded triage-room options', () => {
  const opts = parseArgs(['--root', '/tmp/root', '--owner', 'melted', '--limit', '7', '--json']);
  assert.equal(opts.root, '/tmp/root');
  assert.equal(opts.owner, 'melted');
  assert.equal(opts.limit, 7);
  assert.equal(opts.json, true);
  assert.throws(() => parseArgs(['--limit', '0']), /--limit/);
  assert.throws(() => parseArgs(['--unknown']), /Unknown argument/);
});

test('buildTriageRoom merges blocked review, alert, and commitment evidence', () => {
  const root = fixtureRoot();
  const packet = buildTriageRoom({ root, owner: 'operator', now: new Date('2026-12-27T03:00:00.000Z') });
  assert.equal(packet.schema, 'normies.servicePortfolioTriageRoom.v1');
  assert.equal(packet.status, 'REVIEW');
  assert.equal(packet.summary.p0, 1);
  assert.equal(packet.rows[0].tokenId, '7593');
  assert.equal(packet.rows[0].verb, 'resolve');
  assert.equal(packet.rows[0].alerts.length, 1);
  assert.equal(packet.rows[0].commitments.length, 1);
  assert.equal(validateTriageRoom(packet).length, 0);
});

test('triage room fails closed on unsafe commitment commands', () => {
  const root = fixtureRoot();
  writePacket(root, 'commitments/commitment-fleet.json', {
    schema: 'normies.serviceCommitmentFleet.v1', generatedAt: '2026-12-27T04:00:00.000Z',
    commitments: [{ id: 'unsafe', title: 'Bad', priority: 'P0', status: 'READY', owner: 'operator', tokenId: '7593', command: 'cast send 0xdead', proof: 'local receipt' }],
  });
  assert.throws(() => buildTriageRoom({ root }), /unsafe row/);
});

test('writeTriageRoom emits portable views and a verifier', () => {
  const root = fixtureRoot();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-triage-output-'));
  const packet = buildTriageRoom({ root, now: new Date('2026-12-27T05:00:00.000Z') });
  const dir = writeTriageRoom(packet, out);
  for (const name of ['triage-room.json', 'triage-room.md', 'triage-room.csv', 'index.html', 'verify-triage-room.sh']) assert.equal(fs.existsSync(path.join(dir, name)), true, name);
  const written = JSON.parse(fs.readFileSync(path.join(dir, 'triage-room.json'), 'utf8'));
  assert.equal(written.summary.commitments, 1);
});
