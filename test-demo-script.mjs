import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { buildDemoScript } from './src/agent-tools/demo-script.mjs';

test('buildDemoScript creates demo packet and flags unsafe evidence without treating boundaries as blocks', () => {
  const outDir = mkdtempSync(path.join(tmpdir(), 'normies-demo-script-'));
  const files = [
    'data/proof-packs/2026-09-23-token-7593/proof-pack.md',
    'data/launch-gates/2026-09-23-token-7593/launch-gate.md',
    'data/share-cards/2026-09-23-token-7593/share-card.md',
  ];
  const bodies = new Map([
    [files[0], 'Proof pack for Normie #7593. Evidence is local. Do not use private key material.'],
    [files[1], 'Launch gate for token 7593. Status REVIEW because owner intent is unknown.'],
    [files[2], 'Public copy for #7593. TODO replace owner quote before posting.'],
  ]);
  const packet = buildDemoScript({
    agents: [{ tokenId: '7593', name: 'Test Normie', type: 'Human', agentId: '333', registeredBy: '0xabc' }],
    selector: 'token-7593',
    audience: 'builder',
    minutes: 12,
    outDir,
    now: new Date('2026-09-23T16:00:00Z'),
    listFiles: () => files,
    readFile: rel => bodies.get(rel) || '',
    statFile: () => ({ mtimeMs: Date.parse('2026-09-23T15:00:00Z') }),
  });

  assert.equal(packet.summary.agentCount, 1);
  assert.equal(packet.summary.evidenceCount, 3);
  assert.equal(packet.sections[0].status.status, 'REVIEW');
  assert.equal(packet.sections[0].status.blocks, 0);
  assert.match(packet.sections[0].agenda[0].script, /No wallet, signing, funding/);
  assert.ok(packet.sections[0].commands.includes('node src/agent-tools/eval-pack.mjs --token 7593 --goal service'));
  assert.ok(packet.outputs.markdown.endsWith('demo-script.md'));
  assert.ok(statSync(packet.outputs.markdown).isFile());
});
