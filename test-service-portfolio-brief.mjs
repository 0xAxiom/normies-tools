import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPortfolioBrief, parseArgs, validatePortfolioBrief } from './src/agent-tools/service-portfolio-brief.mjs';

test('portfolio brief ranks blocked lanes and carries approval tasks', () => {
  const review = {
    schema: 'normies.servicePortfolioReview.v1',
    generatedAt: '2026-11-25T18:00:00.000Z',
    status: 'REVIEW',
    summary: { lanes: 2, blocked: 1, review: 1, stale: 0, packets: 4, unsafePackets: 0, staleDays: 30 },
    lanes: [
      { tokenId: '7593', status: 'BLOCK', priority: 'BLOCKED', stale: false, packets: 2, blockedPackets: 1, unsafePackets: 0, newestAt: '2026-11-25T17:00:00.000Z', source: 'data/a.json', sha256: 'a'.repeat(64) },
      { tokenId: '8949', status: 'READY', priority: 'READY', stale: false, packets: 2, blockedPackets: 0, unsafePackets: 0, newestAt: '2026-11-25T17:00:00.000Z', source: 'data/b.json', sha256: 'b'.repeat(64) },
    ],
    nextVerbs: ['node src/agent-tools/service-compliance-room.mjs --token 7593'],
    boundary: 'offline only',
  };
  const approval = {
    schema: 'normies.serviceApprovalQueue.v1', status: 'BLOCK', owner: 'operator',
    before: { selector: 'old' }, after: { selector: 'new' },
    summary: { tasks: 1, regressed: 1, added: 0, removed: 0, improved: 0 },
    tasks: [{ tokenId: '7593', normieName: 'Normie #7593', classification: 'regressed', status: 'BLOCK', owner: 'operator', command: 'node src/agent-tools/service-approval-room.mjs --token 7593', nextVerb: 'inspect regressed approval evidence for token 7593', acceptance: 'rerun locally', liveAction: false }],
  };
  const brief = buildPortfolioBrief({ review, approval, owner: 'operator', now: new Date('2026-11-25T19:00:00.000Z') });
  assert.equal(brief.schema, 'normies.servicePortfolioBrief.v1');
  assert.equal(brief.decision, 'BLOCK');
  assert.equal(brief.summary.items, 2);
  assert.equal(brief.items[0].tokenId, '7593');
  assert.match(brief.items[0].attention, /blocked|regressed/i);
  assert.ok(brief.items[0].safeCommands.some(command => command.includes('service-approval-room')));
  assert.deepEqual(validatePortfolioBrief(brief), []);
});

test('portfolio brief rejects invalid owner and selector parser rejects missing review', () => {
  assert.throws(() => buildPortfolioBrief({ review: { schema: 'bad' }, owner: 'intruder' }), /owner|schema/i);
  assert.throws(() => parseArgs([]), /--review is required/);
});
