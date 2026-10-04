import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDrillLane, buildIncidentDrill, loadIncidentEvidence, parseArgs, validateDrill } from './src/agent-tools/service-incident-drill.mjs';

function writeFile(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

function writeJson(file, value) {
  writeFile(file, JSON.stringify(value, null, 2));
}

function seedIncidentEvidence(dataDir, tokenId = '7593') {
  const deploy = path.join(dataDir, 'service-deploy-plans', `2026-token-${tokenId}-service-deploy-plan`);
  const kit = path.join(dataDir, 'service-client-kits', `2026-token-${tokenId}-service-client-kit`);
  const studio = path.join(dataDir, 'service-receipt-studios', `2026-token-${tokenId}-service-receipts`);
  const bench = path.join(dataDir, 'service-testbenches', `2026-token-${tokenId}-service-testbench`);
  writeJson(path.join(deploy, 'deploy-plan.json'), { lanes: [{ tokenId, serviceId: `normie-${tokenId}-service`, status: 'READY' }] });
  writeJson(path.join(deploy, 'canary-probes.json'), [{ id: 'health', path: '/health' }, { id: 'dry-run', path: '/dry-run' }]);
  writeJson(path.join(deploy, 'env-contract.json'), [{ name: 'NORMIE_SERVICE_BASE_URL' }]);
  writeJson(path.join(kit, 'client-kit.json'), { agents: [{ tokenId, serviceId: `normie-${tokenId}-service` }] });
  writeJson(path.join(studio, 'receipt-schema.json'), { required: ['tokenId', 'decision', 'artifactHashes'] });
  writeJson(path.join(bench, 'testbench.json'), { cases: ['ready', 'blocked-live-action'] });
  return { deploy, kit, studio, bench };
}

test('parseArgs requires one selector and validates enum fields', () => {
  assert.equal(parseArgs(['--token', '7593', '--goal', 'service', '--recipient', 'operator']).token, '7593');
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '10000']), /0 to 9999/);
  assert.throws(() => parseArgs(['--token', '1', '--recipient', 'random']), /--recipient must be one/);
});

test('loadIncidentEvidence discovers deploy and service packet files', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-incident-evidence-'));
  seedIncidentEvidence(tmp, '7593');
  const evidence = loadIncidentEvidence({ tokenId: '7593', dataDir: tmp });
  assert.match(evidence.deployDir, /service-deploy-plan/);
  assert.equal(evidence.canaryProbes.length, 2);
  assert.equal(evidence.receiptSchema.required.includes('artifactHashes'), true);
});

test('buildDrillLane creates four fail-closed incident scenarios', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-incident-lane-'));
  seedIncidentEvidence(tmp, '7593');
  const lane = buildDrillLane({ agent: { tokenId: '7593', name: 'Mine', type: 'Human', operator: '0xabc' }, evidence: loadIncidentEvidence({ tokenId: '7593', dataDir: tmp }), goal: 'service', recipient: 'operator', now: new Date('2026-10-03T00:00:00.000Z') });
  assert.equal(lane.status, 'READY');
  assert.equal(lane.scenarios.length, 4);
  assert.equal(lane.scenarios.some(s => s.expectedDecision === 'BLOCK'), true);
  assert.equal(lane.statusUpdates.every(u => u.includes('No live actions') || u.includes('local') || u.includes('Drill closeout')), true);
});

test('validateDrill fails closed on unsafe live-action language', () => {
  const drill = { lanes: [{ tokenId: '7593', status: 'READY', scenarios: [{ drillId: 'bad', expectedDecision: 'READY', rollbackCriteria: ['none'], operatorAction: 'deploy now with --live' }], statusUpdates: [] }] };
  const result = validateDrill(drill);
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /unsafe live-action language/);
});

test('buildIncidentDrill writes drill packet and safe command script', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-incident-drill-'));
  const dataDir = path.join(tmp, 'data');
  const outDir = path.join(tmp, 'out');
  seedIncidentEvidence(dataDir, '7593');
  const packet = buildIncidentDrill({ agents: [{ tokenId: '7593', name: 'Mine', type: 'Human', registeredBy: '0xabc' }], selector: 'token-7593', goal: 'service', recipient: 'operator', dataDir, outDir, now: new Date('2026-10-03T19:00:00.000Z') });
  assert.equal(packet.drill.summary.scenarios, 4);
  assert.equal(fs.existsSync(path.join(packet.dir, 'drill.json')), true);
  assert.equal(fs.existsSync(path.join(packet.dir, 'safe-drill-commands.sh')), true);
  const manifest = JSON.parse(fs.readFileSync(path.join(packet.dir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.files.some(f => f.path.endsWith('status-updates.md')), true);
});
