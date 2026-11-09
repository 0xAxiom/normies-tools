import test from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, planRollback, validatePacket } from './src/agent-tools/service-rollback-room.mjs';

const packet = (kind, status = 'READY', extra = {}) => ({ kind, present: true, status, unsafe: false, stale: false, path: `data/${kind}/token-7593/packet.json`, sha256: 'a'.repeat(64), ...extra });
const allPackets = () => ['release','incident','recovery','observability','continuity','ownership','change-control','risk'].map(kind => packet(kind));

test('parseArgs requires exactly one selector and validates age', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '10000']), /0 to 9999/);
  const opts = parseArgs(['--token', '7593', '--max-age-days', '30']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.maxAgeDays, 30);
});

test('planRollback returns GO with complete fresh local evidence', () => {
  const result = planRollback({ agent: { tokenId: '7593', name: 'Test Normie', type: 'Human', operator: 'local' }, packets: allPackets(), now: new Date('2026-11-09T00:00:00Z') });
  assert.equal(result.status, 'GO');
  assert.equal(result.gates.length, 6);
  assert.equal(result.checkpoints.length, 4);
  assert.equal(result.safeCommands.some(c => /--live|--send|cast send|PRIVATE_KEY/i.test(c.command)), false);
});

test('planRollback fails closed for blocked and stale evidence', () => {
  const result = planRollback({ agent: { tokenId: '7593', name: 'Test Normie' }, packets: [
    packet('incident', 'READY', { unsafe: true }),
    packet('recovery', 'READY', { stale: true }),
  ] });
  assert.equal(result.status, 'BLOCK');
  assert.ok(result.blockedGates.includes('rollback-trigger'));
  assert.ok(result.reviewGates.includes('restore-path'));
  assert.ok(result.missingGates.includes('owner-route'));
});

test('validatePacket rejects unsafe commands and accepts generated shape', () => {
  const lane = planRollback({ agent: { tokenId: '7593', name: 'Test Normie' }, packets: allPackets() });
  const valid = { schema: 'normies.serviceRollbackRoom.v1', lanes: [lane] };
  assert.deepEqual(validatePacket(valid), []);
  assert.match(validatePacket({ schema: 'normies.serviceRollbackRoom.v1', lanes: [{ ...lane, safeCommands: [{ command: 'cast send 0x0', localOnly: true }] }] }).join(';'), /unsafe command/);
});
