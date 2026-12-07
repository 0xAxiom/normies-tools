import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPortfolioReconciliation, validatePortfolioReconciliation } from './src/agent-tools/service-portfolio-reconciler.mjs';

function review(root, name, generatedAt, sourcePath, sourceHash) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'source.json'), JSON.stringify({ tokenId: '7593', status: 'REVIEW' }));
  const packet = {
    schema: 'normies.servicePortfolioReview.v1',
    generatedAt,
    status: 'REVIEW',
    summary: { lanes: 1, blocked: 0, review: 1, stale: 0, packets: 1, unsafePackets: 0, staleDays: 30 },
    lanes: [{ tokenId: '7593', status: 'REVIEW', sources: [{ kind: 'fixture', stage: 'evidence', source: sourcePath, status: 'REVIEW', modifiedAt: generatedAt, unsafe: false, ...(sourceHash ? { sha256: sourceHash } : {}) }] }],
    nextVerbs: [],
    boundary: 'Offline local service portfolio review only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.'
  };
  fs.writeFileSync(path.join(dir, 'portfolio-review.json'), JSON.stringify(packet));
}

test('reconciles source existence, hash drift, and repair order for the latest portfolio review', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-reconcile-'));
  const source = path.join(root, 'source.json');
  fs.writeFileSync(source, JSON.stringify({ tokenId: '7593', status: 'REVIEW' }));
  const hash = '0'.repeat(64);
  review(root, 'latest', '2026-12-06T10:00:00.000Z', source, hash);
  const packet = buildPortfolioReconciliation({ root, now: new Date('2026-12-06T11:00:00.000Z') });
  assert.equal(packet.schema, 'normies.servicePortfolioReconciliation.v1');
  assert.equal(packet.summary.sources, 1);
  assert.equal(packet.summary.drifted, 1);
  assert.equal(packet.summary.missing, 0);
  assert.equal(packet.status, 'REVIEW');
  assert.equal(packet.findings[0].classification, 'HASH_DRIFT');
  assert.match(packet.repairQueue[0], /re-hash/);
  assert.deepEqual(validatePortfolioReconciliation(packet), []);
});

test('fails closed when the latest review has no lanes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-reconcile-empty-'));
  review(root, 'latest', '2026-12-06T10:00:00.000Z', path.join(root, 'missing.json'), null);
  const reviewFile = path.join(root, 'latest', 'portfolio-review.json');
  const body = JSON.parse(fs.readFileSync(reviewFile, 'utf8'));
  body.lanes = [];
  fs.writeFileSync(reviewFile, JSON.stringify(body));
  assert.throws(() => buildPortfolioReconciliation({ root }), /at least one portfolio lane/);
});
