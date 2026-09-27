import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync, statSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { parseArgs, scanDecisionArtifacts, classifyDecision, buildDecisionDigest } from './src/agent-tools/handoff-decision-digest.mjs';

test('parseArgs accepts digest selectors and rejects unsafe shapes', () => {
  const opts = parseArgs(['--token', '7593', '--goal', 'service', '--recipient', 'builder', '--json']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.goal, 'service');
  assert.equal(opts.recipient, 'builder');
  assert.equal(opts.json, true);
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '1', '--goal', 'live-post']), /--goal/);
});

test('scanDecisionArtifacts finds present packets and hashes JSON receipts', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'normies-digest-data-'));
  const deliveryDir = path.join(dataDir, 'handoff-delivery-rooms', '2026-09-27-token-7593-handoff-builder-delivery');
  mkdirSync(deliveryDir, { recursive: true });
  writeFileSync(path.join(deliveryDir, 'handoff-delivery-room.json'), JSON.stringify({ kind: 'delivery', summary: { status: 'READY' }, receiptHash: 'abcdef1234567890' }));

  const artifacts = scanDecisionArtifacts('7593', dataDir, new Date('2026-09-27T12:00:00Z'));
  const delivery = artifacts.find(a => a.kind === 'handoff-delivery-room');
  assert.equal(delivery.status, 'PRESENT');
  assert.match(delivery.fileHash, /^[a-f0-9]{64}$/);
  assert.ok(delivery.summary.some(line => line.includes('receipt=abcdef123456')));
  assert.ok(artifacts.some(a => a.kind === 'acceptance-lab' && a.status === 'MISSING'));
});

test('classifyDecision fails closed when required handoff evidence is absent', () => {
  const artifacts = [
    { kind: 'handoff-delivery-room', required: true, status: 'PRESENT' },
    { kind: 'handoff-contract', required: true, status: 'MISSING' },
    { kind: 'acceptance-lab', required: true, status: 'MISSING' },
    { kind: 'evidence-locker', required: false, status: 'MISSING' },
  ];
  const decision = classifyDecision(artifacts);
  assert.equal(decision.status, 'BLOCK');
  assert.deepEqual(decision.blockers, ['handoff-contract', 'acceptance-lab']);
  assert.match(decision.nextVerb, /repair local evidence/);
});

test('buildDecisionDigest writes digest, recipient update, repair queue, and safe commands', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'normies-digest-data-'));
  const outDir = mkdtempSync(path.join(tmpdir(), 'normies-digest-out-'));
  for (const [dir, file, payload] of [
    ['handoff-delivery-rooms', 'handoff-delivery-room.json', { kind: 'delivery', summary: { ready: true }, receiptHash: 'abc123' }],
    ['handoff-contracts', 'handoff-contract.json', { kind: 'contract', summary: { clauses: 6 } }],
    ['acceptance-labs', 'acceptance-lab.json', { kind: 'acceptance', summary: { cases: 4 } }],
  ]) {
    const packetDir = path.join(dataDir, dir, '2026-09-27-token-7593-handoff-builder');
    mkdirSync(packetDir, { recursive: true });
    writeFileSync(path.join(packetDir, file), JSON.stringify(payload));
  }

  const packet = buildDecisionDigest({
    agents: [{ tokenId: '7593', name: 'Test Normie', type: 'Human', agentId: '32811', operator: '0xabc', tagline: '' }],
    selector: 'token-7593',
    goal: 'handoff',
    recipient: 'builder',
    outDir,
    dataDir,
    now: new Date('2026-09-27T12:00:00Z'),
  });

  assert.equal(packet.summary.agentCount, 1);
  assert.equal(packet.summary.readyAgents, 1);
  assert.ok(statSync(packet.outputs.markdown).isFile());
  assert.ok(statSync(packet.outputs.html).isFile());
  assert.ok(statSync(packet.outputs.csv).isFile());
  assert.ok(statSync(packet.outputs.update).isFile());
  assert.ok(statSync(packet.outputs.commands).mode & 0o100);
  assert.match(readFileSync(packet.outputs.markdown, 'utf8'), /Handoff decision digest/);
  assert.match(readFileSync(packet.outputs.update, 'utf8'), /ACCEPT, REVIEW, or REFUSE/);
  assert.match(readFileSync(packet.outputs.csv, 'utf8'), /recipient-decision|safe-command-center/);
  assert.doesNotMatch(readFileSync(packet.outputs.commands, 'utf8'), /--live|--send/);
});
