import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildClientKit, buildRequestEnvelope, loadClientEvidence, parseArgs, validateReceipt } from './src/agent-tools/service-client-kit.mjs';

function writeFile(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

function writeJson(file, value) {
  writeFile(file, JSON.stringify(value, null, 2));
}

test('parseArgs requires one selector and validates fields', () => {
  assert.equal(parseArgs(['--token', '7593', '--goal', 'service', '--recipient', 'builder']).token, '7593');
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '10000']), /0 to 9999/);
  assert.throws(() => parseArgs(['--token', '1', '--recipient', 'nobody']), /--recipient must be one/);
});

test('validateReceipt enforces consumer-visible receipt contract', () => {
  const receipt = {
    tokenId: '7593',
    normieName: 'Mine',
    serviceId: 'mine-service',
    requestId: 'local-7593-preview',
    decision: 'READY',
    evidence: [],
    safeBoundary: 'local-only',
    generatedAt: '2026-10-02T00:00:00.000Z',
    artifactHashes: [],
  };
  assert.equal(validateReceipt(receipt).ok, true);
  assert.equal(validateReceipt({ ...receipt, decision: 'MAYBE' }).ok, false);
  assert.equal(validateReceipt({ ...receipt, evidence: null }).ok, false);
});

test('buildRequestEnvelope is deterministic and local-only', () => {
  const request = buildRequestEnvelope({ agent: { tokenId: '7593', name: 'Mine' }, goal: 'service', recipient: 'builder', intent: 'Preview Now' });
  assert.equal(request.tokenId, '7593');
  assert.equal(request.requestId, 'local-7593-preview-now');
  assert.match(request.clientBoundary, /offline-client-preview/);
  assert.deepEqual(request.requestedFields.includes('artifactHashes'), true);
});

test('loadClientEvidence discovers latest local receipt studio and testbench', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-client-evidence-'));
  const studio = path.join(tmp, 'service-receipt-studios', '2026-token-7593-service');
  const bench = path.join(tmp, 'service-testbenches', '2026-token-7593-service');
  writeJson(path.join(studio, 'sample-receipts.json'), [{ tokenId: '7593', normieName: 'Mine', serviceId: 'svc', requestId: 'r1', decision: 'READY', evidence: [], safeBoundary: 'safe', generatedAt: '2026-10-02T00:00:00.000Z', artifactHashes: [] }]);
  writeJson(path.join(studio, 'receipt-studio.json'), { contracts: [{ serviceId: 'svc' }] });
  writeJson(path.join(bench, 'testbench.json'), { cases: [] });
  const evidence = loadClientEvidence({ tokenId: '7593', dataDir: tmp });
  assert.equal(evidence.samples.length, 1);
  assert.match(evidence.receiptStudioDir, /token-7593-service/);
  assert.match(evidence.testbenchDir, /token-7593-service/);
});

test('buildClientKit writes client, fixtures, commands, and validates generated client', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-client-kit-'));
  const dataDir = path.join(tmp, 'data');
  const outDir = path.join(tmp, 'out');
  const studio = path.join(dataDir, 'service-receipt-studios', '2026-token-7593-service');
  const bench = path.join(dataDir, 'service-testbenches', '2026-token-7593-service');
  writeJson(path.join(studio, 'receipt-studio.json'), { contracts: [{ serviceId: 'normie-7593-service-receipt' }] });
  writeJson(path.join(studio, 'sample-receipts.json'), [{ tokenId: '7593', normieName: 'Mine', serviceId: 'normie-7593-service-receipt', requestId: 'r1', decision: 'READY', evidence: [], safeBoundary: 'safe', generatedAt: '2026-10-02T00:00:00.000Z', artifactHashes: [] }]);
  writeJson(path.join(studio, 'receipt-schema.json'), { required: ['tokenId'] });
  writeJson(path.join(bench, 'testbench.json'), { cases: ['ready'] });
  const packet = buildClientKit({
    agents: [{ tokenId: '7593', name: 'Mine', type: 'Human', operator: '0xabc' }],
    selector: 'token-7593',
    goal: 'service',
    recipient: 'builder',
    dataDir,
    outDir,
    now: new Date('2026-10-02T19:00:00.000Z'),
  });
  assert.equal(packet.summary.ready, 1);
  const client = path.join(outDir, '2026-10-02-token-7593-service-builder-service-client-kit', 'client.mjs');
  const fixtures = path.join(outDir, '2026-10-02-token-7593-service-builder-service-client-kit', 'receipt-fixtures.json');
  assert.equal(fs.existsSync(client), true);
  assert.equal(fs.existsSync(fixtures), true);
  const { spawnSync } = await import('node:child_process');
  const result = spawnSync(process.execPath, [client, fixtures], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /"ok": true/);
});
