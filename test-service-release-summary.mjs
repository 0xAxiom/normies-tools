import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildReleaseSummary, validateReleaseSummary, parseArgs } from './src/agent-tools/service-release-summary.mjs';

function writePacket(root, name, packet) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'service-release.json'), JSON.stringify(packet, null, 2) + '\n');
}

const lane = (tokenId, status, train = 'beta', gates = []) => ({
  tokenId: String(tokenId), normieName: `Normie #${tokenId}`, status, train,
  priority: status === 'BLOCK' ? 'P0' : 'P3',
  releaseTitle: `${train} release room`,
  releaseNotes: { headline: `Normie #${tokenId} service ${train} packet is ${status}`, requestCount: 2, evidenceSummary: [`risk:service-risk.json`] },
  rollbackPlan: { freezeRule: 'Hold live action until accepted.', rollbackSteps: ['Revert the proposed files.'] },
  recipientUpdate: `Normie #${tokenId} local release status: ${status}.`,
  gates,
  safeCommands: ['node src/agent-tools/service-risk-register.mjs --token 7593 --stage pilot'],
  evidenceFiles: [{ kind: 'risk', path: 'data/service-risk-registers/token-7593/risk-register.json', sha256: 'a'.repeat(64), bytes: 10 }],
});

test('parseArgs supports default root and filters', () => {
  const args = parseArgs(['--root', 'data/service-release-rooms', '--status', 'BLOCK', '--train', 'stable', '--out', 'out']);
  assert.equal(args.status, 'BLOCK');
  assert.equal(args.train, 'stable');
});

test('buildReleaseSummary ranks blocked lanes and derives next safe actions', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-release-summary-'));
  writePacket(root, 'token-7593', { schema: 'normies.serviceReleaseRoom.v1', generatedAt: '2026-11-19T10:00:00Z', selector: 'token-7593', lanes: [lane(7593, 'BLOCK', 'stable', [{ id: 'risk', status: 'BLOCK', title: 'risk', why: 'unsafe', safeCommand: 'node safe.mjs' }])] });
  writePacket(root, 'token-294', { schema: 'normies.serviceReleaseRoom.v1', generatedAt: '2026-11-19T11:00:00Z', selector: 'token-294', lanes: [lane(294, 'REVIEW') ] });
  const packet = buildReleaseSummary({ root, now: new Date('2026-11-19T12:00:00Z') });
  assert.equal(packet.summary.lanes, 2);
  assert.equal(packet.summary.blocked, 1);
  assert.equal(packet.lanes[0].status, 'BLOCK');
  assert.equal(packet.lanes[0].nextAction, 'repair release gates before review');
  assert.deepEqual(validateReleaseSummary(packet), []);
});

test('buildReleaseSummary writes a portable review packet and verifier', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-release-summary-files-'));
  writePacket(root, 'token-7593', { schema: 'normies.serviceReleaseRoom.v1', generatedAt: '2026-11-19T10:00:00Z', selector: 'token-7593', lanes: [lane(7593, 'READY')] });
  const out = path.join(root, 'out');
  const packet = buildReleaseSummary({ root, out, now: new Date('2026-11-19T12:00:00Z') });
  for (const file of ['release-summary.json', 'release-summary.md', 'release-summary.csv', 'index.html', 'verify-release-summary.sh']) assert.ok(fs.existsSync(path.join(out, file)), file);
  const run = spawnSync('sh', ['verify-release-summary.sh'], { cwd: out, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

test('validateReleaseSummary rejects unsafe commands', () => {
  const packet = { schema: 'normies.serviceReleaseSummary.v1', summary: { lanes: 1 }, lanes: [{ tokenId: '1', status: 'READY', nextAction: 'none', safeCommands: ['cast send 0x0'] }] };
  assert.match(validateReleaseSummary(packet).join('; '), /unsafe/);
});
