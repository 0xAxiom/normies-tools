import test from 'node:test';
import assert from 'node:assert/strict';
import { assessApproval, parseArgs, validateApproval } from './src/agent-tools/service-approval-room.mjs';

const input = (kind, status = 'READY', extra = {}) => ({
  kind,
  present: true,
  status,
  unsafe: false,
  path: `data/${kind}/token-7593/packet.json`,
  sha256: 'a'.repeat(64),
  bytes: 10,
  ...extra,
});
const agent = { tokenId: '7593', name: 'Test Normie', type: 'Cat', operator: 'operator' };

test('parseArgs requires exactly one selector', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '10000']), /0 to 9999/);
  const parsed = parseArgs(['--tokens', '7593,294', '--json']);
  assert.deepEqual(parsed.tokens, ['7593', '294']);
  assert.equal(parsed.json, true);
});

test('assessApproval produces APPROVE only with all local inputs ready', () => {
  const lane = assessApproval({ agent, inputs: [
    input('launch-readiness'), input('rollback'), input('dependency-map'), input('change-impact'),
  ], now: new Date('2026-11-10T01:00:00Z') });
  assert.equal(lane.status, 'READY');
  assert.equal(lane.decision, 'APPROVE');
  assert.equal(lane.missingInputs.length, 0);
  assert.equal(lane.safeCommands.some(c => /--live|--send|cast send|PRIVATE_KEY/i.test(c)), false);
});

test('assessApproval fails closed for missing, review, and unsafe evidence', () => {
  const lane = assessApproval({ agent, inputs: [
    input('launch-readiness', 'REVIEW'),
    input('rollback', 'READY', { unsafe: true }),
    { kind: 'dependency-map', present: false, status: 'MISSING', unsafe: false, path: null, sha256: null, bytes: 0 },
  ] });
  assert.equal(lane.status, 'BLOCK');
  assert.equal(lane.decision, 'BLOCK');
  assert.deepEqual(lane.blockedInputs, ['rollback']);
  assert.ok(lane.missingInputs.includes('dependency-map'));
});

test('validateApproval checks hashes, decisions, and command boundary', () => {
  const lane = assessApproval({ agent, inputs: [input('launch-readiness')] });
  const packet = { schema: 'normies.serviceApprovalRoom.v1', lanes: [lane] };
  assert.deepEqual(validateApproval(packet), []);
  lane.inputs[0].sha256 = 'bad';
  assert.ok(validateApproval(packet).some(x => /hash/.test(x)));
});
