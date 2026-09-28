import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { parseArgs, scanBriefingLanes, buildRecipientBriefingMatrix } from './src/agent-tools/recipient-briefing-matrix.mjs';

test('parseArgs accepts one safe selector and rejects ambiguous or unsafe inputs', () => {
  const opts = parseArgs(['--token', '7593', '--goal', 'service', '--recipient', 'builder', '--json']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.goal, 'service');
  assert.equal(opts.recipient, 'builder');
  assert.equal(opts.json, true);
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '1', '--goal', 'moon']), /--goal/);
});

test('scanBriefingLanes finds latest packet directories and emits repair commands', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'normies-briefing-data-'));
  const contractDir = path.join(dataDir, 'handoff-contracts', '2026-09-28-token-7593-handoff-builder-contract');
  mkdirSync(contractDir, { recursive: true });
  writeFileSync(path.join(contractDir, 'handoff-contract.json'), JSON.stringify({ kind: 'contract', status: 'READY', clauses: 5 }));
  writeFileSync(path.join(contractDir, 'index.html'), '<h1>Contract</h1>');

  const lanes = scanBriefingLanes('7593', dataDir);
  const contract = lanes.find(l => l.kind === 'handoff-contract');
  const delivery = lanes.find(l => l.kind === 'handoff-delivery-room');
  assert.equal(contract.status, 'PRESENT');
  assert.equal(contract.decision, 'READY');
  assert.match(contract.digest, /^[a-f0-9]{64}$/);
  assert.equal(delivery.status, 'MISSING');
  assert.equal(delivery.decision, 'REPAIR');
  assert.match(delivery.nextCommand, /handoff-delivery-room\.mjs --token 7593/);
});

test('scanBriefingLanes marks review-shaped packets for recipient review', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'normies-briefing-data-'));
  const digestDir = path.join(dataDir, 'handoff-decision-digests', '2026-09-28-token-7593-handoff-builder-digest');
  mkdirSync(digestDir, { recursive: true });
  writeFileSync(path.join(digestDir, 'handoff-decision-digest.json'), JSON.stringify({ kind: 'digest', decision: 'REVIEW', missing: ['evidence-locker'] }));
  const lanes = scanBriefingLanes('7593', dataDir);
  assert.equal(lanes.find(l => l.kind === 'handoff-decision-digest').decision, 'REVIEW');
});

test('buildRecipientBriefingMatrix writes matrix, agenda, csv, html, and safe commands', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'normies-briefing-data-'));
  const outDir = mkdtempSync(path.join(tmpdir(), 'normies-briefing-out-'));
  for (const [dir, file, payload] of [
    ['handoff-contracts', 'handoff-contract.json', { kind: 'contract', status: 'READY' }],
    ['handoff-delivery-rooms', 'handoff-delivery-room.json', { kind: 'delivery', status: 'READY' }],
    ['acceptance-labs', 'acceptance-lab.json', { kind: 'lab', status: 'READY' }],
    ['handoff-meeting-packs', 'handoff-meeting-pack.json', { kind: 'meeting', status: 'READY' }],
  ]) {
    const packetDir = path.join(dataDir, dir, '2026-09-28-token-7593-handoff-builder');
    mkdirSync(packetDir, { recursive: true });
    writeFileSync(path.join(packetDir, file), JSON.stringify(payload));
    writeFileSync(path.join(packetDir, 'index.html'), '<h1>packet</h1>');
  }
  const packet = buildRecipientBriefingMatrix({
    agents: [{ tokenId: '7593', name: 'Test Normie', type: 'Human', agentId: '32811', operator: '0xabc', tagline: '' }],
    selector: 'token-7593',
    goal: 'handoff',
    recipient: 'builder',
    outDir,
    dataDir,
    now: new Date('2026-09-28T12:00:00Z'),
  });
  assert.equal(packet.summary.agentCount, 1);
  assert.equal(packet.summary.ready, 1);
  assert.ok(statSync(packet.outputs.markdown).isFile());
  assert.match(readFileSync(packet.outputs.markdown, 'utf8'), /Recipient briefing matrix/);
  assert.match(readFileSync(packet.outputs.agenda, 'utf8'), /recipient ACCEPT/);
  assert.doesNotMatch(readFileSync(packet.outputs.commands, 'utf8'), /--live|--send|PRIVATE_KEY/);
  assert.match(readFileSync(packet.outputs.csv, 'utf8'), /handoff-contract/);
});
