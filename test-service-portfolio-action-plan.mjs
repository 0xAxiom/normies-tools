import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPortfolioActionPlan, parseArgs, validatePortfolioActionPlan } from './src/agent-tools/service-portfolio-action-plan.mjs';

function fixtureRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-action-plan-'));
  const dir = path.join(root, 'review');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'portfolio-review.json'), JSON.stringify({
    schema: 'normies.servicePortfolioReview.v1', generatedAt: '2026-12-20T00:00:00.000Z', status: 'REVIEW',
    lanes: [
      { tokenId: '7593', status: 'BLOCK', priority: 'BLOCKED', stale: true, packets: 4, blockedPackets: 2, unsafePackets: 0, newestAt: '2026-11-10T00:00:00.000Z', sources: [{ kind: 'approval', stage: 'governance', status: 'BLOCK', source: 'approval.json' }] },
      { tokenId: '294', status: 'READY', priority: 'READY', stale: false, packets: 3, blockedPackets: 0, unsafePackets: 0, newestAt: '2026-12-19T00:00:00.000Z', sources: [] }
    ]
  }, null, 2));
  return root;
}

test('parseArgs accepts owner and urgency controls', () => {
  assert.deepEqual(parseArgs(['--root', 'fixtures', '--owner', 'melted', '--max-actions', '4', '--json']), {
    root: path.resolve('fixtures'), out: path.resolve('data/service-portfolio-action-plans'), owner: 'melted', maxActions: 4, json: true, help: false
  });
});

test('buildPortfolioActionPlan routes blocked and ready lanes into distinct verbs', () => {
  const packet = buildPortfolioActionPlan({ root: fixtureRoot(), now: new Date('2026-12-21T00:00:00.000Z'), owner: 'melted', maxActions: 5 });
  assert.equal(packet.schema, 'normies.servicePortfolioActionPlan.v1');
  assert.equal(packet.status, 'REVIEW');
  assert.equal(packet.summary.actions, 2);
  assert.equal(packet.actions[0].tokenId, '7593');
  assert.equal(packet.actions[0].verb, 'resolve');
  assert.equal(packet.actions[1].verb, 'recheck');
  assert.equal(validatePortfolioActionPlan(packet).length, 0);
});

test('buildPortfolioActionPlan fails closed when no review exists', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-empty-'));
  assert.throws(() => buildPortfolioActionPlan({ root }), /one portfolio review packet is required/);
});
