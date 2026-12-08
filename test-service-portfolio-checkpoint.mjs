import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPortfolioCheckpoint, validatePortfolioCheckpoint } from './src/agent-tools/service-portfolio-checkpoint.mjs';

test('routes blocked, alerted, and ready lanes into a checkpoint', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-checkpoint-'));
  const dir = path.join(root, 'dashboard');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'portfolio-dashboard.json'), JSON.stringify({
    schema: 'normies.servicePortfolioDashboard.v1',
    generatedAt: '2026-12-07T19:00:00.000Z',
    lanes: [
      { tokenId: '7593', status: 'BLOCK', nextVerb: 'inspect evidence', alerts: [] },
      { tokenId: '294', status: 'REVIEW', nextVerb: 'review evidence', alerts: [{ severity: 'MEDIUM' }] },
      { tokenId: '3837', status: 'READY', nextVerb: 'handoff ready evidence', alerts: [] }
    ]
  }));
  const packet = buildPortfolioCheckpoint({ root, now: new Date('2026-12-07T19:43:00.000Z') });
  assert.equal(packet.status, 'HOLD');
  assert.deepEqual(packet.summary, { lanes: 3, hold: 1, open: 1, closed: 1, ownerReview: 1 });
  assert.deepEqual(packet.lanes.map(l => l.state), ['HOLD', 'OPEN', 'CLOSED']);
  assert.deepEqual(validatePortfolioCheckpoint(packet), []);
});

test('rejects unsafe checkpoint content', () => {
  const packet = { schema: 'normies.servicePortfolioCheckpoint.v1', localOnly: true, boundary: 'No wallet authority', source: { dashboard: { sha256: 'x' } }, lanes: [{ tokenId: '1', state: 'OPEN', route: 'operator-review', reason: 'cast send now', nextVerb: 'inspect', alerts: 0, evidenceCount: 0 }], nextVerbs: [] };
  assert.match(validatePortfolioCheckpoint(packet).join('\n'), /unsafe lane/);
});
