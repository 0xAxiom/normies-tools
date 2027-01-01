import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQuickstart, parseArgs, validateQuickstart } from './src/agent-tools/service-portfolio-quickstart.mjs';

const packet = {
  schema: 'normies.servicePortfolioMorningPack.v1',
  generatedAt: '2027-01-01T16:00:00.000Z',
  status: 'REVIEW',
  horizonDays: 7,
  sourceReview: 'data/service-portfolio-reviews/review.json',
  summary: { lanes: 2, blocked: 1, review: 1, ready: 0, openCommitments: 2, alerts: 1 },
  attention: [
    { tokenId: '7593', status: 'BLOCK', priority: 'P0', reason: 'inspect blocked evidence', alert: { severity: 'BLOCK', title: 'missing receipt' } },
    { tokenId: '294', status: 'REVIEW', priority: 'P1', reason: 'rerun the smallest local verifier' },
  ],
  commitments: [
    { id: 'c-7593', tokenId: '7593', status: 'OPEN', dueAt: '2027-01-02T12:00:00.000Z', owner: 'operator', nextVerb: 'run the local verifier', overdue: false, withinHorizon: true },
  ],
  nextVerbs: ['inspect blocked evidence for token 7593', 'rerun the smallest local verifier for token 294'],
  boundary: 'Offline local portfolio morning pack only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.',
  localOnly: true,
};

test('builds a first-use quickstart from a morning pack', () => {
  const quickstart = buildQuickstart({ morningPack: packet, now: new Date('2027-01-01T16:30:00.000Z'), limit: 2 });
  assert.equal(quickstart.schema, 'normies.servicePortfolioQuickstart.v1');
  assert.equal(quickstart.status, 'BLOCK');
  assert.equal(quickstart.routes[0].tokenId, '7593');
  assert.equal(quickstart.routes[0].verb, 'inspect');
  assert.match(quickstart.routes[0].command, /service-portfolio-review/);
  assert.deepEqual(validateQuickstart(quickstart), []);
});

test('rejects unsafe quickstart commands and invalid token ids', () => {
  const bad = buildQuickstart({ morningPack: packet, limit: 1 });
  bad.routes[0].command = 'cast send 0xdead';
  bad.routes[0].tokenId = 'not-a-token';
  assert.match(validateQuickstart(bad).join(' '), /unsafe command/);
  assert.match(validateQuickstart(bad).join(' '), /invalid token/);
});

test('parses bounded command-line options', () => {
  const opts = parseArgs(['--morning-pack', 'packet.json', '--out', 'out', '--limit', '4', '--json']);
  assert.equal(opts.limit, 4);
  assert.equal(opts.json, true);
  assert.match(opts.morningPack, /packet\.json$/);
});
