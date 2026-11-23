import test from 'node:test';
import assert from 'node:assert/strict';
import { buildShiftBrief, parseArgs, validateShiftBrief } from './src/agent-tools/service-shift-brief.mjs';

const lane = (tokenId, status, nextAction, findings = []) => ({
  tokenId: String(tokenId), name: `Normie #${tokenId}`, status, nextAction,
  missing: findings.filter(x => x.startsWith('missing:')),
  stale: findings.filter(x => x.startsWith('stale:')),
  blocked: findings.filter(x => x.startsWith('blocked:')),
  safeCommands: [`node src/agent-tools/service-history.mjs --token ${tokenId}`],
});

const tower = (lanes) => ({
  schema: 'normies.serviceControlTower.v1', generatedAt: '2026-11-22T18:00:00Z',
  selector: 'token-7593', status: 'REVIEW', summary: {}, lanes,
});

const history = (lanes) => ({
  schema: 'normies.serviceHistory.v1', generatedAt: '2026-11-22T18:01:00Z',
  selector: 'token-7593', status: 'REVIEW', lanes,
});

test('parseArgs requires a control tower and accepts optional history', () => {
  const opts = parseArgs(['--tower', 'tower.json', '--history', 'history.json', '--json']);
  assert.match(opts.tower, /normies-tools\/tower\.json$/);
  assert.match(opts.history, /normies-tools\/history\.json$/);
  assert.equal(opts.json, true);
});

test('buildShiftBrief ranks blockers, recurring findings, and safe handoff verbs', () => {
  const packet = buildShiftBrief({
    tower: tower([
      lane('7593', 'BLOCK', 'inspect blocked service evidence', ['blocked:consumer', 'stale:release']),
      lane('6440', 'REVIEW', 'refresh launch evidence', ['missing:launch']),
    ]),
    history: history([
      { tokenId: '7593', name: 'Normie #7593', latestStatus: 'BLOCK', direction: 'degrading', recurringFindings: [{ finding: 'consumer', count: 3 }], nextVerb: 'repair blocked service evidence' },
      { tokenId: '6440', name: 'Normie #6440', latestStatus: 'REVIEW', direction: 'stable', recurringFindings: [{ finding: 'launch', count: 2 }], nextVerb: 'review recurring service findings' },
    ]),
    now: new Date('2026-11-22T19:00:00Z'),
  });
  assert.equal(packet.decision, 'BLOCK');
  assert.equal(packet.summary.lanes, 2);
  assert.equal(packet.summary.blocked, 1);
  assert.equal(packet.items[0].tokenId, '7593');
  assert.equal(packet.items[0].priority, 0);
  assert.match(packet.items[0].handoff, /blocked/i);
  assert.deepEqual(validateShiftBrief(packet), []);
});

test('validation rejects live-action commands and invalid decisions', () => {
  const packet = buildShiftBrief({ tower: tower([lane('1', 'READY', 'verify evidence')]) });
  packet.items[0].safeCommands.push('cast send now');
  assert.match(validateShiftBrief(packet).join('; '), /unsafe command/);
  packet.items[0].safeCommands.pop();
  packet.decision = 'DEPLOY';
  assert.match(validateShiftBrief(packet).join('; '), /invalid decision/);
});
