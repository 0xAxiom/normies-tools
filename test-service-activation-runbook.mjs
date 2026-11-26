import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseArgs,
  buildRunbook,
  validateRunbook,
} from './src/agent-tools/service-activation-runbook.mjs';

const brief = {
  schema: 'normies.servicePortfolioBrief.v1',
  generatedAt: '2026-11-26T16:00:00.000Z',
  owner: 'operator',
  decision: 'REVIEW',
  summary: { items: 2, blocked: 0, review: 1, ready: 1, questions: 2 },
  items: [
    {
      tokenId: '7593', status: 'REVIEW', priority: 1,
      attention: 'service evidence is stale for token 7593',
      questions: ['What changed since the newest receipt?'],
      safeCommands: ['node src/agent-tools/service-lifecycle-replay.mjs --token 7593'],
      evidence: { reviewSource: 'data/review.json', reviewSha256: 'a'.repeat(64), approvalTasks: 0 },
      localOnly: true,
    },
    {
      tokenId: '294', status: 'READY', priority: 2,
      attention: 'reverify the local service evidence for token 294',
      questions: ['Which local verifier output should be preserved?'],
      safeCommands: ['node src/agent-tools/service-lifecycle-replay.mjs --token 294'],
      evidence: { reviewSource: 'data/review.json', reviewSha256: 'b'.repeat(64), approvalTasks: 0 },
      localOnly: true,
    },
  ],
  sources: { review: 'data/review.json', reviewSha256: 'c'.repeat(64) },
  nextVerb: 'answer the ranked owner questions',
  boundary: 'Offline portfolio briefing only.',
  localOnly: true,
};

test('parseArgs requires a brief and validates the output mode', () => {
  assert.throws(() => parseArgs([]), /--brief is required/);
  const opts = parseArgs(['--brief', 'brief.json', '--owner', 'builder', '--out', 'out', '--json']);
  assert.match(opts.brief, /brief\.json$/);
  assert.equal(opts.owner, 'builder');
  assert.equal(opts.json, true);
});

test('buildRunbook creates ordered operator phases from the brief', () => {
  const packet = buildRunbook({ brief, now: new Date('2026-11-26T16:30:00.000Z') });
  assert.equal(packet.schema, 'normies.serviceActivationRunbook.v1');
  assert.equal(packet.decision, 'REVIEW');
  assert.deepEqual(packet.phases.map(phase => phase.id), ['orient', 'inspect', 'verify', 'handoff']);
  assert.equal(packet.steps.length, 6);
  const verify = packet.steps.find(step => step.id === 'verify-7593');
  assert.equal(verify.tokenId, '7593');
  assert.match(verify.command, /service-lifecycle-replay/);
});

test('buildRunbook blocks unsafe commands and validates receipt hashes', () => {
  const unsafe = { ...brief, items: [{ ...brief.items[0], safeCommands: ['cast send 0xabc'] }] };
  const packet = buildRunbook({ brief: unsafe });
  assert.equal(packet.decision, 'BLOCK');
  assert.match(packet.blockers.join(' '), /unsafe command/);
  assert.deepEqual(validateRunbook(packet), []);
  assert.notDeepEqual(validateRunbook({ ...packet, sourceSha256: 'bad' }), []);
});
