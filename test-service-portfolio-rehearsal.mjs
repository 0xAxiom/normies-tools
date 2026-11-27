import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRehearsal, parseArgs, validateRehearsal } from './src/agent-tools/service-portfolio-rehearsal.mjs';

const reviews = [
  { file: 'review-a.json', packet: { generatedAt: '2026-11-25T00:00:00Z', lanes: [
    { tokenId: '7593', name: 'Normie 7593', status: 'READY', priority: 'NORMAL', sha256: 'a'.repeat(64), nextVerb: 'verify service evidence' },
    { tokenId: '294', name: 'Normie 294', status: 'REVIEW', priority: 'STALE', sha256: 'b'.repeat(64), nextVerb: 'review service evidence' },
  ] } },
  { file: 'review-b.json', packet: { generatedAt: '2026-11-26T00:00:00Z', lanes: [
    { tokenId: '7593', name: 'Normie 7593', status: 'REVIEW', priority: 'STALE', sha256: 'c'.repeat(64), nextVerb: 'refresh service evidence' },
    { tokenId: '294', name: 'Normie 294', status: 'BLOCK', priority: 'BLOCKED', sha256: 'd'.repeat(64), nextVerb: 'repair service evidence' },
  ] } },
];

test('parseArgs requires a rehearsal selector and validates limits', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '10000']), /0 to 9999/);
  assert.deepEqual(parseArgs(['--token', '7593', '--steps', '4']).steps, 4);
});

test('buildRehearsal turns portfolio history into ordered safe checkpoints', () => {
  const packet = buildRehearsal({ reviews, selector: 'token-7593', token: '7593', steps: 4, now: new Date('2026-11-26T01:00:00Z') });
  assert.equal(packet.schema, 'normies.servicePortfolioRehearsal.v1');
  assert.equal(packet.status, 'REVIEW');
  assert.equal(packet.summary.checkpoints, 4);
  assert.equal(packet.lanes[0].tokenId, '7593');
  assert.match(packet.lanes[0].checkpoints[0].verb, /inspect|verify/);
  assert.equal(packet.localOnly, true);
  assert.deepEqual(validateRehearsal(packet), []);
});

test('validateRehearsal rejects unsafe commands and malformed checkpoints', () => {
  const packet = { schema: 'normies.servicePortfolioRehearsal.v1', status: 'REVIEW', localOnly: true, lanes: [{ tokenId: '7593', status: 'REVIEW', checkpoints: [{ id: 'x', verb: 'cast send now', command: 'cast send now' }] }] };
  assert.match(validateRehearsal(packet).join(';'), /unsafe/);
});
