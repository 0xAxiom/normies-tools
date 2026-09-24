import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtempSync, statSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { buildRoom, scanSafety, missingRequired, statusFor } from './src/agent-tools/handoff-delivery-room.mjs';

test('scanSafety honors explicit dry-run boundaries', () => {
  const findings = scanSafety('Do not use private key material. Keep --live outside this room.\nTODO replace recipient note.');
  assert.equal(findings.filter(f => f.severity === 'block').length, 0);
  assert.equal(findings.filter(f => f.id === 'placeholder').length, 1);
});

test('missingRequired and statusFor distinguish READY, REVIEW, and BLOCK', () => {
  const files = [
    { kind: 'agent brief', findings: [] },
    { kind: 'proof pack', findings: [] },
    { kind: 'handoff contract', findings: [] },
    { kind: 'evidence locker', findings: [] },
  ];
  assert.deepEqual(missingRequired(files), []);
  assert.equal(statusFor(files, []), 'READY');
  assert.equal(statusFor(files.slice(0, 2), ['handoff contract']), 'REVIEW');
  assert.equal(statusFor([{ kind: 'agent brief', findings: [{ severity: 'block', id: 'live-execution' }] }], []), 'BLOCK');
});

test('buildRoom creates a delivery room with manifest, checklist, and commands', () => {
  const outDir = mkdtempSync(path.join(tmpdir(), 'normies-handoff-delivery-room-'));
  const files = [
    'data/agent-briefs/2026-09-24-token-7593/agent-brief.md',
    'data/proof-packs/2026-09-24-token-7593/proof-pack.md',
    'data/handoff-contracts/2026-09-24-token-7593/handoff-contract.md',
    'data/evidence-lockers/2026-09-24-token-7593/evidence-locker.md',
  ];
  const bodies = new Map([
    [files[0], 'Agent brief for Normie #7593 with safe local prompts.'],
    [files[1], 'Proof pack for token 7593. Do not use wallet.env.'],
    [files[2], 'Handoff contract for #7593. Allowed verbs are read, verify, repair.'],
    [files[3], 'Evidence locker for Normie 7593 with hashes.'],
  ]);
  const packet = buildRoom({
    agents: [{ tokenId: '7593', name: 'Test Normie', type: 'Human', agentId: '333', operator: '0xabc', tagline: 'local handoff test' }],
    selector: 'token-7593',
    recipient: 'agent',
    goal: 'handoff',
    outDir,
    now: new Date('2026-09-24T16:00:00Z'),
    listFiles: () => files,
    readFile: rel => bodies.get(rel) || '',
    statFile: () => ({ mtimeMs: Date.parse('2026-09-24T15:00:00Z') }),
  });

  assert.equal(packet.summary.agentCount, 1);
  assert.equal(packet.rooms[0].status, 'READY');
  assert.equal(packet.rooms[0].manifest.length, 4);
  assert.ok(packet.rooms[0].commands.some(c => c.includes('handoff-delivery-room.mjs --token 7593')));
  assert.ok(statSync(packet.outputs.html).isFile());
  assert.match(readFileSync(packet.outputs.markdown, 'utf8'), /Acceptance protocol/);
});
