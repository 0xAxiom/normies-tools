import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync, statSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { parseArgs, scanArtifactCoverage, buildQuestionSet, buildOwnerQaRoom } from './src/agent-tools/owner-qa-room.mjs';

test('parseArgs accepts one selector and validates choices', () => {
  const opts = parseArgs(['--token', '7593', '--goal', 'service', '--recipient', 'builder', '--json']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.goal, 'service');
  assert.equal(opts.recipient, 'builder');
  assert.equal(opts.json, true);
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
});

test('scanArtifactCoverage finds token artifacts and marks missing kinds', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'normies-owner-qa-data-'));
  const packetDir = path.join(dataDir, 'evidence-lockers', '2026-09-25-token-7593-handoff');
  mkdirSync(packetDir, { recursive: true });
  writeFileSync(path.join(packetDir, 'evidence-locker.json'), JSON.stringify({ ok: true }));

  const coverage = scanArtifactCoverage('7593', dataDir, new Date('2026-09-25T12:00:00Z'));
  const evidence = coverage.find(c => c.kind === 'evidence-locker');
  assert.equal(evidence.present, true);
  assert.equal(evidence.status, 'PRESENT');
  assert.ok(coverage.some(c => c.kind === 'handoff-contract' && c.status === 'MISSING'));
});

test('buildQuestionSet turns coverage into answerable owner questions', () => {
  const coverage = [
    { kind: 'evidence-locker', label: 'Evidence locker', present: true, path: '/tmp/evidence', ageDays: 0, status: 'PRESENT', repairCommand: 'repair evidence' },
    { kind: 'handoff-contract', label: 'Handoff contract', present: false, path: null, ageDays: null, status: 'MISSING', repairCommand: 'repair contract' },
    { kind: 'public-surface-review', label: 'Public surface review', present: false, path: null, ageDays: null, status: 'MISSING', repairCommand: 'repair public' },
  ];
  const questions = buildQuestionSet({ tokenId: '7593', name: 'Test Normie', agentId: '32811', operator: '0xabc' }, coverage, 'handoff', 'recipient');
  assert.equal(questions.length, 6);
  assert.ok(questions.some(q => q.id === 'evidence-freshness' && q.status === 'ANSWERABLE'));
  assert.ok(questions.some(q => q.id === 'unsafe-action-boundary' && q.status === 'REVIEW'));
});

test('buildOwnerQaRoom writes markdown, html, json, csv, and safe command packet', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'normies-owner-qa-data-'));
  const outDir = mkdtempSync(path.join(tmpdir(), 'normies-owner-qa-out-'));
  const evidenceDir = path.join(dataDir, 'evidence-lockers', '2026-09-25-token-7593-handoff');
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(path.join(evidenceDir, 'evidence-locker.json'), JSON.stringify({ ok: true }));

  const packet = buildOwnerQaRoom({
    agents: [{ tokenId: '7593', name: 'Test Normie', type: 'Human', agentId: '32811', operator: '0xabc', tagline: '' }],
    selector: 'token-7593',
    goal: 'handoff',
    recipient: 'recipient',
    outDir,
    dataDir,
    now: new Date('2026-09-25T12:00:00Z'),
  });

  assert.equal(packet.summary.agentCount, 1);
  assert.equal(packet.summary.questionCount, 6);
  assert.ok(statSync(packet.outputs.markdown).isFile());
  assert.ok(statSync(packet.outputs.html).isFile());
  assert.ok(statSync(packet.outputs.commands).mode & 0o100);
  assert.match(readFileSync(packet.outputs.markdown, 'utf8'), /Owner questions/);
  assert.match(readFileSync(packet.outputs.csv, 'utf8'), /identity-proof/);
});
