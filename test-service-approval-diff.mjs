import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApprovalDiff, parseArgs, validateApprovalDiff } from './src/agent-tools/service-approval-diff.mjs';

const lane = (tokenId, decision, status = decision === 'BLOCK' ? 'BLOCK' : decision === 'REVIEW' ? 'REVIEW' : 'READY') => ({
  tokenId, normieName: `Normie #${tokenId}`, status, decision,
  nextVerb: 'local review',
  inputs: [],
});

const packet = (lanes, generatedAt) => ({
  schema: 'normies.serviceApprovalRoom.v1', generatedAt,
  selector: 'token-set', decision: lanes.some(x => x.decision === 'BLOCK') ? 'BLOCK' : lanes.some(x => x.decision === 'REVIEW') ? 'REVIEW' : 'APPROVE',
  lanes,
});

test('parseArgs requires two approval packet paths', () => {
  assert.throws(() => parseArgs([]), /--before and --after/);
  const parsed = parseArgs(['--before', 'before.json', '--after', 'after.json', '--json']);
  assert.ok(parsed.before.endsWith('/before.json'));
  assert.ok(parsed.after.endsWith('/after.json'));
  assert.equal(parsed.json, true);
});

test('buildApprovalDiff classifies added removed improved regressed and unchanged lanes', () => {
  const before = packet([
    lane('1', 'APPROVE'), lane('2', 'REVIEW'), lane('3', 'BLOCK'), lane('4', 'APPROVE'),
  ], '2026-11-23T08:00:00Z');
  const after = packet([
    lane('1', 'REVIEW'), lane('2', 'APPROVE'), lane('3', 'REVIEW'), lane('5', 'APPROVE'),
  ], '2026-11-24T08:00:00Z');
  const diff = buildApprovalDiff({ before, after });
  assert.deepEqual(diff.summary, { added: 1, removed: 1, improved: 2, regressed: 1, unchanged: 0 });
  assert.equal(diff.byToken['1'].classification, 'regressed');
  assert.equal(diff.byToken['2'].classification, 'improved');
  assert.equal(diff.byToken['3'].classification, 'improved');
  assert.equal(diff.byToken['5'].classification, 'added');
});

test('validateApprovalDiff rejects unsafe live authority and bad classifications', () => {
  const diff = buildApprovalDiff({ before: packet([lane('1', 'APPROVE')], '2026-11-23T00:00:00Z'), after: packet([lane('1', 'APPROVE')], '2026-11-24T00:00:00Z') });
  assert.deepEqual(validateApprovalDiff(diff), []);
  diff.rows[0].classification = 'deploy now';
  assert.ok(validateApprovalDiff(diff).some(x => /classification/.test(x)));
  diff.rows[0].nextVerb = 'cast send now';
  assert.ok(validateApprovalDiff(diff).some(x => /unsafe/.test(x)));
});
