import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseArgs,
  assessWindow,
  buildWindow,
  validateWindow,
} from './src/agent-tools/service-change-window.mjs';

const evidence = (kind, status = 'READY', extra = {}) => ({
  kind,
  present: true,
  status,
  unsafe: false,
  sha256: 'b'.repeat(64),
  path: `data/${kind}/token-7593/packet.json`,
  ...extra,
});

const ready = [
  evidence('change-impact'),
  evidence('dependency-map'),
  evidence('launch-readiness'),
  evidence('rollback'),
  evidence('observability'),
  evidence('continuity'),
];

test('parseArgs requires one selector and validates window minutes', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '7593', '--window-minutes', '0']), /1 to 1440/);
  const opts = parseArgs(['--token', '7593', '--window-minutes', '45', '--json']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.windowMinutes, 45);
  assert.equal(opts.json, true);
});

test('assessWindow produces ordered checkpoints for ready evidence', () => {
  const result = assessWindow({
    agent: { tokenId: '7593', name: 'Test Normie' },
    evidence: ready,
    windowMinutes: 45,
    now: new Date('2026-11-12T03:00:00Z'),
  });
  assert.equal(result.status, 'GO');
  assert.equal(result.checkpoints.length, 5);
  assert.equal(result.checkpoints[0].id, 'preflight');
  assert.equal(result.checkpoints.at(-1).id, 'closeout');
  assert.ok(result.freezeConditions.includes('new unsafe command or stale receipt'));
});

test('assessWindow holds when evidence is missing or review-state', () => {
  const result = assessWindow({
    agent: { tokenId: '7593', name: 'Test Normie' },
    evidence: ready.map(item => item.kind === 'rollback' ? { ...item, status: 'REVIEW' } : item).filter(item => item.kind !== 'continuity'),
    windowMinutes: 30,
  });
  assert.equal(result.status, 'HOLD');
  assert.match(result.reason, /rollback|continuity/);
});

test('buildWindow validates evidence hashes and fail-closes unsafe evidence', () => {
  const packet = buildWindow({
    agents: [{ tokenId: '7593', name: 'Test Normie', type: 'Human', operator: 'local' }],
    evidenceByToken: new Map([['7593', ready]]),
    selector: 'token-7593',
    windowMinutes: 45,
    now: new Date('2026-11-12T03:00:00Z'),
  });
  assert.deepEqual(validateWindow(packet), []);
  assert.equal(packet.decision, 'GO');
  const unsafe = buildWindow({
    agents: [{ tokenId: '7593', name: 'Test Normie' }],
    evidenceByToken: new Map([['7593', ready.map(item => item.kind === 'observability' ? { ...item, unsafe: true } : item)]]),
    selector: 'token-7593',
    windowMinutes: 45,
  });
  assert.equal(unsafe.decision, 'BLOCK');
  assert.match(validateWindow({ ...packet, lanes: [{ ...packet.lanes[0], evidence: [{ ...ready[0], sha256: 'bad' }] }] }).join(';'), /bad evidence hash/);
});
