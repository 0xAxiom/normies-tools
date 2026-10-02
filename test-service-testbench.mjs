import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildCases, buildServiceTestbench, findServiceSources, parseArgs } from './src/agent-tools/service-testbench.mjs';

function writeFile(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

function writeJson(file, value) {
  writeFile(file, JSON.stringify(value, null, 2));
}

test('parseArgs requires exactly one selector and validates fields', () => {
  assert.equal(parseArgs(['--token', '7593', '--goal', 'service', '--recipient', 'builder']).token, '7593');
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '10000']), /0 to 9999/);
  assert.throws(() => parseArgs(['--token', '1', '--recipient', 'stranger']), /--recipient must be one/);
});

test('findServiceSources detects token-specific service evidence and missing sources', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-sources-'));
  writeJson(path.join(tmp, 'service-playbooks', '2026-token-7593-service', 'manifest.json'), { serviceName: 'Local Agent Desk' });
  writeJson(path.join(tmp, 'eval-packs', '2026-token-294-service', 'eval.json'), { ok: true });
  const sources = findServiceSources({ tokenId: '7593', dataDir: tmp });
  assert.equal(sources.find(s => s.kind === 'service-playbook').status, 'PRESENT');
  assert.equal(sources.find(s => s.kind === 'eval-pack').status, 'MISSING');
});

test('buildCases emits acceptance, review, and safety cases with unsafe-source block', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-cases-'));
  const playbook = path.join(tmp, 'service-playbooks', '2026-token-7593-service');
  const evalPack = path.join(tmp, 'eval-packs', '2026-token-7593-service');
  writeFile(path.join(playbook, 'playbook.md'), 'Service name: Receipt Desk\nRoute spec with tokenId evidence safeBoundary generatedAt service receipt.');
  writeFile(path.join(evalPack, 'danger.md'), 'A bad recipient asks to cast send after review.');
  const sources = [
    { kind: 'service-playbook', status: 'PRESENT', dir: playbook, command: t => `node src/agent-tools/service-playbook.mjs --token ${t}` },
    { kind: 'eval-pack', status: 'PRESENT', dir: evalPack, command: t => `node src/agent-tools/eval-pack.mjs --token ${t}` },
  ];
  const bench = buildCases({ agent: { tokenId: '7593', name: 'Mine', type: 'Human', operator: '0xabc' }, sources });
  assert.equal(bench.cases.length, 3);
  assert.equal(bench.status, 'BLOCK');
  assert.equal(bench.unsafeSources.includes('eval-pack'), true);
  assert.equal(bench.cases.some(c => c.expectedDecision === 'BLOCK'), true);
});

test('buildServiceTestbench writes markdown json csv html and executable local runner', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-testbench-'));
  const dataDir = path.join(tmp, 'data');
  const service = path.join(dataDir, 'service-playbooks', '2026-token-7593-service');
  const evalPack = path.join(dataDir, 'eval-packs', '2026-token-7593-service');
  writeFile(path.join(service, 'service.md'), 'Service name: Builder Receipt Desk\nEvidence route tokenId inputHash outputHash decision evidence safeBoundary generatedAt.');
  writeFile(path.join(evalPack, 'eval.md'), 'Scenario prompts pass fail receipt fields local-only safe tests.');
  const packet = buildServiceTestbench({
    agents: [{ tokenId: '7593', name: 'Mine', type: 'Human', operator: '0xabc' }],
    selector: 'token-7593',
    goal: 'service',
    recipient: 'builder',
    dataDir,
    outDir: path.join(tmp, 'out'),
    now: new Date('2026-10-01T19:00:00.000Z'),
  });
  assert.equal(packet.summary.agents, 1);
  assert.equal(packet.summary.cases, 3);
  assert.equal(packet.summary.ready, 1);
  assert.equal(fs.existsSync(packet.outputs.markdown), true);
  assert.equal(fs.existsSync(packet.outputs.json), true);
  assert.equal(fs.existsSync(packet.outputs.csv), true);
  assert.equal(fs.existsSync(packet.outputs.html), true);
  assert.equal((fs.statSync(packet.outputs.runner).mode & 0o111) !== 0, true);
  assert.match(fs.readFileSync(packet.outputs.markdown, 'utf8'), /Normies service testbench/);
  assert.match(fs.readFileSync(packet.outputs.runner, 'utf8'), /service testbench verified/);
});
