import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAcceptance, validateAcceptance } from './src/agent-tools/service-portfolio-acceptance.mjs';

const handoff = {
  schema: 'normies.servicePortfolioHandoff.v1',
  generatedAt: '2026-12-01T18:00:00.000Z',
  status: 'REVIEW',
  digest: { source: 'data/service-portfolio-digests/digest/portfolio-digest.json', sha256: 'a'.repeat(64), generatedAt: '2026-12-01T17:00:00.000Z' },
  summary: { lanes: 2, changed: 1, evidenceDrift: 1, alerts: 1 },
  laneQueue: [
    { rank: 1, tokenId: '7593', status: 'BLOCK', priority: 'HIGH', packets: 3, stale: false, source: 'service-review.json', nextVerb: 'inspect blocked evidence for token 7593' },
    { rank: 2, tokenId: '294', status: 'READY', priority: 'LOW', packets: 4, stale: false, source: 'service-review.json', nextVerb: 'verify the current service packet for token 294' },
  ],
  topAlerts: [{ severity: 'BLOCK', tokenId: '7593', title: 'Blocked lane', detail: 'Evidence is incomplete', nextVerb: 'inspect blocked evidence for token 7593' }],
  nextVerbs: ['inspect blocked evidence for token 7593', 'verify the current service packet for token 294'],
  safeCommands: ['node src/agent-tools/service-portfolio-digest.mjs --help'],
  boundary: 'Offline local service portfolio handoff only. Review context, not wallet, signer, facilitator, custody, spend authority, deployment, posting, or broadcast authority.',
  localOnly: true,
};

test('acceptance routes blocked handoffs to REFUSE and names repair checks', () => {
  const packet = buildAcceptance({ handoff, now: new Date('2026-12-01T19:00:00.000Z') });
  assert.equal(packet.decision, 'REFUSE');
  assert.equal(packet.summary.blockers, 1);
  assert.ok(packet.checks.some(check => check.kind === 'blocked-lane' && check.result === 'FAIL'));
  assert.ok(packet.repairQueue[0].nextVerb.includes('7593'));
  assert.deepEqual(validateAcceptance(packet), []);
});

test('acceptance accepts a ready handoff with no blockers', () => {
  const ready = structuredClone(handoff);
  ready.status = 'READY';
  ready.laneQueue = ready.laneQueue.map(row => ({ ...row, status: 'READY', nextVerb: `verify the current service packet for token ${row.tokenId}` }));
  ready.topAlerts = [];
  ready.nextVerbs = ready.laneQueue.map(row => row.nextVerb);
  const packet = buildAcceptance({ handoff: ready });
  assert.equal(packet.decision, 'ACCEPT');
  assert.equal(packet.summary.blockers, 0);
  assert.ok(packet.checks.every(check => check.result !== 'FAIL'));
});

test('validation rejects unsafe acceptance commands', () => {
  const packet = buildAcceptance({ handoff });
  packet.safeCommands.push('cast send 0xdead');
  assert.ok(validateAcceptance(packet).some(error => error.includes('unsafe command')));
});
