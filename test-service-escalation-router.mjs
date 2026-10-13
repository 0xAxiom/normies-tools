import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs, buildEscalationLane, validateEscalationPacket, writeEscalationPacket, evidenceSnapshot } from './src/agent-tools/service-escalation-router.mjs';

test('parseArgs requires one selector and validates severity audience mode', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one selector/);
  const opts = parseArgs(['--token', '7593', '--severity', 'degraded', '--audience', 'operator', '--mode', 'service']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.severity, 'degraded');
  assert.equal(opts.audience, 'operator');
  assert.equal(opts.mode, 'service');
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--severity', 'panic']), /--severity/);
  assert.throws(() => parseArgs(['--token', '1', '--mode', 'trading']), /--mode/);
});

test('buildEscalationLane routes blocked evidence to human escalation', () => {
  const lane = buildEscalationLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    evidence: [
      { kind: 'support', present: true, path: 'data/support/support-desk.json', sha256: 'abc', status: 'BLOCK', signals: [{ id: 'support_context', source: 'support' }], unsafe: false },
      { kind: 'risk', present: true, path: 'data/risk/risk-register.json', sha256: 'def', status: 'READY', signals: [], unsafe: false },
      { kind: 'observability', present: false, path: null, sha256: null, status: 'MISSING', signals: [], unsafe: false },
    ],
    severity: 'blocked',
    audience: 'operator',
    mode: 'service',
    now: new Date('2026-10-12T12:00:00Z'),
  });
  assert.equal(lane.status, 'ESCALATE');
  assert.equal(lane.route, 'ESCALATE_TO_OPERATOR');
  assert.ok(lane.contactPlan.length >= 2);
  assert.ok(lane.safeCommands.every(cmd => !cmd.includes('--live')));
});

test('buildEscalationLane blocks unsafe evidence language', () => {
  const lane = buildEscalationLane({
    agent: { tokenId: '294', name: 'Goire', type: 'Human', agentId: '33000', operator: '0xoperator' },
    evidence: [
      { kind: 'support', present: true, path: 'bad.json', sha256: 'abc', status: 'READY', signals: [], unsafe: true },
      { kind: 'risk', present: true, path: 'risk.json', sha256: 'def', status: 'READY', signals: [], unsafe: false },
    ],
    severity: 'routine',
    audience: 'builder',
    mode: 'handoff',
    now: new Date('2026-10-12T12:00:00Z'),
  });
  assert.equal(lane.status, 'BLOCK');
  assert.equal(lane.route, 'DO_NOT_ROUTE_LIVE');
  const packet = { schema: 'normies.serviceEscalationRouter.v1', generatedAt: '2026-10-12T12:00:00.000Z', selector: 'token-294', severity: 'routine', audience: 'builder', mode: 'handoff', status: lane.status, lanes: [lane] };
  assert.match(validateEscalationPacket(packet).join('\n'), /unsafe evidence language/);
});

test('evidenceSnapshot reads latest local packets and marks missing classes', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-escalation-evidence-'));
  const dir = path.join(tmp, 'service-support-desks', '2026-10-12-token-7593-service');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'support-desk.json'), JSON.stringify({ status: 'REVIEW', tickets: [{ title: 'recipient handoff review' }] }));
  const evidence = evidenceSnapshot('7593', tmp);
  const support = evidence.find(e => e.kind === 'support');
  const risk = evidence.find(e => e.kind === 'risk');
  assert.equal(support.present, true);
  assert.equal(support.status, 'REVIEW');
  assert.equal(risk.present, false);
});

test('writeEscalationPacket writes all artifacts and verifier', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-escalation-router-'));
  const lane = buildEscalationLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    evidence: [{ kind: 'support', present: true, path: 'support.json', sha256: 'abc', status: 'READY', signals: [], unsafe: false }, { kind: 'risk', present: true, path: 'risk.json', sha256: 'def', status: 'READY', signals: [], unsafe: false }],
    severity: 'routine',
    audience: 'recipient',
    mode: 'renewal',
    now: new Date('2026-10-12T12:00:00Z'),
  });
  const packet = { schema: 'normies.serviceEscalationRouter.v1', generatedAt: '2026-10-12T12:00:00.000Z', selector: 'token-7593', severity: 'routine', audience: 'recipient', mode: 'renewal', status: lane.status, lanes: [lane] };
  assert.deepEqual(validateEscalationPacket(packet), []);
  const dir = writeEscalationPacket(packet, tmp);
  for (const file of ['escalation-router.json', 'README.md', 'escalation-route.md', 'escalation-route.csv', 'safe-escalation-commands.sh', 'index.html', 'verify-escalation-router.sh']) {
    assert.ok(fs.existsSync(path.join(dir, file)), file);
  }
});
