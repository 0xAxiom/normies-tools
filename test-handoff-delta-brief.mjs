import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { parseArgs, scanCurrentArtifacts, diffArtifacts, buildDeltaBrief } from './src/agent-tools/handoff-delta-brief.mjs';

test('parseArgs accepts safe selectors and rejects ambiguous or unsafe inputs', () => {
  const opts = parseArgs(['--token', '7593', '--goal', 'service', '--recipient', 'builder', '--json']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.goal, 'service');
  assert.equal(opts.recipient, 'builder');
  assert.equal(opts.json, true);
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '1', '--recipient', 'twitter']), /--recipient/);
});

test('scanCurrentArtifacts hashes latest local packet directory without network', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'normies-delta-data-'));
  const deliveryDir = path.join(dataDir, 'handoff-delivery-rooms', '2026-09-27-token-7593-handoff-builder-delivery');
  mkdirSync(deliveryDir, { recursive: true });
  writeFileSync(path.join(deliveryDir, 'handoff-delivery-room.json'), JSON.stringify({ kind: 'delivery', status: 'READY' }));
  writeFileSync(path.join(deliveryDir, 'manifest.csv'), 'name,value\nstatus,ready\n');

  const artifacts = scanCurrentArtifacts('7593', dataDir);
  const delivery = artifacts.find(a => a.kind === 'handoff-delivery-room');
  assert.equal(delivery.status, 'PRESENT');
  assert.equal(delivery.fileCount, 2);
  assert.match(delivery.digest, /^[a-f0-9]{64}$/);
  assert.ok(artifacts.some(a => a.kind === 'acceptance-lab' && a.status === 'MISSING'));
});

test('diffArtifacts reports added, changed, removed, stable, and missing artifacts', () => {
  const current = [
    { kind: 'delivery', status: 'PRESENT', digest: 'aaa', fileCount: 1 },
    { kind: 'contract', status: 'PRESENT', digest: 'new', fileCount: 2 },
    { kind: 'lab', status: 'MISSING', digest: null, fileCount: 0 },
    { kind: 'scorecard', status: 'PRESENT', digest: 'score', fileCount: 1 },
  ];
  const previous = [
    { kind: 'delivery', status: 'PRESENT', digest: 'aaa', fileCount: 1 },
    { kind: 'contract', status: 'PRESENT', digest: 'old', fileCount: 2 },
    { kind: 'lab', status: 'PRESENT', digest: 'lab', fileCount: 1 },
  ];
  const deltas = diffArtifacts(current, previous);
  assert.equal(deltas.find(d => d.kind === 'delivery').delta, 'STABLE');
  assert.equal(deltas.find(d => d.kind === 'contract').delta, 'CHANGED');
  assert.equal(deltas.find(d => d.kind === 'lab').delta, 'REMOVED');
  assert.equal(deltas.find(d => d.kind === 'scorecard').delta, 'ADDED');
});

test('buildDeltaBrief writes markdown, html, csv, recipient update, and safe commands', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'normies-delta-data-'));
  const outDir = mkdtempSync(path.join(tmpdir(), 'normies-delta-out-'));
  for (const [dir, file, payload] of [
    ['handoff-delivery-rooms', 'handoff-delivery-room.json', { kind: 'delivery', status: 'READY' }],
    ['handoff-contracts', 'handoff-contract.json', { kind: 'contract', clauses: 6 }],
    ['acceptance-labs', 'acceptance-lab.json', { kind: 'acceptance', cases: 4 }],
  ]) {
    const packetDir = path.join(dataDir, dir, '2026-09-27-token-7593-handoff-builder');
    mkdirSync(packetDir, { recursive: true });
    writeFileSync(path.join(packetDir, file), JSON.stringify(payload));
  }

  const first = buildDeltaBrief({
    agents: [{ tokenId: '7593', name: 'Test Normie', type: 'Human', agentId: '32811', operator: '0xabc', tagline: '' }],
    selector: 'token-7593',
    goal: 'handoff',
    recipient: 'builder',
    outDir,
    dataDir,
    now: new Date('2026-09-27T12:00:00Z'),
  });
  assert.equal(first.summary.updatedAgents, 1);
  assert.ok(statSync(first.outputs.markdown).isFile());
  assert.match(readFileSync(first.outputs.markdown, 'utf8'), /Handoff delta brief/);
  assert.match(readFileSync(first.outputs.update, 'utf8'), /new or changed handoff evidence/);
  assert.doesNotMatch(readFileSync(first.outputs.commands, 'utf8'), /--live|--send/);

  const second = buildDeltaBrief({
    agents: [{ tokenId: '7593', name: 'Test Normie', type: 'Human', agentId: '32811', operator: '0xabc', tagline: '' }],
    selector: 'token-7593',
    goal: 'handoff',
    recipient: 'builder',
    outDir,
    dataDir,
    now: new Date('2026-09-28T12:00:00Z'),
  });
  assert.equal(second.summary.unchangedAgents, 1);
  assert.match(readFileSync(second.outputs.csv, 'utf8'), /STABLE|MISSING/);
});
