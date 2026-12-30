import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMorningPack, parseArgs, validateMorningPack } from './src/agent-tools/service-portfolio-morning-pack.mjs';

const lane = (tokenId, status, priority = status) => ({ tokenId: String(tokenId), status, priority, stale: status === 'REVIEW', source: `data/lane-${tokenId}.json` });
const review = (generatedAt, lanes) => ({ file: `data/reviews/${generatedAt}/portfolio-review.json`, packet: { generatedAt, lanes } });

test('parseArgs accepts bounded horizon and output mode', () => {
  assert.equal(parseArgs([]).horizon, 7);
  assert.equal(parseArgs(['--horizon', '14', '--json']).horizon, 14);
  assert.throws(() => parseArgs(['--horizon', '0']), /from 1 to 30/);
});

test('buildMorningPack routes attention, calendar, and handoff sections', () => {
  const pack = buildMorningPack({
    reviews: [
      review('2026-12-28T08:00:00.000Z', [lane('1', 'READY'), lane('2', 'REVIEW')]),
      review('2026-12-29T08:00:00.000Z', [lane('1', 'BLOCK'), lane('2', 'READY'), lane('3', 'REVIEW')]),
    ],
    alerts: [{ file: 'data/alerts/alerts.json', packet: { alerts: [{ tokenId: '1', severity: 'BLOCK', title: 'Evidence gap', detail: 'Missing receipt', nextVerb: 'inspect local packet' }] } }],
    commitments: [{ file: 'data/commitments/ledger.json', packet: { commitments: [
      { id: 'c1', tokenId: '1', status: 'OPEN', dueAt: '2026-12-29T09:00:00.000Z', owner: 'melted', nextVerb: 'rerun local verifier' },
      { id: 'c2', tokenId: '2', status: 'DONE', dueAt: '2026-12-28T09:00:00.000Z', owner: 'melted', nextVerb: 'none' },
    ] } }],
    now: new Date('2026-12-29T10:00:00.000Z'),
    horizon: 7,
  });
  assert.equal(pack.schema, 'normies.servicePortfolioMorningPack.v1');
  assert.equal(pack.status, 'BLOCK');
  assert.deepEqual(pack.summary, { lanes: 3, blocked: 1, review: 1, ready: 1, openCommitments: 1, alerts: 1 });
  assert.equal(pack.attention[0].tokenId, '1');
  assert.equal(pack.commitments[0].overdue, true);
  assert.deepEqual(validateMorningPack(pack), []);
});

test('validation rejects live-action language in generated routes', () => {
  const pack = buildMorningPack({ reviews: [review('2026-12-28T00:00:00.000Z', [lane('1', 'READY')]), review('2026-12-29T00:00:00.000Z', [lane('1', 'READY')])], now: new Date('2026-12-29T00:00:00.000Z') });
  pack.nextVerbs.push('cast send funds');
  assert.match(validateMorningPack(pack).join('; '), /unsafe route/);
});
