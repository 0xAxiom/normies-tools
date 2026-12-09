import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPortfolioTriage, validatePortfolioTriage } from './src/agent-tools/service-portfolio-triage.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-portfolio-triage-'));
  const dir = path.join(root, 'center');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'command-center.json'), JSON.stringify({
    schema: 'normies.servicePortfolioCommandCenter.v1',
    generatedAt: '2026-12-08T18:00:00.000Z',
    status: 'HOLD',
    summary: { lanes: 3, actions: 2, hold: 1, open: 1, closed: 1 },
    source: { checkpoint: { file: 'data/checkpoint.json', generatedAt: '2026-12-08T17:30:00.000Z', sha256: 'b'.repeat(64) } },
    actions: [
      { rank: 1, tokenId: '7593', state: 'HOLD', priority: 'P0', route: 'owner-review', alerts: 3, evidenceCount: 2, nextVerb: 'inspect evidence', ownerQuestion: 'What evidence is missing?' },
      { rank: 2, tokenId: '294', state: 'OPEN', priority: 'P1', route: 'operator-review', alerts: 1, evidenceCount: 6, nextVerb: 'rerun verifier', ownerQuestion: 'Which verifier confirms handoff?' }
    ],
    safeCommands: ['node src/agent-tools/service-portfolio-checkpoint.mjs --help'],
    boundary: 'Offline local command center only. Not wallet, signer, deployment, posting, or broadcast authority.',
    localOnly: true
  }));
  return root;
}

test('builds an owner-assigned triage board with acceptance checks', () => {
  const packet = buildPortfolioTriage({ root: fixture(), now: new Date('2026-12-08T19:00:00.000Z'), owner: 'melted' });
  assert.equal(packet.schema, 'normies.servicePortfolioTriage.v1');
  assert.equal(packet.summary.tickets, 2);
  assert.equal(packet.tickets[0].tokenId, '7593');
  assert.equal(packet.tickets[0].severity, 'P0');
  assert.match(packet.tickets[0].acceptance, /verifier|evidence/i);
  assert.deepEqual(validatePortfolioTriage(packet), []);
});

test('fails closed on unsafe triage commands', () => {
  const packet = {
    schema: 'normies.servicePortfolioTriage.v1', localOnly: true,
    boundary: 'Offline only. Not live authority.', source: { commandCenter: { sha256: 'a'.repeat(64) } },
    tickets: [{ tokenId: '1', severity: 'P0', owner: 'x', safeCommand: 'cast send now', acceptance: 'check' }],
    summary: { tickets: 1 }
  };
  assert.match(validatePortfolioTriage(packet).join('\n'), /unsafe ticket/);
});
