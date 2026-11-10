import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMap, dependencyEdges, impactControls, parseArgs, validateMap } from './src/agent-tools/service-dependency-map.mjs';

const packet = (kind, status = 'READY', extra = {}) => ({ kind, present: true, status, unsafe: false, stale: false, path: `data/${kind}/token-7593/packet.json`, sha256: 'a'.repeat(64), dependsOn: [], ...extra });
const allPackets = () => [
  packet('client', 'READY', { dependsOn: ['receipt', 'testbench'] }),
  packet('receipt'), packet('testbench'), packet('observability'), packet('incident'),
  packet('recovery'), packet('ownership'), packet('continuity'), packet('change-control'),
  packet('risk'), packet('release'), packet('consumer'),
];

test('parseArgs requires one selector and validates age', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '10000']), /0 to 9999/);
  const opts = parseArgs(['--token', '7593', '--max-age-days', '30']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.maxAgeDays, 30);
});

test('dependencyEdges derives directed support edges', () => {
  const edges = dependencyEdges(allPackets());
  assert.deepEqual(edges, [
    { from: 'receipt', to: 'client', relation: 'supports' },
    { from: 'testbench', to: 'client', relation: 'supports' },
  ]);
});

test('buildMap exposes blast radius and fails closed on blocked evidence', () => {
  const result = buildMap({ agent: { tokenId: '7593', name: 'Test Normie', type: 'Human', operator: 'local' }, packets: allPackets(), selector: 'token-7593', now: new Date('2026-11-09T00:00:00Z') });
  assert.equal(result.status, 'READY');
  assert.equal(result.controls.length, 6);
  const blocked = buildMap({ agent: { tokenId: '7593', name: 'Test Normie' }, packets: allPackets().map(p => p.kind === 'incident' ? { ...p, unsafe: true } : p), selector: 'token-7593' });
  assert.equal(blocked.status, 'BLOCK');
  assert.ok(blocked.blastRadius.includes('failure-path'));
});

test('validateMap rejects dangling graph edges and accepts generated shape', () => {
  const lane = buildMap({ agent: { tokenId: '7593', name: 'Test Normie' }, packets: allPackets(), selector: 'token-7593' });
  const valid = { schema: 'normies.serviceDependencyMap.v1', lanes: [lane] };
  assert.deepEqual(validateMap(valid), []);
  assert.match(validateMap({ schema: 'normies.serviceDependencyMap.v1', lanes: [{ ...lane, edges: [{ from: 'missing', to: 'client' }] }] }).join(';'), /dangling edge/);
  assert.match(validateMap({ schema: 'normies.serviceDependencyMap.v1', lanes: [{ ...lane, nodes: [{ id: 'client', present: true, sha256: 'bad' }] }] }).join(';'), /bad node hash/);
});

test('impactControls marks missing evidence explicitly', () => {
  const controls = impactControls([packet('client')]);
  assert.equal(controls.find(c => c.id === 'consumer-contract').status, 'READY');
  assert.equal(controls.find(c => c.id === 'continuity').status, 'MISSING');
});
