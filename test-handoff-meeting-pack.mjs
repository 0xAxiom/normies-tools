import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync, statSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { parseArgs, scanMeetingEvidence, classifyMeeting, buildAgenda, buildMeetingPack } from './src/agent-tools/handoff-meeting-pack.mjs';

test('parseArgs accepts meeting options and rejects unsafe selector shapes', () => {
  const opts = parseArgs(['--token', '7593', '--goal', 'service', '--recipient', 'builder', '--format', 'async', '--minutes', '20', '--json']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.goal, 'service');
  assert.equal(opts.recipient, 'builder');
  assert.equal(opts.format, 'async');
  assert.equal(opts.minutes, 20);
  assert.equal(opts.json, true);
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '1', '--format', 'broadcast']), /--format/);
});

test('scanMeetingEvidence finds local packets and summarizes receipt hashes', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'normies-meeting-data-'));
  const deliveryDir = path.join(dataDir, 'handoff-delivery-rooms', '2026-09-26-token-7593-handoff-builder-delivery');
  mkdirSync(deliveryDir, { recursive: true });
  writeFileSync(path.join(deliveryDir, 'handoff-delivery-room.json'), JSON.stringify({ kind: 'delivery', summary: { status: 'READY' }, receiptHash: 'abcdef1234567890' }));

  const evidence = scanMeetingEvidence('7593', dataDir, new Date('2026-09-26T12:00:00Z'));
  const delivery = evidence.find(e => e.kind === 'handoff-delivery-room');
  assert.equal(delivery.status, 'PRESENT');
  assert.ok(delivery.summary.some(line => line.includes('receiptHash: abcdef123456')));
  assert.ok(evidence.some(e => e.kind === 'acceptance-lab' && e.status === 'MISSING'));
});

test('classifyMeeting and buildAgenda keep live action outside the packet', () => {
  const evidence = [
    { kind: 'handoff-delivery-room', status: 'PRESENT' },
    { kind: 'handoff-contract', status: 'MISSING' },
    { kind: 'acceptance-lab', status: 'MISSING' },
  ];
  const meeting = classifyMeeting(evidence);
  assert.equal(meeting.status, 'BLOCK');
  const agenda = buildAgenda({ tokenId: '7593', name: 'Test Normie' }, meeting, { goal: 'handoff', recipient: 'builder', minutes: 15 });
  const joined = agenda.map(a => a.prompt).join(' ');
  assert.match(joined, /Do not proceed to live action/);
  assert.doesNotMatch(joined, /sign now|post now|fund now/i);
});

test('buildMeetingPack writes markdown, html, json, csv, decisions, and commands', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'normies-meeting-data-'));
  const outDir = mkdtempSync(path.join(tmpdir(), 'normies-meeting-out-'));
  for (const [dir, file, payload] of [
    ['handoff-delivery-rooms', 'handoff-delivery-room.json', { kind: 'delivery', summary: { ready: true } }],
    ['handoff-contracts', 'handoff-contract.json', { kind: 'contract', receiptHash: '1234567890abcdef' }],
    ['acceptance-labs', 'acceptance-lab.json', { kind: 'acceptance', summary: { cases: 4 } }],
  ]) {
    const packetDir = path.join(dataDir, dir, '2026-09-26-token-7593-handoff-builder');
    mkdirSync(packetDir, { recursive: true });
    writeFileSync(path.join(packetDir, file), JSON.stringify(payload));
  }

  const packet = buildMeetingPack({
    agents: [{ tokenId: '7593', name: 'Test Normie', type: 'Human', agentId: '32811', operator: '0xabc', tagline: '' }],
    selector: 'token-7593',
    goal: 'handoff',
    recipient: 'builder',
    format: 'live',
    minutes: 15,
    outDir,
    dataDir,
    now: new Date('2026-09-26T12:00:00Z'),
  });

  assert.equal(packet.summary.agentCount, 1);
  assert.equal(packet.summary.readyAgents, 1);
  assert.ok(statSync(packet.outputs.markdown).isFile());
  assert.ok(statSync(packet.outputs.html).isFile());
  assert.ok(statSync(packet.outputs.csv).isFile());
  assert.ok(statSync(packet.outputs.decisions).isFile());
  assert.ok(statSync(packet.outputs.commands).mode & 0o100);
  const markdown = readFileSync(packet.outputs.markdown, 'utf8');
  assert.match(markdown, /Handoff meeting pack/);
  assert.match(markdown, /Receipt hash:/);
  assert.doesNotMatch(markdown, /Receipt hash: pending/);
  assert.match(readFileSync(packet.outputs.csv, 'utf8'), /safe-command-center|handoff-scorecard/);
});
