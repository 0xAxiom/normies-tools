import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApprovalQueue, parseArgs, validateApprovalQueue } from './src/agent-tools/service-approval-queue.mjs';

const lane = (tokenId, decision, status = decision === 'BLOCK' ? 'BLOCK' : decision === 'REVIEW' ? 'REVIEW' : 'READY') => ({
  tokenId: String(tokenId), normieName: `Normie #${tokenId}`, status, decision,
  inputs: [{ kind: 'approval', sha256: 'a'.repeat(64), path: `data/approval-${tokenId}.json` }],
});
const room = (lanes, generatedAt) => ({
  schema: 'normies.serviceApprovalRoom.v1', generatedAt,
  selector: 'token-set', decision: lanes.some(x => x.decision === 'BLOCK') ? 'BLOCK' : lanes.some(x => x.decision === 'REVIEW') ? 'REVIEW' : 'APPROVE',
  lanes,
});

test('parseArgs requires before and after approval rooms', () => {
  assert.throws(() => parseArgs([]), /--before and --after/);
  const opts = parseArgs(['--before', 'before.json', '--after', 'after.json', '--owner', 'builder', '--json']);
  assert.ok(opts.before.endsWith('/before.json'));
  assert.ok(opts.after.endsWith('/after.json'));
  assert.equal(opts.owner, 'builder');
  assert.equal(opts.json, true);
});

test('buildApprovalQueue routes changed lanes into owner tasks', () => {
  const queue = buildApprovalQueue({
    before: room([lane('1', 'APPROVE'), lane('2', 'BLOCK')], '2026-11-23T00:00:00Z'),
    after: room([lane('1', 'REVIEW'), lane('2', 'REVIEW'), lane('3', 'APPROVE')], '2026-11-24T00:00:00Z'),
    owner: 'builder',
    now: new Date('2026-11-24T01:00:00Z'),
  });
  assert.equal(queue.status, 'REVIEW');
  assert.equal(queue.summary.tasks, 3);
  assert.equal(queue.summary.regressed, 1);
  assert.equal(queue.summary.improved, 1);
  assert.equal(queue.summary.added, 1);
  assert.equal(queue.tasks[0].owner, 'builder');
  assert.match(queue.tasks[0].command, /service-approval-room/);
  assert.deepEqual(validateApprovalQueue(queue), []);
});

test('validation rejects live authority and malformed task states', () => {
  const queue = buildApprovalQueue({
    before: room([lane('1', 'APPROVE')], '2026-11-23T00:00:00Z'),
    after: room([lane('1', 'REVIEW')], '2026-11-24T00:00:00Z'),
  });
  assert.deepEqual(validateApprovalQueue(queue), []);
  queue.tasks[0].command = 'cast send now';
  assert.ok(validateApprovalQueue(queue).some(x => /unsafe command/.test(x)));
  queue.tasks[0].status = 'DEPLOY';
  assert.ok(validateApprovalQueue(queue).some(x => /bad task status/.test(x)));
});
