import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildRecoveryLane, buildRecoveryRoom, loadRecoveryEvidence, parseArgs, validateRecoveryRoom } from './src/agent-tools/service-recovery-room.mjs';

function writeFile(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

function writeJson(file, value) {
  writeFile(file, JSON.stringify(value, null, 2));
}

function seedRecoveryEvidence(dataDir, tokenId = '7593') {
  const incident = path.join(dataDir, 'service-incident-drills', `2026-token-${tokenId}-service-incident-drill`);
  const deploy = path.join(dataDir, 'service-deploy-plans', `2026-token-${tokenId}-service-deploy-plan`);
  const studio = path.join(dataDir, 'service-receipt-studios', `2026-token-${tokenId}-service-receipts`);
  const bench = path.join(dataDir, 'service-testbenches', `2026-token-${tokenId}-service-testbench`);
  writeJson(path.join(incident, 'drill.json'), { lanes: [{ tokenId, serviceId: `normie-${tokenId}-service`, status: 'READY' }] });
  writeJson(path.join(deploy, 'deploy-plan.json'), { lanes: [{ tokenId, serviceId: `normie-${tokenId}-service`, status: 'READY' }] });
  writeJson(path.join(deploy, 'canary-probes.json'), [{ id: 'health', path: '/health' }, { id: 'dry-run', path: '/dry-run' }]);
  writeJson(path.join(studio, 'receipt-schema.json'), { required: ['tokenId', 'decision', 'artifactHashes'] });
  writeJson(path.join(bench, 'testbench.json'), { cases: ['ready', 'blocked-live-action'] });
  return { incident, deploy, studio, bench };
}

test('parseArgs requires one selector and validates severity', () => {
  assert.equal(parseArgs(['--token', '7593', '--severity', 'degraded']).token, '7593');
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '10000']), /0 to 9999/);
  assert.throws(() => parseArgs(['--token', '1', '--severity', 'random']), /--severity must be one/);
});

test('loadRecoveryEvidence discovers incident and service files', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-recovery-evidence-'));
  seedRecoveryEvidence(tmp, '7593');
  const evidence = loadRecoveryEvidence({ tokenId: '7593', dataDir: tmp });
  assert.match(evidence.incidentDir, /service-incident-drill/);
  assert.equal(evidence.incidentLane.status, 'READY');
  assert.equal(evidence.receiptSchema.required.includes('artifactHashes'), true);
});

test('buildRecoveryLane creates a security blocker and owner timeline', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-recovery-lane-'));
  seedRecoveryEvidence(tmp, '7593');
  const lane = buildRecoveryLane({ agent: { tokenId: '7593', name: 'Mine', type: 'Human', operator: '0xabc' }, evidence: loadRecoveryEvidence({ tokenId: '7593', dataDir: tmp }), severity: 'security', recipient: 'operator', now: new Date('2026-10-04T00:00:00.000Z') });
  assert.equal(lane.status, 'BLOCK');
  assert.equal(lane.timeline.some(s => s.phase === 'isolate'), true);
  assert.equal(lane.checklist.length >= 5, true);
});

test('validateRecoveryRoom fails closed on unsafe live-action language', () => {
  const room = { lanes: [{ tokenId: '7593', status: 'READY', timeline: [{ stepId: 'bad', decision: 'READY', owner: 'operator', action: 'deploy now with --live' }], checklist: ['a', 'b', 'c', 'd', 'e'], statusDrafts: [] }] };
  const result = validateRecoveryRoom(room);
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /unsafe live-action language/);
});

test('buildRecoveryRoom writes recovery packet and safe command script', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-recovery-room-'));
  const dataDir = path.join(tmp, 'data');
  const outDir = path.join(tmp, 'out');
  seedRecoveryEvidence(dataDir, '7593');
  const packet = buildRecoveryRoom({ agents: [{ tokenId: '7593', name: 'Mine', type: 'Human', registeredBy: '0xabc' }], selector: 'token-7593', severity: 'degraded', recipient: 'operator', dataDir, outDir, now: new Date('2026-10-04T19:00:00.000Z') });
  assert.equal(packet.room.summary.timelineSteps, 5);
  assert.equal(fs.existsSync(path.join(packet.dir, 'recovery-room.json')), true);
  assert.equal(fs.existsSync(path.join(packet.dir, 'safe-recovery-commands.sh')), true);
  const manifest = JSON.parse(fs.readFileSync(path.join(packet.dir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.files.some(f => f.path.endsWith('verification-checklist.md')), true);
});
