import test from 'node:test';
import assert from 'node:assert/strict';
import { buildConsole, parseArgs, validateConsole } from './src/agent-tools/service-operator-console.mjs';

const agent = { tokenId: '7593', name: 'Test Normie', type: 'Human', operator: 'local' };
const packets = [
  { kind: 'launch', status: 'READY', source: 'data/launch.json', sha256: 'a'.repeat(64), bytes: 10, unsafe: false },
  { kind: 'approval', status: 'REVIEW', source: 'data/approval.json', sha256: 'b'.repeat(64), bytes: 10, unsafe: false },
  { kind: 'rollback', status: 'MISSING', source: null, sha256: null, bytes: 0, unsafe: false },
];

test('parseArgs requires exactly one selector', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '10000']), /0 to 9999/);
  assert.deepEqual(parseArgs(['--tokens', '7593,294']).tokens, ['7593', '294']);
});

test('validateConsole accepts evidence hashes and rejects unsafe commands', () => {
  const packet = { schema: 'normies.serviceOperatorConsole.v1', lanes: [{ tokenId: '7593', status: 'REVIEW', packets, safeCommands: ['node local.mjs'] }] };
  assert.deepEqual(validateConsole(packet), []);
  assert.match(validateConsole({ ...packet, lanes: [{ ...packet.lanes[0], safeCommands: ['cast send now'] }] }).join(';'), /unsafe command/);
});

test('buildConsole produces a ranked local operational lane', () => {
  const result = buildConsole({ selected: [agent], selector: 'fixture', out: `${process.env.TMPDIR || 'data'}/normies-tools-console-test`, now: new Date('2026-11-11T00:00:00Z') });
  assert.ok(['READY', 'REVIEW', 'BLOCK'].includes(result.status));
  assert.equal(result.schema, 'normies.serviceOperatorConsole.v1');
  assert.equal(result.summary.lanes, 1);
  assert.ok(['repair', 'generate', 'review', 'verify'].includes(result.lanes[0].actions[0].action));
  assert.equal(result.lanes[0].localOnly, true);
});
