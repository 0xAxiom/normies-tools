import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPortfolioMetrics, validatePortfolioMetrics } from './src/agent-tools/service-portfolio-metrics.mjs';

function packet(root, name, generatedAt, lanes) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  const body = {
    schema: 'normies.servicePortfolioAudit.v1',
    generatedAt,
    summary: { lanes: lanes.length, blocked: lanes.filter(l => l.status === 'BLOCK').length, review: lanes.filter(l => l.status === 'REVIEW').length, ready: lanes.filter(l => l.status === 'READY').length, fresh: lanes.filter(l => l.fresh).length, evidenceFiles: lanes.reduce((n, l) => n + (l.evidence?.length || 0), 0) },
    lanes,
    decision: lanes.some(l => l.status === 'BLOCK') ? 'BLOCK' : 'READY',
    boundary: 'Offline portfolio evidence audit only. No wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
  fs.writeFileSync(path.join(dir, 'portfolio-audit.json'), JSON.stringify(body));
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-metrics-'));
  packet(root, 'old', '2026-12-05T10:00:00.000Z', [
    { tokenId: '7593', status: 'REVIEW', fresh: false, evidence: [{ sha256: 'a'.repeat(64) }] },
    { tokenId: '294', status: 'READY', fresh: true, evidence: [{ sha256: 'b'.repeat(64) }] },
  ]);
  packet(root, 'new', '2026-12-06T10:00:00.000Z', [
    { tokenId: '7593', status: 'BLOCK', fresh: true, evidence: [{ sha256: 'c'.repeat(64) }] },
    { tokenId: '294', status: 'READY', fresh: true, evidence: [{ sha256: 'b'.repeat(64) }] },
    { tokenId: '3837', status: 'REVIEW', fresh: false, evidence: [] },
  ]);
  return root;
}

test('measures portfolio transitions and ranks the next safe review verbs', () => {
  const packet = buildPortfolioMetrics({ root: fixture(), now: new Date('2026-12-06T11:00:00.000Z') });
  assert.equal(packet.schema, 'normies.servicePortfolioMetrics.v1');
  assert.equal(packet.summary.snapshots, 2);
  assert.equal(packet.summary.added, 1);
  assert.equal(packet.summary.regressed, 1);
  assert.equal(packet.summary.coveragePercent, 67);
  assert.equal(packet.transitions[0].tokenId, '7593');
  assert.equal(packet.transitions[0].classification, 'REGRESSED');
  assert.match(packet.nextVerbs[0], /7593/);
  assert.deepEqual(validatePortfolioMetrics(packet), []);
});

test('fails closed when fewer than two audit snapshots exist', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-metrics-empty-'));
  assert.throws(() => buildPortfolioMetrics({ root }), /two portfolio audit snapshots/);
});
