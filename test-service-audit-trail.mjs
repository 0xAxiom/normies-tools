import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs, collectAuditEntries, buildAuditLane, validateAuditTrail, writeAuditTrail } from './src/agent-tools/service-audit-trail.mjs';

test('parseArgs requires one selector and validates scope audience window', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one selector/);
  const opts = parseArgs(['--token', '7593', '--scope', 'service', '--audience', 'operator', '--since-days', '30']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.scope, 'service');
  assert.equal(opts.audience, 'operator');
  assert.equal(opts.sinceDays, 30);
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--scope', 'trading']), /--scope/);
  assert.throws(() => parseArgs(['--token', '1', '--audience', 'botnet']), /--audience/);
});

test('collectAuditEntries finds token-scoped service receipts and hashes them', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-audit-'));
  const dir = path.join(tmp, 'service-risk-registers', '2026-10-13-token-7593-service');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'risk-register.json'), JSON.stringify({ status: 'REVIEW', headline: 'risk receipt ready' }));
  const entries = collectAuditEntries({ tokenId: '7593', dataDir: tmp, sinceDays: 3650 });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].kind, 'riskRegister');
  assert.equal(entries[0].status, 'REVIEW');
  assert.match(entries[0].sha256, /^[a-f0-9]{64}$/);
  assert.match(entries[0].summary, /risk receipt ready/);
});

test('buildAuditLane reports transitions, gaps, and local-only commands', () => {
  const lane = buildAuditLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    entries: [
      { kind: 'testbench', status: 'READY', modifiedAt: '2026-10-12T00:00:00.000Z', path: 'a.json', sha256: 'a'.repeat(64), bytes: 10, unsafe: false, summary: 'ready' },
      { kind: 'supportDesk', status: 'BLOCK', modifiedAt: '2026-10-13T00:00:00.000Z', path: 'b.json', sha256: 'b'.repeat(64), bytes: 20, unsafe: false, summary: 'blocked' },
    ],
    sinceDays: 90,
    scope: 'service',
    audience: 'builder',
    now: new Date('2026-10-13T12:00:00Z'),
  });
  assert.equal(lane.status, 'BLOCK');
  assert.equal(lane.transitions.length, 2);
  assert.ok(lane.gaps.some(g => g.kind === 'receiptStudio'));
  assert.ok(lane.safeCommands.every(cmd => !/--live\b|--send\b|--broadcast|PRIVATE_KEY|wallet\.env/i.test(cmd)));
});

test('validateAuditTrail rejects unsafe entries and bad schema', () => {
  assert.match(validateAuditTrail({ schema: 'wrong', lanes: [] }).join('\n'), /bad schema/);
  const packet = { schema: 'normies.serviceAuditTrail.v1', lanes: [{ tokenId: '1', status: 'BLOCK', newVerb: 'audit', entries: [{ path: 'x', sha256: 'abc', modifiedAt: 'now', unsafe: true }], safeCommands: [] }] };
  assert.match(validateAuditTrail(packet).join('\n'), /unsafe entry/);
});

test('writeAuditTrail writes review artifacts and verifier', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-audit-write-'));
  const lane = buildAuditLane({
    agent: { tokenId: '294', name: 'Goire', type: 'Human', agentId: '32340', operator: '0xoperator' },
    entries: [{ kind: 'testbench', status: 'READY', modifiedAt: '2026-10-13T00:00:00.000Z', path: 'service-testbench.json', sha256: 'c'.repeat(64), bytes: 10, unsafe: false, summary: 'ok' }],
    sinceDays: 90,
    scope: 'service',
    audience: 'recipient',
    now: new Date('2026-10-13T12:00:00Z'),
  });
  const packet = { schema: 'normies.serviceAuditTrail.v1', generatedAt: '2026-10-13T12:00:00.000Z', selector: 'token-294', scope: 'service', audience: 'recipient', sinceDays: 90, status: lane.status, lanes: [lane] };
  assert.deepEqual(validateAuditTrail(packet), []);
  const dir = writeAuditTrail(packet, tmp);
  for (const file of ['audit-trail.json', 'audit-trail.md', 'audit-trail.csv', 'index.html', 'safe-audit-commands.sh', 'verify-audit-trail.sh', 'README.md']) {
    assert.ok(fs.existsSync(path.join(dir, file)), file);
  }
});
