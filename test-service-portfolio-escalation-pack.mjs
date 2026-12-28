import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEscalationPack, parseArgs, validateEscalationPack } from './src/agent-tools/service-portfolio-escalation-pack.mjs';

const source = { path: 'data/shift/shift-handoff.json', sha256: 'a'.repeat(64) };

test('requires a saved shift handoff packet', () => {
  assert.throws(() => buildEscalationPack({ root: '/tmp/not-used' }), /required/);
});

test('validates an escalation packet and rejects unsafe rows', () => {
  const packet = {
    schema: 'normies.servicePortfolioEscalationPack.v1',
    generatedAt: '2026-12-28T16:43:00.000Z',
    owner: 'melted',
    status: 'URGENT',
    summary: { escalations: 1, attention: 0, rows: 1 },
    rows: [{ tokenId: '7593', severity: 'URGENT', route: 'ESCALATE', priority: 'P0', status: 'BLOCK', nextVerb: 'contain', acknowledgement: 'OWNER_REQUIRED', ownerQuestion: 'What is blocked?', reason: 'Contain unsafe evidence.', safeCommand: 'node src/agent-tools/service-portfolio-review.mjs --token 7593' }],
    sources: { shiftHandoff: source },
    localOnly: true,
    boundary: 'Offline escalation packaging only. This packet routes local evidence, not wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
  };
  assert.deepEqual(validateEscalationPack(packet), []);
  assert.notDeepEqual(validateEscalationPack({ ...packet, rows: [{ ...packet.rows[0], safeCommand: 'cast send 0xabc' }] }), []);
});

test('parseArgs bounds the queue and preserves owner', () => {
  assert.deepEqual(parseArgs(['--owner', 'ops', '--limit', '4', '--json']), {
    root: process.cwd() + '/data', out: process.cwd() + '/data/service-portfolio-escalation-packs', owner: 'ops', limit: 4, json: true, help: false,
  });
});
