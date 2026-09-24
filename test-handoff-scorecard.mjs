import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { buildPacket, scanSafety } from './src/agent-tools/handoff-scorecard.mjs';

test('scanSafety treats explicit safety boundaries as non-blocking context', () => {
  const findings = scanSafety('Do not use private key material. Keep --live outside this handoff.\nTODO replace owner quote.');
  assert.equal(findings.filter(f => f.severity === 'block').length, 0);
  assert.equal(findings.filter(f => f.id === 'placeholder').length, 1);
});

test('buildPacket creates recipient scorecard with receipts, gaps, and safe commands', () => {
  const outDir = mkdtempSync(path.join(tmpdir(), 'normies-handoff-scorecard-'));
  const files = [
    'data/agent-briefs/2026-09-23-token-7593/agent-brief.md',
    'data/proof-packs/2026-09-23-token-7593/proof-pack.md',
    'data/handoff-contracts/2026-09-23-token-7593/handoff-contract.md',
    'data/acceptance-labs/2026-09-23-token-7593/acceptance-lab.md',
  ];
  const bodies = new Map([
    [files[0], 'Agent brief for Normie #7593 with safe local prompts.'],
    [files[1], 'Proof pack for token 7593. Evidence is local. Do not use wallet.env.'],
    [files[2], 'Handoff contract for #7593. Allowed verbs are read, verify, repair. Forbidden live actions stay blocked.'],
    [files[3], 'Acceptance lab for Normie 7593. TODO add owner quote before sharing.'],
  ]);
  const packet = buildPacket({
    agents: [{ tokenId: '7593', name: 'Test Normie', type: 'Human', agentId: '333', operator: '0xabc' }],
    selector: 'token-7593',
    recipient: 'agent',
    outDir,
    now: new Date('2026-09-23T18:00:00Z'),
    listFiles: () => files,
    readFile: rel => bodies.get(rel) || '',
    statFile: () => ({ mtimeMs: Date.parse('2026-09-23T17:00:00Z') }),
  });

  assert.equal(packet.summary.agentCount, 1);
  assert.equal(packet.scorecards[0].blocks.length, 0);
  assert.equal(packet.scorecards[0].warnings.length, 1);
  assert.ok(packet.scorecards[0].missing.some(m => m.kind === 'evidence-locker'));
  assert.ok(packet.scorecards[0].commands.includes('node src/agent-tools/evidence-locker.mjs --token 7593 --goal handoff'));
  assert.ok(packet.outputs.markdown.endsWith('handoff-scorecard.md'));
  assert.ok(statSync(packet.outputs.commands).isFile());
});
