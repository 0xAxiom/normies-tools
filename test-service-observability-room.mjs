import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildObservabilityLane, buildObservabilityRoom, loadObservabilityEvidence, parseArgs, validateObservabilityRoom } from './src/agent-tools/service-observability-room.mjs';

function writeFile(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

function writeJson(file, value) {
  writeFile(file, JSON.stringify(value, null, 2));
}

function seedObservabilityEvidence(dataDir, tokenId = '7593') {
  const cutover = path.join(dataDir, 'service-cutover-rooms', `2026-token-${tokenId}-service-cutover-room`);
  const recovery = path.join(dataDir, 'service-recovery-rooms', `2026-token-${tokenId}-service-recovery-room`);
  const incident = path.join(dataDir, 'service-incident-drills', `2026-token-${tokenId}-service-incident-drill`);
  const deploy = path.join(dataDir, 'service-deploy-plans', `2026-token-${tokenId}-service-deploy-plan`);
  const client = path.join(dataDir, 'service-client-kits', `2026-token-${tokenId}-service-client-kit`);
  const studio = path.join(dataDir, 'service-receipt-studios', `2026-token-${tokenId}-service-receipts`);
  const bench = path.join(dataDir, 'service-testbenches', `2026-token-${tokenId}-service-testbench`);
  writeJson(path.join(cutover, 'cutover-room.json'), { lanes: [{ tokenId, serviceId: `normie-${tokenId}-service`, status: 'HOLD' }] });
  writeJson(path.join(recovery, 'recovery-room.json'), { lanes: [{ tokenId, serviceId: `normie-${tokenId}-service`, status: 'READY' }] });
  writeJson(path.join(incident, 'drill.json'), { scenarios: ['schema mismatch', 'consumer timeout'] });
  writeJson(path.join(deploy, 'deploy-plan.json'), { lanes: [{ tokenId, serviceId: `normie-${tokenId}-service`, status: 'READY' }] });
  writeJson(path.join(client, 'client-kit.json'), { agents: [{ tokenId, serviceId: `normie-${tokenId}-service`, endpoint: '/dry-run' }] });
  writeJson(path.join(studio, 'receipt-schema.json'), { required: ['tokenId', 'decision', 'artifactHashes', 'alerts'] });
  writeJson(path.join(bench, 'testbench.json'), { cases: ['ready', 'review', 'block'] });
  return { cutover, recovery, incident, deploy, client, studio, bench };
}

test('parseArgs requires one selector and validates choices', () => {
  assert.equal(parseArgs(['--token', '7593', '--cadence', 'hourly', '--goal', 'receipt']).token, '7593');
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '10000']), /0 to 9999/);
  assert.throws(() => parseArgs(['--token', '1', '--cadence', 'yearly']), /--cadence must be one/);
  assert.throws(() => parseArgs(['--token', '1', '--goal', 'moon']), /--goal must be one/);
});

test('loadObservabilityEvidence discovers upstream service packets', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-observability-evidence-'));
  seedObservabilityEvidence(tmp, '7593');
  const evidence = loadObservabilityEvidence({ tokenId: '7593', dataDir: tmp });
  assert.match(evidence.cutoverDir, /service-cutover-room/);
  assert.equal(evidence.serviceId, 'normie-7593-service');
  assert.equal(evidence.receiptSchema.required.includes('alerts'), true);
});

test('buildObservabilityLane creates signals, alerts, and local probes', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-observability-lane-'));
  seedObservabilityEvidence(tmp, '7593');
  const lane = buildObservabilityLane({ agent: { tokenId: '7593', name: 'Mine', type: 'Human', operator: '0xabc' }, evidence: loadObservabilityEvidence({ tokenId: '7593', dataDir: tmp }), cadence: 'daily', goal: 'cutover', recipient: 'operator', now: new Date('2026-10-05T00:00:00.000Z') });
  assert.equal(lane.status, 'READY');
  assert.equal(lane.signals.length, 5);
  assert.equal(lane.alerts.some(a => a.route === 'operator-hold'), true);
  assert.equal(lane.probePlan.every(p => p.localProbe), true);
});

test('validateObservabilityRoom fails closed on unsafe live-action language', () => {
  const room = { lanes: [{ tokenId: '7593', status: 'READY', signals: [{ signal: 'a' }, { signal: 'b' }, { signal: 'c' }, { signal: 'd' }, { signal: 'e' }], probePlan: [{ localProbe: 'deploy now with --live' }, {}, {}, {}, {}], alerts: [{}, {}, {}] }] };
  const result = validateObservabilityRoom(room);
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /unsafe live-action language/);
});

test('buildObservabilityRoom writes packet and safe command script', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-observability-room-'));
  const dataDir = path.join(tmp, 'data');
  const outDir = path.join(tmp, 'out');
  seedObservabilityEvidence(dataDir, '7593');
  const packet = buildObservabilityRoom({ agents: [{ tokenId: '7593', name: 'Mine', type: 'Human', registeredBy: '0xabc' }], selector: 'token-7593', cadence: 'hourly', goal: 'receipt', recipient: 'operator', dataDir, outDir, now: new Date('2026-10-05T19:00:00.000Z') });
  assert.equal(packet.room.summary.signals, 5);
  assert.equal(fs.existsSync(path.join(packet.dir, 'observability-room.json')), true);
  assert.equal(fs.existsSync(path.join(packet.dir, 'safe-observability-commands.sh')), true);
  const manifest = JSON.parse(fs.readFileSync(path.join(packet.dir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.files.some(f => f.path.endsWith('probe-plan.md')), true);
});
