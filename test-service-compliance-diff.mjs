import test from 'node:test';
import assert from 'node:assert/strict';
import { comparePackets, parseArgs, validateDiff } from './src/agent-tools/service-compliance-diff.mjs';

test('parseArgs requires both packet paths', () => {
  assert.throws(() => parseArgs(['--current', 'current.json']), /must be supplied together/);
  const parsed = parseArgs(['--token', '7593']);
  assert.equal(parsed.token, '7593');
  assert.equal(parsed.current, null);
  assert.equal(parsed.previous, null);
  assert.equal(parsed.json, false);
});

test('comparePackets routes a control regression and improvement', () => {
  const previous = { schema: 'normies.serviceComplianceRoom.v1', generatedAt: '2026-11-07T00:00:00.000Z', lanes: [{ tokenId: '7593', normieName: 'Test Normie', status: 'PASS', controls: [
    { id: 'identity', label: 'Identity', status: 'PASS', evidence: ['old.json'], reason: 'old' },
    { id: 'continuity', label: 'Continuity', status: 'REVIEW', evidence: [], reason: 'old review' },
  ] }] };
  const current = { schema: 'normies.serviceComplianceRoom.v1', generatedAt: '2026-11-08T00:00:00.000Z', lanes: [{ tokenId: '7593', normieName: 'Test Normie', status: 'REVIEW', controls: [
    { id: 'identity', label: 'Identity', status: 'BLOCK', evidence: ['new.json'], reason: 'blocked' },
    { id: 'continuity', label: 'Continuity', status: 'PASS', evidence: ['fresh.json'], reason: 'fresh' },
  ] }] };
  const packet = comparePackets(current, previous, new Date('2026-11-08T01:00:00.000Z'));
  assert.equal(packet.status, 'REVIEW');
  assert.equal(packet.summary.regressionCount, 1);
  assert.equal(packet.summary.improvementCount, 1);
  assert.equal(packet.lanes[0].regressions[0].id, 'identity');
  assert.equal(packet.lanes[0].improvements[0].id, 'continuity');
  assert.deepEqual(validateDiff(packet), []);
});

test('comparePackets reports added controls without live-action commands', () => {
  const base = { schema: 'normies.serviceComplianceRoom.v1', lanes: [{ tokenId: '1', normieName: 'One', status: 'PASS', controls: [] }] };
  const current = { schema: 'normies.serviceComplianceRoom.v1', lanes: [{ tokenId: '1', normieName: 'One', status: 'PASS', controls: [{ id: 'ownership', label: 'Ownership', status: 'PASS', evidence: [], reason: 'present' }] }] };
  const packet = comparePackets(current, base, new Date('2026-11-08T01:00:00.000Z'));
  assert.equal(packet.lanes[0].improvements[0].classification, 'ADDED');
  assert.equal(packet.lanes[0].safeCommands.some(c => /--live|--send|cast send/i.test(c)), false);
});
