import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildBriefcase, buildRecipientChecklist, scanBriefcaseRisks, stageArtifact } from './src/agent-tools/handoff-briefcase.mjs';

test('scanBriefcaseRisks blocks active live instructions but ignores safety boundary prose', () => {
  const blocked = scanBriefcaseRisks('TODO: paste private key, then use --live and publish now.');
  assert.deepEqual(blocked.map(f => f.id), ['secret-material', 'live-execution', 'public-post', 'placeholder']);
  assert.equal(blocked.filter(f => f.severity === 'block').length, 3);

  const boundary = scanBriefcaseRisks('Forbidden actions include live posting, signing, funding, transfer, deploy, and broadcast. Do not use --live from this briefcase.');
  assert.deepEqual(boundary, []);
});

test('stageArtifact copies only supported text artifacts and hashes them', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-briefcase-stage-'));
  const src = path.join(tmp, 'src');
  const dest = path.join(tmp, 'dest');
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, 'packet.md'), '# Packet\n');
  fs.writeFileSync(path.join(src, 'data.json'), '{"ok":true}\n');
  fs.writeFileSync(path.join(src, 'image.png'), 'not really an image');

  const staged = stageArtifact({ artifactDir: src, tokenId: '7593', kind: 'sample-kind', destRoot: dest });
  assert.equal(staged.files.length, 2);
  assert.deepEqual(staged.files.map(f => f.path).sort(), [
    'artifacts/token-7593/sample-kind/data.json',
    'artifacts/token-7593/sample-kind/packet.md',
  ]);
  assert.equal(fs.existsSync(path.join(dest, 'artifacts/token-7593/sample-kind/packet.md')), true);
  assert.equal(staged.files.every(f => /^[a-f0-9]{64}$/.test(f.sha256)), true);
});

test('buildRecipientChecklist names the verify step and live-action boundary', () => {
  const checklist = buildRecipientChecklist({
    agent: { name: 'Mine', tokenId: '7593' },
    goal: 'handoff',
    recipient: 'builder',
    decision: 'READY',
    artifacts: [{ status: 'PRESENT' }, { status: 'PRESENT' }],
  });
  assert.equal(checklist.some(item => item.includes('Mine #7593') && item.includes('builder')), true);
  assert.equal(checklist.some(item => item.includes('./verify-briefcase.sh')), true);
  assert.equal(checklist.some(item => item.includes('sign, fund, bond, post, deploy, transfer, claim, swap, or broadcast')), true);
});

test('buildBriefcase writes a portable bundle with manifest, verify script, and repair queue', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-briefcase-'));
  const dataDir = path.join(tmp, 'data');
  const closeout = path.join(dataDir, 'handoff-closeouts', '2026-token-7593-handoff-builder-closeout');
  const delivery = path.join(dataDir, 'handoff-delivery-rooms', '2026-token-7593');
  fs.mkdirSync(closeout, { recursive: true });
  fs.mkdirSync(delivery, { recursive: true });
  fs.writeFileSync(path.join(closeout, 'handoff-closeout.md'), 'Closeout packet for Mine.');
  fs.writeFileSync(path.join(closeout, 'handoff-closeout.json'), '{"decision":"READY"}\n');
  fs.writeFileSync(path.join(delivery, 'handoff-delivery-room.md'), 'Delivery room. TODO owner note.');

  const packet = buildBriefcase({
    agents: [{ tokenId: '7593', name: 'Mine', type: 'Human', operator: '0xabc' }],
    selector: 'token-7593',
    goal: 'handoff',
    recipient: 'builder',
    outDir: path.join(tmp, 'briefcases'),
    dataDir,
    now: new Date('2026-09-29T17:00:00.000Z'),
  });

  assert.equal(packet.summary.review, 1);
  assert.equal(packet.rows[0].decision, 'REVIEW');
  assert.equal(packet.rows[0].missing.includes('recipient-war-room'), true);
  assert.equal(packet.rows[0].findings.some(f => f.id === 'placeholder'), true);
  assert.ok(packet.outputs.openMe.endsWith('OPEN_ME.md'));
  assert.equal(fs.existsSync(packet.outputs.manifest), true);
  assert.equal(fs.existsSync(packet.outputs.verify), true);
  assert.equal(fs.existsSync(path.join(path.dirname(packet.outputs.openMe), 'artifacts/token-7593/handoff-closeout/handoff-closeout.md')), true);
  const openMe = fs.readFileSync(packet.outputs.openMe, 'utf8');
  assert.match(openMe, /Normies handoff briefcase/);
  assert.match(openMe, /verify-briefcase/);
});
