import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs, buildSupportDeskLane, buildSupportDesk, validateSupportDesk } from './src/agent-tools/service-support-desk.mjs';

test('parseArgs requires one selector and validates channel and severity', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one selector/);
  const opts = parseArgs(['--token', '7593', '--channel', 'operator', '--severity', 'degraded']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.channel, 'operator');
  assert.equal(opts.severity, 'degraded');
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--channel', 'sms']), /--channel/);
  assert.throws(() => parseArgs(['--token', '1', '--severity', 'moon']), /--severity/);
});

test('buildSupportDeskLane creates escalation tickets when recovery evidence is missing', () => {
  const lane = buildSupportDeskLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    evidence: { dirs: {}, files: [] },
    channel: 'operator',
    severity: 'outage',
    now: new Date('2026-10-08T00:00:00Z'),
  });
  assert.equal(lane.status, 'BLOCK');
  assert.ok(lane.tickets.some(t => t.id === 'missing-recovery-playbook' && t.priority === 'P0'));
  assert.ok(lane.responseTemplates.some(t => t.audience === 'operator'));
  assert.ok(lane.safeCommands.some(c => c.includes('service-recovery-room')));
});

test('buildSupportDesk writes desk artifacts and verifier from complete local evidence', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-support-desk-'));
  const dataDir = path.join(tmp, 'data');
  const mk = (dir, file, body) => {
    const full = path.join(dataDir, dir, '2026-10-08-token-7593');
    fs.mkdirSync(full, { recursive: true });
    fs.writeFileSync(path.join(full, file), JSON.stringify(body));
  };
  mk('service-observability-rooms', 'observability-room.json', { status: 'READY', signals: [{ id: 'receipt_latency' }] });
  mk('service-recovery-rooms', 'recovery-room.json', { status: 'READY', steps: [{ id: 'rollback' }] });
  mk('service-incident-drills', 'incident-drill.json', { scenarios: [{ id: 'outage' }] });
  mk('service-risk-registers', 'risk-register.json', { summary: { status: 'READY' }, risks: [] });
  mk('service-acceptance-reviews', 'acceptance-review.json', { summary: { status: 'ACCEPT' }, lanes: [] });

  const result = buildSupportDesk({
    agents: [{ tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', registeredBy: '0xoperator' }],
    selector: 'token-7593',
    channel: 'operator',
    severity: 'degraded',
    dataDir,
    outDir: path.join(tmp, 'out'),
    now: new Date('2026-10-08T00:00:00Z'),
  });

  assert.equal(result.packet.summary.tokens, 1);
  assert.equal(result.packet.summary.status, 'READY');
  assert.ok(fs.existsSync(path.join(result.dir, 'support-desk.json')));
  assert.ok(fs.existsSync(path.join(result.dir, 'support-tickets.csv')));
  assert.ok(fs.existsSync(path.join(result.dir, 'response-templates.md')));
  assert.ok(fs.existsSync(path.join(result.dir, 'verify-support-desk.sh')));
  assert.equal(validateSupportDesk(result.packet).ok, true);
});
