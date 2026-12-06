import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPortfolioAudit, validatePortfolioAudit } from './src/agent-tools/service-portfolio-audit.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-audit-'));
  const write = (dir, file, body) => {
    const full = path.join(root, dir);
    fs.mkdirSync(full, { recursive: true });
    fs.writeFileSync(path.join(full, file), JSON.stringify(body));
  };
  write('service-control-towers/all', 'control-tower.json', {
    schema: 'normies.serviceControlTower.v1', generatedAt: '2026-12-05T17:00:00.000Z',
    summary: { lanes: 2, blocked: 1, review: 1, ready: 0 },
    lanes: [
      { tokenId: '7593', status: 'BLOCK', nextVerb: 'repair evidence', owner: 'treasury' },
      { tokenId: '294', status: 'REVIEW', nextVerb: 'rerun checks', owner: 'operator' }
    ]
  });
  write('service-approval-rooms/all', 'approval-room.json', {
    schema: 'normies.serviceApprovalRoom.v1', generatedAt: '2026-12-05T16:00:00.000Z',
    decision: 'REVIEW', lanes: [{ tokenId: '7593', status: 'REVIEW' }]
  });
  return root;
}

test('builds a ranked portfolio audit with freshness and safe next verbs', () => {
  const packet = buildPortfolioAudit({ root: fixture(), now: new Date('2026-12-05T18:00:00.000Z'), maxAgeHours: 24 });
  assert.equal(packet.schema, 'normies.servicePortfolioAudit.v1');
  assert.equal(packet.decision, 'BLOCK');
  assert.equal(packet.summary.lanes, 2);
  assert.equal(packet.lanes[0].tokenId, '7593');
  assert.equal(packet.lanes[0].status, 'BLOCK');
  assert.equal(packet.lanes[0].fresh, true);
  assert.match(packet.lanes[0].nextVerb, /repair/i);
  assert.deepEqual(validatePortfolioAudit(packet), []);
});

test('fails closed when no portfolio evidence matches', () => {
  assert.throws(() => buildPortfolioAudit({ root: fs.mkdtempSync(path.join(os.tmpdir(), 'empty-')) }), /no portfolio evidence/);
});
