import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildCutoverLane, buildCutoverRoom, loadCutoverEvidence, parseArgs, validateCutoverRoom } from './src/agent-tools/service-cutover-room.mjs';

function writeFile(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

function writeJson(file, value) {
  writeFile(file, JSON.stringify(value, null, 2));
}

function seedCutoverEvidence(dataDir, tokenId = '7593') {
  const deploy = path.join(dataDir, 'service-deploy-plans', `2026-token-${tokenId}-service-deploy-plan`);
  const client = path.join(dataDir, 'service-client-kits', `2026-token-${tokenId}-service-client-kit`);
  const studio = path.join(dataDir, 'service-receipt-studios', `2026-token-${tokenId}-service-receipts`);
  const bench = path.join(dataDir, 'service-testbenches', `2026-token-${tokenId}-service-testbench`);
  const recovery = path.join(dataDir, 'service-recovery-rooms', `2026-token-${tokenId}-service-recovery-room`);
  writeJson(path.join(deploy, 'deploy-plan.json'), { lanes: [{ tokenId, serviceId: `normie-${tokenId}-service`, status: 'READY' }] });
  writeJson(path.join(deploy, 'canary-probes.json'), [{ id: 'health', path: '/health' }, { id: 'receipt', path: '/receipt' }]);
  writeJson(path.join(client, 'client-kit.json'), { agents: [{ tokenId, serviceId: `normie-${tokenId}-service`, endpoint: '/dry-run' }] });
  writeJson(path.join(studio, 'receipt-schema.json'), { required: ['tokenId', 'decision', 'artifactHashes', 'rollback'] });
  writeJson(path.join(bench, 'testbench.json'), { cases: ['ready', 'schema-mismatch', 'blocked-live-action'] });
  writeJson(path.join(recovery, 'recovery-room.json'), { lanes: [{ tokenId, serviceId: `normie-${tokenId}-service`, status: 'READY' }] });
  return { deploy, client, studio, bench, recovery };
}

test('parseArgs requires one selector and validates mode/window', () => {
  assert.equal(parseArgs(['--token', '7593', '--mode', 'canary', '--window', '45']).token, '7593');
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '10000']), /0 to 9999/);
  assert.throws(() => parseArgs(['--token', '1', '--mode', 'random']), /--mode must be one/);
  assert.throws(() => parseArgs(['--token', '1', '--window', '0']), /--window must be an integer/);
});

test('loadCutoverEvidence discovers service planning files', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-cutover-evidence-'));
  seedCutoverEvidence(tmp, '7593');
  const evidence = loadCutoverEvidence({ tokenId: '7593', dataDir: tmp });
  assert.match(evidence.deployDir, /service-deploy-plan/);
  assert.equal(evidence.lane.serviceId, 'normie-7593-service');
  assert.equal(evidence.receiptSchema.required.includes('rollback'), true);
});

test('buildCutoverLane holds live cutover and records rollback plan', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-cutover-lane-'));
  seedCutoverEvidence(tmp, '7593');
  const lane = buildCutoverLane({ agent: { tokenId: '7593', name: 'Mine', type: 'Human', operator: '0xabc' }, evidence: loadCutoverEvidence({ tokenId: '7593', dataDir: tmp }), mode: 'canary', recipient: 'operator', windowMinutes: 30, now: new Date('2026-10-05T00:00:00.000Z') });
  assert.equal(lane.status, 'HOLD');
  assert.equal(lane.blockers.some(b => b.includes('human approval')), true);
  assert.equal(lane.runbook.some(s => s.phase === 'human-decision'), true);
  assert.equal(lane.rollback.length >= 4, true);
});

test('validateCutoverRoom fails closed on unsafe live-action language', () => {
  const room = { lanes: [{ tokenId: '7593', status: 'READY', runbook: [{ stepId: 'bad', gate: 'READY', owner: 'operator', action: 'deploy now with --live' }], rollback: ['a', 'b', 'c', 'd'], stakeholderMessages: [] }] };
  const result = validateCutoverRoom(room);
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /unsafe live-action language/);
});

test('buildCutoverRoom writes cutover packet and safe command script', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-cutover-room-'));
  const dataDir = path.join(tmp, 'data');
  const outDir = path.join(tmp, 'out');
  seedCutoverEvidence(dataDir, '7593');
  const packet = buildCutoverRoom({ agents: [{ tokenId: '7593', name: 'Mine', type: 'Human', registeredBy: '0xabc' }], selector: 'token-7593', mode: 'recovery', recipient: 'operator', windowMinutes: 30, dataDir, outDir, now: new Date('2026-10-05T19:00:00.000Z') });
  assert.equal(packet.room.summary.runbookSteps, 6);
  assert.equal(fs.existsSync(path.join(packet.dir, 'cutover-room.json')), true);
  assert.equal(fs.existsSync(path.join(packet.dir, 'safe-cutover-commands.sh')), true);
  const manifest = JSON.parse(fs.readFileSync(path.join(packet.dir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.files.some(f => f.path.endsWith('rollback-plan.md')), true);
});
