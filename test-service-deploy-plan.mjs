import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDeployPlan, buildReadinessLane, loadDeployEvidence, parseArgs, validateDeployPlan } from './src/agent-tools/service-deploy-plan.mjs';

function writeFile(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

function writeJson(file, value) {
  writeFile(file, JSON.stringify(value, null, 2));
}

function seedEvidence(dataDir, tokenId = '7593') {
  const kit = path.join(dataDir, 'service-client-kits', `2026-token-${tokenId}-service-client-kit`);
  const studio = path.join(dataDir, 'service-receipt-studios', `2026-token-${tokenId}-service-receipts`);
  const bench = path.join(dataDir, 'service-testbenches', `2026-token-${tokenId}-service-testbench`);
  writeJson(path.join(kit, 'client-kit.json'), { agents: [{ tokenId, serviceId: `normie-${tokenId}-service` }] });
  writeFile(path.join(kit, 'client.mjs'), 'console.log("client")\n');
  writeJson(path.join(kit, 'request-examples.json'), [{ requestId: `local-${tokenId}-preview` }]);
  writeJson(path.join(kit, 'receipt-fixtures.json'), [{ tokenId, normieName: 'Mine', serviceId: `normie-${tokenId}-service`, requestId: 'r1', decision: 'READY', evidence: [], safeBoundary: 'local-only', generatedAt: '2026-10-03T00:00:00.000Z', artifactHashes: [] }]);
  writeJson(path.join(studio, 'receipt-schema.json'), { required: ['tokenId', 'decision', 'artifactHashes'] });
  writeJson(path.join(bench, 'testbench.json'), { cases: ['ready', 'blocked-live-action'] });
  return { kit, studio, bench };
}

test('parseArgs requires one selector and validates fields', () => {
  assert.equal(parseArgs(['--token', '7593', '--goal', 'service', '--recipient', 'builder']).token, '7593');
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '10000']), /0 to 9999/);
  assert.throws(() => parseArgs(['--token', '1', '--goal', 'moon']), /--goal must be one/);
});

test('loadDeployEvidence discovers local deploy prerequisites', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-deploy-evidence-'));
  seedEvidence(tmp, '7593');
  const evidence = loadDeployEvidence({ tokenId: '7593', dataDir: tmp });
  assert.match(evidence.clientDir, /service-client-kit/);
  assert.match(evidence.studioDir, /service-receipts/);
  assert.equal(evidence.receiptFixtures.length, 1);
});

test('buildReadinessLane marks ready only when client receipts and schema exist', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-deploy-lane-'));
  seedEvidence(tmp, '7593');
  const lane = buildReadinessLane({ agent: { tokenId: '7593', name: 'Mine', type: 'Human', operator: '0xabc' }, evidence: loadDeployEvidence({ tokenId: '7593', dataDir: tmp }), goal: 'service', recipient: 'builder', now: new Date('2026-10-03T00:00:00.000Z') });
  assert.equal(lane.status, 'READY');
  assert.equal(lane.canaryProbes.length, 3);
  assert.equal(lane.canaryProbes.every(p => p.liveAction === false), true);
  const missing = buildReadinessLane({ agent: { tokenId: '294', name: 'Other', type: 'Human', operator: '0xdef' }, evidence: loadDeployEvidence({ tokenId: '294', dataDir: tmp }), goal: 'service', recipient: 'builder', now: new Date('2026-10-03T00:00:00.000Z') });
  assert.equal(missing.status, 'BLOCK');
});

test('validateDeployPlan fails closed on live canary actions', () => {
  const plan = { lanes: [{ tokenId: '7593', status: 'READY', canaryProbes: [{ liveAction: false }, { liveAction: false }, { liveAction: true }] }] };
  const result = validateDeployPlan(plan);
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /live canary action/);
});

test('buildDeployPlan writes deploy packet and safe command script', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-deploy-plan-'));
  const dataDir = path.join(tmp, 'data');
  const outDir = path.join(tmp, 'out');
  seedEvidence(dataDir, '7593');
  const packet = buildDeployPlan({ agents: [{ tokenId: '7593', name: 'Mine', type: 'Human', registeredBy: '0xabc' }], selector: 'token-7593', goal: 'service', recipient: 'builder', dataDir, outDir, now: new Date('2026-10-03T19:00:00.000Z') });
  assert.equal(packet.summary.ready, 1);
  assert.equal(fs.existsSync(path.join(packet.dir, 'deploy-plan.json')), true);
  assert.equal(fs.existsSync(path.join(packet.dir, 'safe-deploy-commands.sh')), true);
  const manifest = JSON.parse(fs.readFileSync(path.join(packet.dir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.files.some(f => f.path.endsWith('canary-probes.json')), true);
});
