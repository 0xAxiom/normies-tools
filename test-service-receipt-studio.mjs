import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildReceiptContract, buildReceiptSchema, buildServiceReceiptStudio, findReceiptSources, parseArgs, validateReceipt } from './src/agent-tools/service-receipt-studio.mjs';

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
  assert.throws(() => parseArgs(['--token', '1', '--goal', 'maybe']), /--goal must be one/);
});

test('findReceiptSources detects token-specific receipt evidence and missing sources', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-receipt-sources-'));
  writeJson(path.join(tmp, 'service-playbooks', '2026-token-7593-service', 'manifest.json'), { serviceName: 'Receipt Desk' });
  writeJson(path.join(tmp, 'service-testbenches', '2026-token-294-service', 'testbench.json'), { ok: true });
  const sources = findReceiptSources({ tokenId: '7593', dataDir: tmp });
  assert.equal(sources.find(s => s.kind === 'service-playbook').status, 'PRESENT');
  assert.equal(sources.find(s => s.kind === 'service-testbench').status, 'MISSING');
});

test('buildReceiptContract produces READY receipts and blocks unsafe evidence', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-receipt-contract-'));
  const playbook = path.join(tmp, 'service-playbooks', '2026-token-7593-service');
  const bench = path.join(tmp, 'service-testbenches', '2026-token-7593-service');
  writeFile(path.join(playbook, 'service.md'), 'Service receipt fields: tokenId requestId serviceId safeBoundary generatedAt artifactHashes.');
  writeFile(path.join(bench, 'testbench.md'), 'Mock endpoint tests expect READY REVIEW BLOCK decisions and evidence hashes.');
  const sources = [
    { kind: 'service-playbook', status: 'PRESENT', dir: playbook, command: t => `node src/agent-tools/service-playbook.mjs --token ${t}` },
    { kind: 'service-testbench', status: 'PRESENT', dir: bench, command: t => `node src/agent-tools/service-testbench.mjs --token ${t}` },
  ];
  const contract = buildReceiptContract({ agent: { tokenId: '7593', name: 'Mine' }, sources });
  assert.equal(contract.status, 'READY');
  assert.equal(contract.samples.length, 3);
  assert.equal(contract.samples.every(sample => validateReceipt(sample).ok), true);

  writeFile(path.join(bench, 'danger.md'), 'The bad path says cast send after review.');
  const blocked = buildReceiptContract({ agent: { tokenId: '7593', name: 'Mine' }, sources });
  assert.equal(blocked.status, 'BLOCK');
  assert.equal(blocked.findings.some(f => f.severity === 'block'), true);
});

test('buildServiceReceiptStudio writes schema samples verifier and local receipts', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-receipt-studio-'));
  const dataDir = path.join(tmp, 'data');
  const service = path.join(dataDir, 'service-playbooks', '2026-token-7593-service');
  const testbench = path.join(dataDir, 'service-testbenches', '2026-token-7593-service');
  writeFile(path.join(service, 'service.md'), 'Service id receipt desk tokenId requestId serviceId generatedAt safeBoundary artifactHashes.');
  writeFile(path.join(testbench, 'testbench.md'), 'READY REVIEW BLOCK sample receipts expected headers and receipt hash.');
  const packet = buildServiceReceiptStudio({
    agents: [{ tokenId: '7593', name: 'Mine', type: 'Human', operator: '0xabc' }],
    selector: 'token-7593',
    goal: 'service',
    recipient: 'builder',
    dataDir,
    outDir: path.join(tmp, 'out'),
    now: new Date('2026-10-02T19:00:00.000Z'),
  });
  assert.equal(packet.summary.agents, 1);
  assert.equal(packet.summary.samples, 3);
  assert.equal(packet.summary.ready, 1);
  assert.deepEqual(buildReceiptSchema().required.includes('artifactHashes'), true);
  assert.equal(fs.existsSync(packet.outputs.markdown), true);
  assert.equal(fs.existsSync(packet.outputs.schema), true);
  assert.equal(fs.existsSync(packet.outputs.samples), true);
  assert.equal((fs.statSync(packet.outputs.verifier).mode & 0o111) !== 0, true);
  assert.match(fs.readFileSync(packet.outputs.markdown, 'utf8'), /Normies service receipt studio/);
  assert.match(fs.readFileSync(packet.outputs.verifier, 'utf8'), /service receipt studio verified/);
});
