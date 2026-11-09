import test from 'node:test';
import assert from 'node:assert/strict';
import { assessReadiness, parseArgs, validateReadiness } from './src/agent-tools/service-launch-readiness.mjs';

const evidence = (kind, status = 'READY', extra = {}) => ({ kind, path: `data/${kind}/token-7593/packet.json`, status, stale: false, unsafe: false, sha256: 'a'.repeat(64), ...extra });

test('parseArgs enforces one selector and validates token', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '10000']), /0 to 9999/);
  const parsed = parseArgs(['--token', '7593', '--max-age-days', '30']);
  assert.equal(parsed.token, '7593');
  assert.equal(parsed.maxAgeDays, 30);
});

test('assessReadiness returns READY only when every gate has fresh evidence', () => {
  const all = [
    evidence('service-client-kits'), evidence('service-receipt-studios'), evidence('service-testbenches'),
    evidence('service-consumer-simulations'), evidence('service-observability-rooms'), evidence('service-slo-boards'),
    evidence('service-operator-handoffs'), evidence('service-continuity-briefs'), evidence('service-change-requests'), evidence('service-release-rooms'),
  ];
  const packet = assessReadiness({ tokenId: '7593', name: 'Test Normie', evidence: all, now: new Date('2026-11-08T01:00:00Z') });
  assert.equal(packet.status, 'READY');
  assert.equal(packet.missingGates.length, 0);
  assert.deepEqual(validateReadiness({ schema: 'normies.serviceLaunchReadiness.v1', lanes: [packet] }), []);
});

test('assessReadiness routes missing, stale, and unsafe evidence conservatively', () => {
  const packet = assessReadiness({ tokenId: '7593', evidence: [
    evidence('service-client-kits'),
    evidence('service-consumer-simulations', 'READY', { stale: true }),
    evidence('service-observability-rooms', 'READY', { unsafe: true }),
  ] });
  assert.equal(packet.status, 'BLOCK');
  assert.ok(packet.blockedGates.includes('observability'));
  assert.ok(packet.reviewGates.includes('consumer-proof'));
  assert.ok(packet.missingGates.includes('ownership'));
});

test('safe commands never contain live-action flags', () => {
  const packet = assessReadiness({ tokenId: '7593', evidence: [] });
  assert.equal(packet.safeCommands.some(c => /--live|--send|cast send|PRIVATE_KEY/i.test(c)), false);
});
