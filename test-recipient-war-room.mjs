import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { parseArgs, scanRecipientPackets, buildRecipientWarRoom } from './src/agent-tools/recipient-war-room.mjs';

test('parseArgs accepts one selector and rejects unsafe or ambiguous inputs', () => {
  const opts = parseArgs(['--token', '7593', '--goal', 'handoff', '--recipient', 'builder', '--mode', 'briefing', '--json']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.goal, 'handoff');
  assert.equal(opts.recipient, 'builder');
  assert.equal(opts.mode, 'briefing');
  assert.equal(opts.json, true);
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '1', '--mode', 'live']), /--mode/);
});

test('scanRecipientPackets finds latest packet directories and missing repair commands', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'normies-war-data-'));
  const deliveryDir = path.join(dataDir, 'handoff-delivery-rooms', '2026-09-29-token-7593-delivery');
  mkdirSync(deliveryDir, { recursive: true });
  writeFileSync(path.join(deliveryDir, 'handoff-delivery-room.json'), JSON.stringify({ kind: 'delivery', status: 'READY', evidence: ['hash'] }));
  writeFileSync(path.join(deliveryDir, 'index.html'), '<h1>Delivery</h1>');

  const packets = scanRecipientPackets('7593', dataDir);
  const delivery = packets.find(p => p.key === 'delivery-room');
  const scorecard = packets.find(p => p.key === 'scorecard');
  assert.equal(delivery.status, 'PRESENT');
  assert.equal(delivery.decision, 'READY');
  assert.match(delivery.digest, /^[a-f0-9]{64}$/);
  assert.equal(scorecard.status, 'MISSING');
  assert.equal(scorecard.decision, 'REPAIR');
  assert.match(scorecard.nextCommand, /handoff-scorecard\.mjs --token 7593/);
});

test('scanRecipientPackets marks block-shaped packet content as BLOCK', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'normies-war-data-'));
  const lockerDir = path.join(dataDir, 'evidence-lockers', '2026-09-29-token-7593-locker');
  mkdirSync(lockerDir, { recursive: true });
  writeFileSync(path.join(lockerDir, 'evidence-locker.json'), JSON.stringify({ kind: 'locker', finding: 'BLOCK until missing proof is repaired' }));
  const packets = scanRecipientPackets('7593', dataDir);
  assert.equal(packets.find(p => p.key === 'evidence-locker').decision, 'BLOCK');
});

test('buildRecipientWarRoom writes review room, evidence csv, update draft, and safe commands', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'normies-war-data-'));
  const outDir = mkdtempSync(path.join(tmpdir(), 'normies-war-out-'));
  for (const [dir, file, payload] of [
    ['handoff-delivery-rooms', 'handoff-delivery-room.json', { kind: 'delivery', status: 'READY' }],
    ['handoff-decision-digests', 'handoff-decision-digest.json', { kind: 'digest', status: 'READY' }],
    ['recipient-briefing-matrices', 'recipient-briefing-matrix.json', { kind: 'matrix', status: 'READY' }],
    ['handoff-delta-briefs', 'handoff-delta-brief.json', { kind: 'delta', status: 'READY' }],
    ['recipient-update-rooms', 'recipient-update-room.json', { kind: 'update', status: 'READY' }],
  ]) {
    const packetDir = path.join(dataDir, dir, '2026-09-29-token-7593-handoff-builder');
    mkdirSync(packetDir, { recursive: true });
    writeFileSync(path.join(packetDir, file), JSON.stringify(payload));
    writeFileSync(path.join(packetDir, 'index.html'), '<h1>packet</h1>');
  }
  const packet = buildRecipientWarRoom({
    agents: [{ tokenId: '7593', name: 'Test Normie', type: 'Human', agentId: '32811', operator: '0xabc', tagline: '' }],
    selector: 'token-7593',
    goal: 'handoff',
    recipient: 'builder',
    mode: 'acceptance',
    outDir,
    dataDir,
    now: new Date('2026-09-29T12:00:00Z'),
  });
  assert.equal(packet.summary.agentCount, 1);
  assert.equal(packet.summary.review, 1);
  assert.match(packet.receiptHash, /^[a-f0-9]{64}$/);
  assert.ok(statSync(packet.outputs.markdown).isFile());
  assert.match(readFileSync(packet.outputs.markdown, 'utf8'), /Recipient war room/);
  assert.match(readFileSync(packet.outputs.update, 'utf8'), /Coverage is 5\/9/);
  assert.match(readFileSync(packet.outputs.csv, 'utf8'), /delivery-room/);
  assert.doesNotMatch(readFileSync(packet.outputs.commands, 'utf8'), /--live|--send|PRIVATE_KEY|wallet\.env/);
});
