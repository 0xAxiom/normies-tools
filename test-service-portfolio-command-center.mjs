import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPortfolioCommandCenter, validatePortfolioCommandCenter } from './src/agent-tools/service-portfolio-command-center.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-command-center-'));
  const dir = path.join(root, 'checkpoint');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'portfolio-checkpoint.json'), JSON.stringify({
    schema: 'normies.servicePortfolioCheckpoint.v1',
    generatedAt: '2026-12-08T16:30:00.000Z',
    status: 'HOLD',
    summary: { lanes: 3, hold: 1, open: 1, closed: 1, ownerReview: 1 },
    source: { dashboard: { file: 'data/dashboard/portfolio-dashboard.json', generatedAt: '2026-12-08T16:00:00.000Z', sha256: 'a'.repeat(64) } },
    lanes: [
      { tokenId: '7593', status: 'BLOCK', state: 'HOLD', route: 'owner-review', reason: 'lane is blocked', nextVerb: 'inspect evidence', alerts: 2, evidenceCount: 3 },
      { tokenId: '294', status: 'REVIEW', state: 'OPEN', route: 'operator-review', reason: 'review lane evidence', nextVerb: 'rerun verifier', alerts: 1, evidenceCount: 5 },
      { tokenId: '3837', status: 'READY', state: 'CLOSED', route: 'ready-handoff', reason: 'evidence is ready for handoff', nextVerb: 'handoff ready evidence', alerts: 0, evidenceCount: 8 }
    ],
    nextVerbs: ['owner-review: inspect evidence for token 7593', 'operator-review: rerun verifier for token 294'],
    boundary: 'Offline portfolio checkpoint only. No wallet, signer, facilitator, custody, spend authority, deployment, posting, or broadcast authority.',
    localOnly: true
  }));
  return root;
}

test('builds a ranked command center with owner questions and safe local commands', () => {
  const packet = buildPortfolioCommandCenter({ root: fixture(), now: new Date('2026-12-08T17:00:00.000Z') });
  assert.equal(packet.schema, 'normies.servicePortfolioCommandCenter.v1');
  assert.equal(packet.status, 'HOLD');
  assert.equal(packet.summary.actions, 2);
  assert.equal(packet.actions[0].tokenId, '7593');
  assert.match(packet.actions[0].ownerQuestion, /evidence/);
  assert.match(packet.safeCommands[0], /service-portfolio-checkpoint/);
  assert.deepEqual(validatePortfolioCommandCenter(packet), []);
});

test('fails closed on unsafe command-center content', () => {
  const packet = {
    schema: 'normies.servicePortfolioCommandCenter.v1',
    localOnly: true,
    boundary: 'Offline only. No wallet authority.',
    source: { checkpoint: { sha256: 'a'.repeat(64) } },
    actions: [{ tokenId: '1', state: 'HOLD', route: 'owner-review', nextVerb: 'cast send now', ownerQuestion: 'evidence?', priority: 1 }],
    safeCommands: [],
  };
  assert.match(validatePortfolioCommandCenter(packet).join('\n'), /unsafe action/);
});
