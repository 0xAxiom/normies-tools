import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildBriefing, validateBriefing, writeBriefing } from './src/agent-tools/service-portfolio-briefing-room.mjs';

function packet(root, name, value) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, value.fileName);
  fs.writeFileSync(file, JSON.stringify(value.packet, null, 2) + '\n');
  return file;
}

test('builds a decision-led operator briefing from saved portfolio packets', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-briefing-'));
  packet(root, 'dashboard', { fileName: 'portfolio-dashboard.json', packet: {
    schema: 'normies.servicePortfolioDashboard.v1', generatedAt: '2026-12-12T01:00:00.000Z',
    status: 'REVIEW', localOnly: true, boundary: 'Offline portfolio dashboard only. No wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
    summary: { lanes: 2, blocked: 1, review: 1, ready: 0, highPriority: 2, alerts: 2 },
    lanes: [
      { tokenId: '7593', status: 'BLOCK', priority: 0, evidenceCount: 3, alerts: [{ severity: 'HIGH', title: 'missing receipt', nextVerb: 'inspect evidence' }], nextVerb: 'repair evidence for token 7593' },
      { tokenId: '294', status: 'REVIEW', priority: 1, evidenceCount: 4, alerts: [{ severity: 'MEDIUM', title: 'stale packet', nextVerb: 'rerun local check' }], nextVerb: 'review evidence for token 294' },
    ], nextVerbs: ['repair evidence for token 7593', 'inspect alerts for token 294']
  }});
  packet(root, 'attention', { fileName: 'attention-diff.json', packet: {
    schema: 'normies.servicePortfolioAttentionDiff.v1', generatedAt: '2026-12-12T01:05:00.000Z', localOnly: true,
    boundary: 'Offline local attention diff only. It describes evidence movement, not wallet, signer, facilitator, custody, spend authority, deployment, posting, or broadcast authority.',
    status: 'REVIEW', summary: { lanes: 2, attentionMoves: 1, changes: { ESCALATED: 1 } },
    changes: [{ tokenId: '7593', kind: 'ESCALATED', beforeStatus: 'READY', afterStatus: 'BLOCK', afterAction: 'repair evidence' }]
  }});
  const briefing = buildBriefing({ root, now: new Date('2026-12-12T01:10:00.000Z') });
  assert.equal(briefing.status, 'REVIEW');
  assert.equal(briefing.summary.decisions, 2);
  assert.equal(briefing.decisions[0].tokenId, '7593');
  assert.match(briefing.agenda[0].prompt, /blocking/i);
  assert.deepEqual(validateBriefing(briefing), []);
});

test('writes a briefing packet with portable views and verifier', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-briefing-write-'));
  packet(root, 'dashboard', { fileName: 'portfolio-dashboard.json', packet: {
    schema: 'normies.servicePortfolioDashboard.v1', generatedAt: '2026-12-12T01:00:00.000Z', status: 'READY', localOnly: true,
    boundary: 'Offline portfolio dashboard only. No wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
    summary: { lanes: 0, blocked: 0, review: 0, ready: 0, highPriority: 0, alerts: 0 }, lanes: [], nextVerbs: []
  }});
  const briefing = buildBriefing({ root, now: new Date('2026-12-12T01:10:00.000Z') });
  const out = writeBriefing(briefing, path.join(root, 'out'));
  for (const file of ['portfolio-briefing.json', 'portfolio-briefing.md', 'portfolio-briefing.csv', 'index.html', 'verify-portfolio-briefing.sh']) assert.equal(fs.existsSync(path.join(out, file)), true, file);
});