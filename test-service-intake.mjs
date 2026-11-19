import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLane, buildIntake, collectEvidence, parseArgs, validateIntake } from './src/agent-tools/service-intake.mjs';

const ready = (kind, extra = {}) => ({
  kind, present: true, status: 'READY', stale: false, unsafe: false,
  path: `data/service-${kind}/token-7593/packet.json`, bytes: 10,
  sha256: 'a'.repeat(64), ...extra,
});

test('parseArgs requires one selector and validates token ids', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '10000']), /0 to 9999/);
  const parsed = parseArgs(['--tokens', '7593,294', '--max-age-days', '7', '--json']);
  assert.deepEqual(parsed.tokens, ['7593', '294']);
  assert.equal(parsed.maxAgeDays, 7);
  assert.equal(parsed.json, true);
});

test('buildLane creates reviewer questions for missing and blocked phases', () => {
  const lane = buildLane({ tokenId: '7593', name: 'Test Normie', type: 'Cat', operator: 'operator' }, {
    dataDir: '/definitely/missing',
    now: new Date('2026-11-18T00:00:00Z'),
  });
  assert.equal(lane.status, 'REVIEW');
  assert.equal(lane.summary.missing, 18);
  assert.ok(lane.questions.length >= 2);
  assert.ok(lane.safeCommands.some(x => x.includes('service-consumer-contract')));
  assert.equal(lane.safeCommands.some(x => /--live|--send|cast send|PRIVATE_KEY/i.test(x)), false);
});

test('validateIntake accepts a complete safe packet and rejects unsafe commands', () => {
  const lane = {
    tokenId: '7593', name: 'Test Normie', status: 'READY',
    evidence: Array.from({ length: 18 }, (_, i) => ready(`kind-${i}`)),
    safeCommands: ['node src/agent-tools/service-intake.mjs --token 7593'],
    phases: [],
  };
  const packet = { schema: 'normies.serviceIntake.v1', lanes: [lane] };
  assert.deepEqual(validateIntake(packet), []);
  lane.safeCommands.push('cast send 0xdead');
  assert.ok(validateIntake(packet).some(x => /unsafe command/.test(x)));
});

test('real local evidence collection returns fixed packet inventory', () => {
  const evidence = collectEvidence('7593', './data', new Date('2026-11-18T00:00:00Z'), 3650);
  assert.equal(evidence.length, 18);
  assert.ok(evidence.some(x => x.present));
  assert.ok(evidence.every(x => !x.present || /^[a-f0-9]{64}$/.test(x.sha256)));
});

test('buildIntake emits a stable multi-lane summary without network access', () => {
  const packet = buildIntake({
    agents: [{ tokenId: '7593', name: 'Test Normie', type: 'Cat', operator: 'operator' }],
    out: process.env.NORMIES_TEST_OUT || `${process.env.TMPDIR || process.cwd()}/normies-service-intake-test`,
    dataDir: './data',
    now: new Date('2026-11-18T00:00:00Z'),
    maxAgeDays: 3650,
  });
  assert.equal(packet.schema, 'normies.serviceIntake.v1');
  assert.equal(packet.summary.lanes, 1);
  assert.equal(validateIntake(packet).length, 0);
});
