import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync, statSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { parseArgs, scanUpdateInputs, buildUpdateDraft, buildRecipientUpdateRoom } from './src/agent-tools/recipient-update-room.mjs';

test('parseArgs accepts selectors, recipient, tone, and rejects unsafe shapes', () => {
  const opts = parseArgs(['--token', '7593', '--goal', 'service', '--recipient', 'builder', '--tone', 'technical', '--json']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.goal, 'service');
  assert.equal(opts.recipient, 'builder');
  assert.equal(opts.tone, 'technical');
  assert.equal(opts.json, true);
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '1', '--tone', 'loud']), /--tone/);
});

test('scanUpdateInputs finds token artifacts and summarizes receipt hashes', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'normies-update-data-'));
  const packetDir = path.join(dataDir, 'handoff-followups', '2026-09-26-token-7593-handoff-builder-followup');
  mkdirSync(packetDir, { recursive: true });
  writeFileSync(path.join(packetDir, 'handoff-followup.json'), JSON.stringify({ kind: 'normies-handoff-followup', summary: { followupCount: 3 }, receiptHash: 'abcdef1234567890' }));

  const inputs = scanUpdateInputs('7593', dataDir, new Date('2026-09-26T12:00:00Z'));
  const followup = inputs.find(c => c.kind === 'handoff-followup');
  assert.equal(followup.present, true);
  assert.equal(followup.status, 'PRESENT');
  assert.ok(followup.summary.some(line => line.includes('receiptHash: abcdef123456')));
  assert.ok(inputs.some(c => c.kind === 'owner-qa-room' && c.status === 'MISSING'));
});

test('buildUpdateDraft creates safe recipient-facing status text', () => {
  const inputs = [
    { kind: 'handoff-followup', status: 'PRESENT' },
    { kind: 'owner-qa-room', status: 'MISSING' },
    { kind: 'evidence-locker', status: 'MISSING' },
  ];
  const draft = buildUpdateDraft(
    { tokenId: '7593', name: 'Test Normie' },
    inputs,
    { recipient: 'builder', goal: 'handoff', tone: 'concise' }
  );
  assert.match(draft, /BLOCK/);
  assert.match(draft, /Before live action/);
  assert.doesNotMatch(draft, /sign now|post now|fund now/i);
});

test('buildRecipientUpdateRoom writes markdown, html, json, csv, and executable commands', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'normies-update-data-'));
  const outDir = mkdtempSync(path.join(tmpdir(), 'normies-update-out-'));
  const followupDir = path.join(dataDir, 'handoff-followups', '2026-09-26-token-7593-handoff-builder-followup');
  const qaDir = path.join(dataDir, 'owner-qa-rooms', '2026-09-26-token-7593-handoff-builder-owner-qa-room');
  const lockerDir = path.join(dataDir, 'evidence-lockers', '2026-09-26-token-7593-handoff-evidence-locker');
  mkdirSync(followupDir, { recursive: true });
  mkdirSync(qaDir, { recursive: true });
  mkdirSync(lockerDir, { recursive: true });
  writeFileSync(path.join(followupDir, 'handoff-followup.json'), JSON.stringify({ kind: 'followup', summary: { followupCount: 2 } }));
  writeFileSync(path.join(qaDir, 'owner-qa-room.json'), JSON.stringify({ kind: 'qa', summary: { questions: 4 } }));
  writeFileSync(path.join(lockerDir, 'evidence-locker.json'), JSON.stringify({ kind: 'locker', receiptHash: '1234567890abcdef' }));

  const packet = buildRecipientUpdateRoom({
    agents: [{ tokenId: '7593', name: 'Test Normie', type: 'Human', agentId: '32811', operator: '0xabc', tagline: '' }],
    selector: 'token-7593',
    goal: 'handoff',
    recipient: 'builder',
    tone: 'warm',
    outDir,
    dataDir,
    now: new Date('2026-09-26T12:00:00Z'),
  });

  assert.equal(packet.summary.agentCount, 1);
  assert.equal(packet.summary.updateDrafts, 1);
  assert.ok(statSync(packet.outputs.markdown).isFile());
  assert.ok(statSync(packet.outputs.html).isFile());
  assert.ok(statSync(packet.outputs.csv).isFile());
  assert.ok(statSync(packet.outputs.commands).mode & 0o100);
  const markdown = readFileSync(packet.outputs.markdown, 'utf8');
  assert.match(markdown, /Recipient update room/);
  assert.doesNotMatch(markdown, /Receipt hash: pending/);
  assert.match(readFileSync(packet.outputs.csv, 'utf8'), /updateDraft/);
});
