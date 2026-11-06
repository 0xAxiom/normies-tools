import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, collectPackets, buildComplianceLane, validateCompliance, writeComplianceRoom } from './src/agent-tools/service-compliance-room.mjs';

test('parseArgs enforces one selector and safe bounds', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.deepEqual(parseArgs(['--token', '7593', '--since-days', '30']).token, '7593');
  assert.deepEqual(parseArgs(['--tokens', '1,2']).tokens, ['1', '2']);
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
});

test('collectPackets finds and hashes token-scoped receipts', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-compliance-'));
  const dir = path.join(tmp, 'service-receipt-studios', '2026-token-7593-service');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'receipt-studio.json'), JSON.stringify({ status: 'PASS', headline: 'contract ready' }));
  const rows = collectPackets({ tokenId: '7593', dataDir: tmp, sinceDays: 3650 });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, 'receiptStudio');
  assert.match(rows[0].sha256, /^[a-f0-9]{64}$/);
});

test('buildComplianceLane exposes missing controls and safe commands', () => {
  const lane = buildComplianceLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: 'operator' },
    packets: [{ kind: 'testbench', path: 'testbench.json', sha256: 'a'.repeat(64), status: 'PASS', unsafe: false }],
    sinceDays: 90,
    now: new Date('2026-11-05T18:00:00Z'),
  });
  assert.equal(lane.status, 'MISSING');
  assert.ok(lane.controls.some(c => c.id === 'identity' && c.status === 'PASS'));
  assert.ok(lane.missingControls.length > 0);
  assert.ok(lane.safeCommands.every(c => !/--live\b|--send\b|--broadcast|PRIVATE_KEY|wallet\.env/i.test(c)));
});

test('validateCompliance rejects unsafe evidence and write emits consumer artifacts', () => {
  const bad = { schema: 'normies.serviceComplianceRoom.v1', lanes: [{ tokenId: '1', status: 'BLOCK', newVerb: 'x', controls: [], packets: [{ path: 'x', sha256: 'bad', unsafe: true }], safeCommands: [] }] };
  assert.match(validateCompliance(bad).join('\n'), /bad packet hash|unsafe packet/);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-compliance-write-'));
  const lane = buildComplianceLane({ agent: { tokenId: '1', name: 'Normie #1', type: 'Unknown', agentId: 'unknown', operator: 'unknown' }, packets: [], sinceDays: 90, now: new Date('2026-11-05T18:00:00Z') });
  const packet = { schema: 'normies.serviceComplianceRoom.v1', generatedAt: '2026-11-05T18:00:00.000Z', selector: 'token-1', status: lane.status, lanes: [lane] };
  assert.deepEqual(validateCompliance(packet), []);
  const out = writeComplianceRoom(packet, tmp);
  for (const f of ['compliance-room.json', 'compliance-room.md', 'compliance-room.csv', 'index.html', 'safe-compliance-commands.sh', 'verify-compliance-room.sh']) assert.ok(fs.existsSync(path.join(out, f)), f);
});
