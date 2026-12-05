import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSafetyCase, parseArgs, validateSafetyCase } from './src/agent-tools/service-safety-case.mjs';

test('parseArgs accepts selector and output', () => {
  const o = parseArgs(['--token', '7593', '--out', 'tmp-safety', '--json']);
  assert.equal(o.token, '7593');
  assert.match(o.out, /tmp-safety$/);
  assert.equal(o.json, true);
});

test('buildSafetyCase emits an evidence-bound local packet', () => {
  const p = buildSafetyCase({ token: '7593', now: new Date('2026-12-04T20:00:00Z') });
  assert.equal(p.schema, 'normies.serviceSafetyCase.v1');
  assert.equal(p.localOnly, true);
  assert.equal(p.summary.cases, 1);
  assert.ok(p.cases[0].evidence.length > 0);
});

test('validation rejects unsafe commands', () => {
  const p = { schema: 'normies.serviceSafetyCase.v1', localOnly: true, boundary: 'No wallet authority.', summary: { cases: 1 }, cases: [{ tokenId: '1', decision: 'READY', nextVerb: 'x', commands: ['cast send now'], evidence: [{ sha256: 'a'.repeat(64) }] }] };
  assert.match(validateSafetyCase(p).join('; '), /unsafe command/);
});
