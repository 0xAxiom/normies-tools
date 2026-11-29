import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAcceptancePack, parseArgs, validateAcceptancePack } from './src/agent-tools/service-acceptance-pack.mjs';

const packet = (schema, status = 'READY') => ({
  kind: schema.includes('acceptance') ? 'acceptance' : 'client',
  file: `/Users/axiom/Github/0xAxiom/normies-tools/data/${schema}.json`,
  packet: { schema, status, generatedAt: '2026-11-28T20:00:00Z' },
  sha256: 'a'.repeat(64),
});

test('parseArgs selects one token and optional evidence paths', () => {
  const opts = parseArgs(['--token', '7593', '--acceptance', 'acceptance.json', '--client', 'client.json', '--json']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.json, true);
  assert.match(opts.acceptance, /acceptance\.json$/);
});

test('buildAcceptancePack creates a recipient decision with hashed sources', () => {
  const pack = buildAcceptancePack({
    tokenId: '7593',
    acceptance: packet('normies.serviceAcceptanceReview.v1', 'REVIEW'),
    client: packet('normies.serviceClientKit.v1', 'READY'),
    now: new Date('2026-11-28T20:01:00Z'),
  });
  assert.equal(pack.decision, 'REVIEW');
  assert.equal(pack.sources.length, 2);
  assert.equal(pack.checks.at(-1).status, 'MISSING');
  assert.deepEqual(validateAcceptancePack(pack), []);
});

test('validation rejects unsafe commands and invalid decisions', () => {
  const pack = buildAcceptancePack({ tokenId: '1', acceptance: packet('a'), client: packet('b') });
  pack.safeCommands.push('cast send now');
  assert.match(validateAcceptancePack(pack).join('; '), /unsafe command/);
  pack.safeCommands.pop();
  pack.decision = 'DEPLOY';
  assert.match(validateAcceptancePack(pack).join('; '), /invalid decision/);
});
