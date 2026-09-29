import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildCloseoutPacket, scanCloseoutRisks, buildAcceptanceChecklist } from './src/agent-tools/handoff-closeout.mjs';

test('scanCloseoutRisks separates hard stops from review warnings', () => {
  const findings = scanCloseoutRisks('TODO: paste private key, then use --live to post now.');
  assert.deepEqual(findings.map(f => f.id), ['secret-material', 'live-execution', 'public-post', 'placeholder']);
  assert.equal(findings.filter(f => f.severity === 'block').length, 3);
  assert.equal(findings.filter(f => f.severity === 'review').length, 1);
});

test('scanCloseoutRisks ignores explicit safety boundary prose', () => {
  const findings = scanCloseoutRisks('Forbidden actions include live posting, signing, funding, transfer, deploy, and broadcast. Do not use --live from this packet.');
  assert.deepEqual(findings, []);
});

test('buildAcceptanceChecklist names recipient, goal, identity, and live-action boundary', () => {
  const checklist = buildAcceptanceChecklist({
    goal: 'handoff',
    recipient: 'builder',
    agent: { name: 'Mine', tokenId: '7593' },
    artifacts: [],
    decision: 'READY',
  });
  assert.equal(checklist.some(item => item.includes('builder') && item.includes('handoff')), true);
  assert.equal(checklist.some(item => item.includes('Mine #7593')), true);
  assert.equal(checklist.some(item => item.includes('sign, fund, bond, post, deploy, transfer, or broadcast')), true);
});

test('buildCloseoutPacket writes closeout outputs and repair commands for missing evidence', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-closeout-'));
  const dataDir = path.join(tmp, 'data');
  fs.mkdirSync(path.join(dataDir, 'handoff-delivery-rooms', '2026-token-7593'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'handoff-delivery-rooms', '2026-token-7593', 'handoff-delivery-room.md'), 'Safe delivery packet for Mine.');
  fs.writeFileSync(path.join(dataDir, 'handoff-delivery-rooms', '2026-token-7593', 'handoff-delivery-room.json'), '{"status":"READY"}');
  fs.mkdirSync(path.join(dataDir, 'handoff-decision-digests', '2026-token-7593'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'handoff-decision-digests', '2026-token-7593', 'handoff-decision-digest.md'), 'Decision digest. TODO owner note.');

  const writes = new Map();
  const packet = buildCloseoutPacket({
    agents: [{ tokenId: '7593', name: 'Mine', type: 'Human', operator: '0xabc' }],
    selector: 'token-7593',
    goal: 'handoff',
    recipient: 'builder',
    outDir: path.join(tmp, 'closeouts'),
    dataDir,
    now: new Date('2026-09-29T15:00:00.000Z'),
    writeFile: (file, body) => writes.set(file, body),
  });

  assert.equal(packet.summary.review, 1);
  assert.equal(packet.rows[0].decision, 'REVIEW');
  assert.equal(packet.rows[0].missing.includes('recipient-war-room'), true);
  assert.equal(packet.rows[0].findings.some(f => f.id === 'placeholder'), true);
  assert.equal(packet.rows[0].repairCommands.some(cmd => cmd.includes('recipient-war-room.mjs --token 7593')), true);
  assert.ok(packet.outputs.markdown.endsWith('handoff-closeout.md'));
  assert.ok(writes.get(packet.outputs.json).includes('"kind": "normies-handoff-closeout"'));
  assert.ok(writes.get(packet.outputs.markdown).includes('Handoff closeout'));
  assert.ok(writes.get(packet.outputs.html).includes('Normies handoff closeout'));
  assert.ok(writes.get(packet.outputs.csv).includes('handoff-decision-digest'));
});
