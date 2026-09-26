import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync, statSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { parseArgs, scanFollowupInputs, buildFollowupPlan, buildHandoffFollowup } from './src/agent-tools/handoff-followup.mjs';

test('parseArgs accepts selectors, cadence, and custom days', () => {
  const opts = parseArgs(['--token', '7593', '--goal', 'service', '--recipient', 'builder', '--cadence', 'quick', '--days', '1,5,10', '--json']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.goal, 'service');
  assert.equal(opts.recipient, 'builder');
  assert.deepEqual(opts.days, [1, 5, 10]);
  assert.equal(opts.json, true);
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '1', '--cadence', 'hourly']), /--cadence/);
});

test('scanFollowupInputs finds token artifacts and marks missing inputs', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'normies-followup-data-'));
  const packetDir = path.join(dataDir, 'handoff-delivery-rooms', '2026-09-25-token-7593-handoff-agent');
  mkdirSync(packetDir, { recursive: true });
  writeFileSync(path.join(packetDir, 'handoff-delivery-room.json'), JSON.stringify({ ok: true }));

  const inputs = scanFollowupInputs('7593', dataDir, new Date('2026-09-25T12:00:00Z'));
  const delivery = inputs.find(c => c.kind === 'handoff-delivery-room');
  assert.equal(delivery.present, true);
  assert.equal(delivery.status, 'PRESENT');
  assert.ok(inputs.some(c => c.kind === 'owner-qa-room' && c.status === 'MISSING'));
});

test('buildFollowupPlan creates dated safe follow-up items', () => {
  const inputs = [
    { kind: 'handoff-delivery-room', label: 'Delivery room', present: true, path: '/tmp/delivery', ageDays: 0, status: 'PRESENT', repairCommand: 'repair delivery' },
    { kind: 'owner-qa-room', label: 'Owner Q&A room', present: false, path: null, ageDays: null, status: 'MISSING', repairCommand: 'repair qa' },
    { kind: 'progress-ledger', label: 'Progress ledger', present: false, path: null, ageDays: null, status: 'MISSING', repairCommand: 'repair progress' },
  ];
  const plan = buildFollowupPlan(
    { tokenId: '7593', name: 'Test Normie', agentId: '32811', operator: '0xabc' },
    inputs,
    { recipient: 'builder', goal: 'handoff', days: [1, 7] },
    new Date('2026-09-25T12:00:00Z')
  );
  assert.equal(plan.length, 2);
  assert.equal(plan[0].dueDate, '2026-09-26');
  assert.match(plan[0].recipientUpdateDraft, /REVIEW/);
  assert.ok(plan[0].safeCommands.includes('repair qa'));
});

test('buildHandoffFollowup writes markdown, html, json, csv, and commands', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'normies-followup-data-'));
  const outDir = mkdtempSync(path.join(tmpdir(), 'normies-followup-out-'));
  const deliveryDir = path.join(dataDir, 'handoff-delivery-rooms', '2026-09-25-token-7593-handoff-agent');
  const qaDir = path.join(dataDir, 'owner-qa-rooms', '2026-09-25-token-7593-handoff-builder-owner-qa-room');
  mkdirSync(deliveryDir, { recursive: true });
  mkdirSync(qaDir, { recursive: true });
  writeFileSync(path.join(deliveryDir, 'handoff-delivery-room.json'), JSON.stringify({ ok: true }));
  writeFileSync(path.join(qaDir, 'owner-qa-room.json'), JSON.stringify({ ok: true }));

  const packet = buildHandoffFollowup({
    agents: [{ tokenId: '7593', name: 'Test Normie', type: 'Human', agentId: '32811', operator: '0xabc', tagline: '' }],
    selector: 'token-7593',
    goal: 'handoff',
    recipient: 'builder',
    days: [1, 3],
    outDir,
    dataDir,
    now: new Date('2026-09-25T12:00:00Z'),
  });

  assert.equal(packet.summary.agentCount, 1);
  assert.equal(packet.summary.followupCount, 2);
  assert.ok(statSync(packet.outputs.markdown).isFile());
  assert.ok(statSync(packet.outputs.html).isFile());
  assert.ok(statSync(packet.outputs.csv).isFile());
  assert.ok(statSync(packet.outputs.commands).mode & 0o100);
  const markdown = readFileSync(packet.outputs.markdown, 'utf8');
  assert.match(markdown, /Follow-up calendar/);
  assert.doesNotMatch(markdown, /Receipt hash: pending/);
  assert.match(readFileSync(packet.outputs.csv, 'utf8'), /recipientUpdateDraft/);
});
