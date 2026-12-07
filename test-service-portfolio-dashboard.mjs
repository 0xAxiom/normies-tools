import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPortfolioDashboard, validatePortfolioDashboard } from './src/agent-tools/service-portfolio-dashboard.mjs';

function writePacket(root, dirName, fileName, body) {
  const dir = path.join(root, dirName);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, fileName), JSON.stringify(body));
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-dashboard-'));
  writePacket(root, 'review', 'portfolio-review.json', {
    schema: 'normies.servicePortfolioReview.v1', generatedAt: '2026-12-06T10:00:00.000Z',
    lanes: [
      { tokenId: '7593', status: 'BLOCK', nextVerb: 'repair', sources: [{ kind: 'risk', source: 'risk.json', sha256: 'a'.repeat(64) }] },
      { tokenId: '294', status: 'READY', nextVerb: 'handoff', sources: [] },
    ],
  });
  fs.writeFileSync(path.join(root, 'review', 'risk.json'), 'risk evidence');
  writePacket(root, 'alerts', 'portfolio-alerts.json', {
    schema: 'normies.servicePortfolioAlerts.v1', generatedAt: '2026-12-06T11:00:00.000Z',
    alerts: [{ tokenId: '7593', classification: 'REGRESSED', severity: 'HIGH', title: 'risk evidence changed', nextVerb: 'inspect' }],
  });
  return root;
}

test('builds a ranked operator dashboard from review and alert packets', () => {
  const packet = buildPortfolioDashboard({ root: fixture(), now: new Date('2026-12-06T12:00:00.000Z') });
  assert.equal(packet.schema, 'normies.servicePortfolioDashboard.v1');
  assert.equal(packet.summary.lanes, 2);
  assert.equal(packet.summary.highPriority, 1);
  assert.equal(packet.lanes[0].tokenId, '7593');
  assert.equal(packet.lanes[0].status, 'BLOCK');
  assert.equal(packet.lanes[0].alerts.length, 1);
  assert.deepEqual(validatePortfolioDashboard(packet), []);
});

test('fails closed when a portfolio review is missing', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-dashboard-empty-'));
  assert.throws(() => buildPortfolioDashboard({ root }), /portfolio review/);
});
