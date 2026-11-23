import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBridge, parseArgs, validateBridge } from './src/agent-tools/service-incident-bridge.mjs';

test('parseArgs requires one selector', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '10000']), /0 to 9999/);
  assert.deepEqual(parseArgs(['--tokens', '7593,294']).tokens, ['7593', '294']);
});

test('validateBridge rejects unsafe reruns and accepts evidence hashes', () => {
  const lane = { tokenId: '7593', state: 'REVIEW', safeCommands: ['node local.mjs'], checkpoints: [{ kind: 'incident', state: 'READY', source: 'data/x.json', sha256: 'a'.repeat(64) }] };
  assert.deepEqual(validateBridge({ schema: 'normies.serviceIncidentBridge.v1', lanes: [lane] }), []);
  assert.match(validateBridge({ schema: 'normies.serviceIncidentBridge.v1', lanes: [{ ...lane, safeCommands: ['cast send now'] }] }).join(';'), /unsafe command/);
});

test('buildBridge creates a local incident response room', () => {
  const result = buildBridge({ selected: [{ tokenId: '7593', name: 'Test Normie', type: 'Human', operator: 'local' }], selector: 'fixture', out: `${process.env.TMPDIR || 'data'}/normies-tools-incident-bridge-test`, now: new Date('2026-11-23T16:43:00Z') });
  assert.equal(result.schema, 'normies.serviceIncidentBridge.v1');
  assert.equal(result.summary.lanes, 1);
  assert.ok(['READY', 'REVIEW', 'BLOCK'].includes(result.state));
  assert.equal(result.lanes[0].checkpoints.length, 6);
  assert.ok(result.lanes[0].safeCommands.some(command => command.includes('service-incident-bridge')));
});
