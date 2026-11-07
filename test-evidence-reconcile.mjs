import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildReconciliation, parseArgs, reconcile } from './src/agent-tools/evidence-reconcile.mjs';

test('parseArgs enforces one selector and safe token ids', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.equal(parseArgs(['--token', '7593']).token, '7593');
  assert.equal(parseArgs(['--all', '--limit', '3']).limit, 3);
  assert.throws(() => parseArgs(['--token', '0xabc']), /numeric tokenId/);
});

test('reconcile classifies missing evidence, stale packets, and unsafe commands', () => {
  const packet = { kind: 'owner-kits', tokenIds: ['7593'], unsafe: [], stale: false, directory: 'data/owner-kits/demo', packet: 'demo', fileCount: 2, latestAt: '2026-11-06T00:00:00.000Z', safetyMarkers: ['local-only'], hashes: [] };
  const result = reconcile({ packets: [packet], tokenIds: ['7593'], now: new Date('2026-11-06T12:00:00.000Z') });
  assert.equal(result.rows[0].status, 'REVIEW');
  assert.ok(result.rows[0].missing.includes('handoff'));
  packet.unsafe = ['live-flag'];
  assert.equal(reconcile({ packets: [packet], tokenIds: ['7593'] }).rows[0].status, 'BLOCK');
});

test('buildReconciliation writes a portable user-facing reconciliation room', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-reconcile-'));
  const result = buildReconciliation({ token: '7593', out });
  assert.equal(result.payload.summary.tokens, 1);
  for (const file of ['reconciliation.json', 'reconciliation.md', 'reconciliation.csv', 'index.html']) {
    assert.ok(fs.existsSync(path.join(result.outDir, file)), file);
  }
  const json = JSON.parse(fs.readFileSync(path.join(result.outDir, 'reconciliation.json'), 'utf8'));
  assert.equal(json.rows[0].tokenId, '7593');
});
