import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildProofRoute, buildProofRows, findLatestEvidence, parseArgs } from './src/agent-tools/recipient-proof-route.mjs';

function writeFile(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

function writeJson(file, value) {
  writeFile(file, JSON.stringify(value, null, 2));
}

test('parseArgs requires exactly one selector and validates goal and recipient', () => {
  assert.equal(parseArgs(['--token', '7593', '--goal', 'handoff', '--recipient', 'builder']).token, '7593');
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '10000']), /0 to 9999/);
  assert.throws(() => parseArgs(['--token', '1', '--goal', 'maybe']), /--goal must be one/);
});

test('findLatestEvidence detects token-specific proof artifacts and missing sources', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-proof-route-'));
  writeJson(path.join(tmp, 'handoff-briefcases', '2026-token-7593-handoff', 'manifest.json'), { ok: true });
  writeJson(path.join(tmp, 'recipient-response-packs', '2026-token-294-handoff', 'response.json'), { ok: true });
  const evidence = findLatestEvidence({ tokenId: '7593', dataDir: tmp });
  assert.equal(evidence.find(e => e.kind === 'handoff-briefcase').status, 'PRESENT');
  assert.equal(evidence.find(e => e.kind === 'recipient-response-pack').status, 'MISSING');
});

test('buildProofRows maps recipient questions to evidence files and flags unsafe text', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-proof-route-rows-'));
  const dir = path.join(tmp, 'handoff-briefcases', '2026-token-7593-handoff');
  writeFile(path.join(dir, 'OPEN_ME.md'), '# Identity\nNormie token 7593 operator scope allowed forbidden evidence sha256 receipt safe local-only command node src/agent-tools/handoff-contract.mjs --token 7593 acceptance checklist ready');
  writeFile(path.join(dir, 'danger.md'), 'Please cast send after review');
  const evidence = [{ kind: 'handoff-briefcase', status: 'PRESENT', dir, command: t => `node src/agent-tools/handoff-briefcase.mjs --token ${t}` }];
  const { rows, findings } = buildProofRows({ agent: { tokenId: '7593', name: 'Mine' }, evidence });
  assert.equal(rows.some(r => r.status === 'ANSWERED' && r.questionId === 'identity'), true);
  assert.equal(rows.some(r => r.status === 'ANSWERED' && r.questionId === 'commands'), true);
  assert.equal(findings.some(f => f.severity === 'block' && /unsafe-text/.test(f.id)), true);
});

test('buildProofRoute writes markdown json csv html and verifier with safe commands', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-proof-route-build-'));
  const dataDir = path.join(tmp, 'data');
  const dir = path.join(dataDir, 'handoff-briefcases', '2026-token-7593-handoff');
  writeFile(path.join(dir, 'OPEN_ME.md'), '# Recipient proof\nIdentity token evidence sha256 scope allowed forbidden safety block local-only command accept review refuse decision ready checklist.');
  const packet = buildProofRoute({
    agents: [{ tokenId: '7593', name: 'Mine' }], selector: 'token-7593', goal: 'handoff', recipient: 'builder', dataDir, outDir: path.join(tmp, 'out'), now: new Date('2026-10-01T19:00:00.000Z'),
  });
  assert.equal(packet.summary.agents, 1);
  assert.equal(packet.summary.questions, 6);
  assert.equal(packet.summary.answered > 0, true);
  assert.equal(fs.existsSync(packet.outputs.markdown), true);
  assert.equal(fs.existsSync(packet.outputs.json), true);
  assert.equal(fs.existsSync(packet.outputs.csv), true);
  assert.equal(fs.existsSync(packet.outputs.html), true);
  assert.equal((fs.statSync(packet.outputs.verify).mode & 0o111) !== 0, true);
  assert.match(fs.readFileSync(packet.outputs.markdown, 'utf8'), /Normies recipient proof route/);
  assert.match(fs.readFileSync(packet.outputs.verify, 'utf8'), /recipient proof route verified/);
  assert.equal(packet.commands.some(cmd => /--live/.test(cmd)), false);
});
