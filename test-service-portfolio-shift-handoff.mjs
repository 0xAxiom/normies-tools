import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs, buildShiftHandoff, validateShiftHandoff, writeShiftHandoff } from './src/agent-tools/service-portfolio-shift-handoff.mjs';

function writePacket(root, relative, packet) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(packet, null, 2));
}
function fixtureRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-shift-handoff-'));
  writePacket(root, 'triage/triage-room.json', {
    schema: 'normies.servicePortfolioTriageRoom.v1', generatedAt: '2026-12-27T03:00:00.000Z', status: 'REVIEW',
    rows: [
      { tokenId: '7593', priority: 'P0', status: 'BLOCK', verb: 'resolve', stale: false, blockedPackets: 2, unsafePackets: 0, alerts: [{}], commitments: [{}], command: 'node local-check.mjs', evidence: { review: { path: 'review.json' } } },
      { tokenId: '294', priority: 'P1', status: 'REVIEW', verb: 'repair', stale: true, blockedPackets: 0, unsafePackets: 0, alerts: [], commitments: [], command: 'node refresh.mjs', evidence: { review: { path: 'review.json' } } },
      { tokenId: '3837', priority: 'P2', status: 'READY', verb: 'recheck', stale: false, blockedPackets: 0, unsafePackets: 0, alerts: [], commitments: [], command: 'node verify.mjs', evidence: { review: { path: 'review.json' } } },
    ],
  });
  return root;
}

test('parseArgs accepts bounded handoff options', () => {
  const opts = parseArgs(['--root', '/tmp/root', '--owner', 'melted', '--limit', '3', '--json']);
  assert.equal(opts.root, '/tmp/root');
  assert.equal(opts.owner, 'melted');
  assert.equal(opts.limit, 3);
  assert.equal(opts.json, true);
  assert.throws(() => parseArgs(['--limit', '0']), /--limit/);
  assert.throws(() => parseArgs(['--unknown']), /Unknown argument/);
});

test('buildShiftHandoff routes escalation, open work, and acknowledgement', () => {
  const packet = buildShiftHandoff({ root: fixtureRoot(), owner: 'incoming', now: new Date('2026-12-27T04:00:00.000Z') });
  assert.equal(packet.schema, 'normies.servicePortfolioShiftHandoff.v1');
  assert.equal(packet.status, 'ESCALATE');
  assert.deepEqual(packet.rows.map(row => row.route), ['ESCALATE', 'OPEN', 'ACK']);
  assert.equal(packet.rows[0].acknowledgement, 'OWNER_REQUIRED');
  assert.equal(packet.rows[2].acknowledgement, 'ACK_REQUIRED');
  assert.equal(validateShiftHandoff(packet).length, 0);
});

test('shift handoff fails closed on unsafe triage commands', () => {
  const root = fixtureRoot();
  const file = path.join(root, 'triage/triage-room.json');
  const packet = JSON.parse(fs.readFileSync(file, 'utf8'));
  packet.rows[0].command = 'cast send 0xdead';
  fs.writeFileSync(file, JSON.stringify(packet));
  assert.throws(() => buildShiftHandoff({ root }), /unsafe row/);
});

test('writeShiftHandoff emits portable views and verifier', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-shift-output-'));
  const dir = writeShiftHandoff(buildShiftHandoff({ root: fixtureRoot(), now: new Date('2026-12-27T05:00:00.000Z') }), out);
  for (const name of ['shift-handoff.json', 'shift-handoff.md', 'shift-handoff.csv', 'index.html', 'verify-shift-handoff.sh']) assert.equal(fs.existsSync(path.join(dir, name)), true, name);
  const written = JSON.parse(fs.readFileSync(path.join(dir, 'shift-handoff.json'), 'utf8'));
  assert.equal(written.summary.ownerRequired, 2);
});
