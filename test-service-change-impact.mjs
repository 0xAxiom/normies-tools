import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildImpact, collectServicePackets, parseArgs, planImpact, validateImpact } from './src/agent-tools/service-change-impact.mjs';

test('parseArgs requires one selector and validates change domains', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.equal(parseArgs(['--token', '7593', '--change', 'receipt']).change, 'receipt');
  assert.deepEqual(parseArgs(['--tokens', '7593,294', '--change', 'all']).tokens, ['7593', '294']);
  assert.throws(() => parseArgs(['--token', '7593', '--change', 'wallet']), /must be one of/);
  assert.throws(() => parseArgs(['--token', 'x']), /tokenId/);
});

test('planImpact identifies affected controls and blocks unsafe evidence', () => {
  const agent = { tokenId: '7593', name: 'Test Normie', type: 'Cat', operator: 'local' };
  const packets = [
    { kind: 'receiptStudio', domain: 'receipt', present: true, path: 'data/service-receipt-studios/demo/receipt-studio.json', status: 'READY', unsafe: false, sha256: 'a'.repeat(64) },
    { kind: 'clientKit', domain: 'client', present: true, path: 'data/service-client-kits/demo/client-kit.json', status: 'BLOCK', unsafe: false, sha256: 'b'.repeat(64) },
    { kind: 'observability', domain: 'observability', present: true, path: 'data/service-observability-rooms/demo/observability-room.json', status: 'READY', unsafe: false, sha256: 'c'.repeat(64) },
  ];
  const lane = planImpact({ agent, packets, change: 'client', now: new Date('2026-11-07T00:00:00.000Z') });
  assert.equal(lane.status, 'BLOCK');
  assert.deepEqual(lane.affectedControls, ['consumer-contract', 'failure-path', 'ownership']);
  assert.ok(lane.blockers.includes('consumer-contract'));
  assert.ok(lane.safeCommands.every(c => c.localOnly && c.beforeLiveAction));
});

test('collectServicePackets produces explicit missing packet rows', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-impact-'));
  const packets = collectServicePackets('7593', dir);
  assert.ok(packets.length >= 10);
  assert.ok(packets.every(p => p.status === 'MISSING'));
});

test('buildImpact writes a portable impact room and verifier', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-impact-out-'));
  const packet = buildImpact({ agents: [{ tokenId: '7593', name: 'Test Normie', type: 'Cat', operator: 'local' }], selector: 'token-7593', change: 'release', out, now: new Date('2026-11-07T00:00:00.000Z') });
  assert.equal(packet.schema, 'normies.serviceChangeImpact.v1');
  assert.equal(validateImpact(packet).length, 0);
  for (const file of ['change-impact.json', 'change-impact.md', 'change-impact.csv', 'index.html', 'safe-change-checklist.sh', 'verify-change-impact.sh']) {
    assert.ok(fs.existsSync(path.join(packet.outputDir, file)), file);
  }
  const saved = JSON.parse(fs.readFileSync(path.join(packet.outputDir, 'change-impact.json'), 'utf8'));
  assert.equal(saved.lanes[0].change, 'release');
});
