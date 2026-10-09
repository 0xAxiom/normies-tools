import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs, buildChangeLane, buildChangeRoom, validateChangeRoom } from './src/agent-tools/service-change-request-room.mjs';

test('parseArgs requires one selector and validates mode and owner', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one selector/);
  const opts = parseArgs(['--token', '7593', '--mode', 'support', '--owner', 'operator']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.mode, 'support');
  assert.equal(opts.owner, 'operator');
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--mode', 'moon']), /--mode/);
  assert.throws(() => parseArgs(['--token', '1', '--owner', 'trader']), /--owner/);
});

test('buildChangeLane creates review requests when support and risk evidence are missing', () => {
  const lane = buildChangeLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    evidence: { dirs: {}, files: [] },
    mode: 'reliability',
    owner: 'operator',
    now: new Date('2026-10-08T00:00:00Z'),
  });
  assert.equal(lane.status, 'REVIEW');
  assert.ok(lane.requests.some(r => r.id === 'create-support-source'));
  assert.ok(lane.requests.some(r => r.id === 'add-risk-register'));
  assert.ok(lane.requests.some(r => r.id === 'define-observability-signals'));
  assert.ok(lane.implementationPlan.liveBoundary.includes('No signing'));
});

test('buildChangeRoom writes packet artifacts and verifier from complete local evidence', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-change-room-'));
  const dataDir = path.join(tmp, 'data');
  const mk = (dir, file, body) => {
    const full = path.join(dataDir, dir, '2026-10-08-token-7593');
    fs.mkdirSync(full, { recursive: true });
    fs.writeFileSync(path.join(full, file), JSON.stringify(body));
  };
  mk('service-support-desks', 'support-desk.json', { summary: { status: 'READY' }, tickets: [{ id: 'support-ready' }] });
  mk('service-risk-registers', 'risk-register.json', { summary: { status: 'READY' }, risks: [] });
  mk('service-observability-rooms', 'observability-room.json', { status: 'READY', signals: [{ id: 'latency' }] });
  mk('service-pilot-rooms', 'pilot-room.json', { status: 'READY', trials: [{ id: 'trial' }] });
  mk('service-acceptance-reviews', 'acceptance-review.json', { summary: { status: 'ACCEPT' }, lanes: [] });
  mk('service-client-kits', 'client-kit.json', { status: 'READY', fixtures: [] });

  const result = buildChangeRoom({
    agents: [{ tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', registeredBy: '0xoperator' }],
    selector: 'token-7593',
    mode: 'launch',
    owner: 'operator',
    dataDir,
    outDir: path.join(tmp, 'out'),
    now: new Date('2026-10-08T00:00:00Z'),
  });

  assert.equal(result.packet.summary.tokens, 1);
  assert.equal(result.packet.summary.status, 'READY');
  assert.ok(fs.existsSync(path.join(result.dir, 'change-requests.json')));
  assert.ok(fs.existsSync(path.join(result.dir, 'change-requests.csv')));
  assert.ok(fs.existsSync(path.join(result.dir, 'implementation-plan.md')));
  assert.ok(fs.existsSync(path.join(result.dir, 'verify-change-requests.sh')));
  assert.equal(validateChangeRoom(result.packet).ok, true);
});
