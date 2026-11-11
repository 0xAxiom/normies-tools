import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectAgent, parseArgs, validatePack } from './src/agent-tools/service-verification-pack.mjs';

test('parseArgs requires exactly one selector and validates token ids', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '10000']), /0 to 9999/);
  assert.deepEqual(parseArgs(['--tokens', '7593,294', '--json']).tokens, ['7593', '294']);
});

test('inspectAgent fails closed when service packets are absent', () => {
  const result = inspectAgent({ tokenId: '7593', name: 'Test Normie', type: 'Cat', operator: 'local' }, '/tmp/normies-verification-test-does-not-exist');
  assert.equal(result.decision, 'REVIEW');
  assert.equal(result.packets.length, 8);
  assert.equal(result.findings.filter(x => x.id === 'missing-packet').length, 8);
});

test('validatePack rejects malformed evidence receipts', () => {
  const packet = {
    schema: 'normies.serviceVerificationPack.v1',
    agents: [{ tokenId: '7593', decision: 'READY', packets: [{ present: true, parseable: true, sha256: 'bad', unsafe: false }] }],
  };
  assert.ok(validatePack(packet).some(x => /bad packet receipt/.test(x)));
});
