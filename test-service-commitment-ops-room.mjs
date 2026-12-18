import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOpsRoom, validateOpsRoom } from './src/agent-tools/service-commitment-ops-room.mjs';

const item = (key, owner, status, direction, overdue = false, priority = 'P2') => ({
  key, tokenId: '7593', normieName: 'Mine', title: key, owner, priority, direction, overdue,
  reason: status === 'BLOCK' ? 'blocked' : 'scheduled follow-up',
  latest: { status, sourcePath: 'data/review.json', sourceSha256: 'a'.repeat(64) },
});

test('buildOpsRoom routes commitments into owner rooms and prioritizes safe next verbs', () => {
  const packet = buildOpsRoom({
    review: {
      schema: 'normies.serviceCommitmentReview.v1', generatedAt: '2026-12-18T16:00:00.000Z', localOnly: true,
      boundary: 'Offline review only. This packet does not authorize wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast activity.',
      queue: [
        item('blocked-lane', 'builder', 'BLOCK', 'degrading', true, 'P1'),
        item('owner-check', 'operator', 'REVIEW', 'stable', true, 'P1'),
        item('follow-up', 'builder', 'READY', 'baseline', false, 'P2'),
      ],
    },
    now: new Date('2026-12-18T16:00:00.000Z'),
  });
  assert.equal(packet.schema, 'normies.serviceCommitmentOpsRoom.v1');
  assert.equal(packet.status, 'HOLD');
  assert.equal(packet.summary.owners, 2);
  assert.equal(packet.summary.commitments, 3);
  assert.equal(packet.summary.p0, 1);
  assert.equal(packet.owners[0].owner, 'builder');
  assert.equal(packet.queue[0].nextVerb, 'repair evidence');
  assert.equal(packet.queue[1].nextVerb, 'schedule local check');
});

test('validateOpsRoom rejects unsafe queue rows and missing authority boundary', () => {
  const packet = buildOpsRoom({
    review: {
      schema: 'normies.serviceCommitmentReview.v1', generatedAt: '2026-12-18T16:00:00.000Z', localOnly: true,
      boundary: 'This packet does not authorize live work.',
      queue: [item('safe', 'builder', 'READY', 'baseline')],
    },
  });
  packet.queue[0].safeCommand = 'cast send --broadcast';
  packet.boundary = 'This authorizes live work.';
  const errors = validateOpsRoom(packet);
  assert.ok(errors.some(error => error.includes('unsafe')));
  assert.ok(errors.some(error => error.includes('boundary')));
});
