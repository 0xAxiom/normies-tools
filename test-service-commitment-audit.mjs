import test from 'node:test';
import assert from 'node:assert/strict';
import { auditCloseout, parseArgs, validateAudit } from './src/agent-tools/service-commitment-audit.mjs';

const row = (overrides = {}) => ({
  id: 'commit-1', order: 1, tokenId: '7593', owner: 'operator', title: 'Keep receipt evidence current',
  closeout: 'CLOSED', nextVerb: 'archive receipt', evidencePresent: true,
  sourcePath: 'data/service-commitment-acceptances/acceptance.json', sourceSha256: 'a'.repeat(64), ...overrides,
});
const closeout = (overrides = {}) => ({
  schema: 'normies.serviceCommitmentCloseout.v1', generatedAt: '2026-12-16T03:00:00.000Z', status: 'CLOSED',
  summary: { commitments: 1, closed: 1, review: 0, blocked: 0, missingEvidence: 0 }, commitments: [row()],
  localOnly: true,
  safeBoundary: 'Offline closeout receipt only. This packet does not authorize wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast activity.',
  ...overrides,
});

test('parseArgs uses the default root and accepts an explicit closeout', () => {
  const defaults = parseArgs([]);
  assert.equal(defaults.closeout, null);
  const opts = parseArgs(['--closeout', 'packet.json', '--max-age-days', '14', '--json']);
  assert.equal(opts.closeout.endsWith('/packet.json'), true);
  assert.equal(opts.maxAgeDays, 14);
  assert.equal(opts.json, true);
});

test('auditCloseout identifies clean evidence and stale rows', () => {
  const clean = auditCloseout({ closeout: closeout(), now: new Date('2026-12-16T04:00:00.000Z'), maxAgeDays: 30 });
  assert.equal(clean.status, 'READY');
  assert.equal(clean.summary.clean, 1);
  const stale = auditCloseout({ closeout: closeout({ generatedAt: '2026-10-01T00:00:00.000Z' }), now: new Date('2026-12-16T04:00:00.000Z'), maxAgeDays: 30 });
  assert.equal(stale.status, 'REVIEW');
  assert.equal(stale.summary.stale, 1);
});

test('auditCloseout fails closed on missing or unsafe evidence', () => {
  const packet = auditCloseout({ closeout: closeout({ commitments: [row({ evidencePresent: false, sourcePath: '' }), row({ id: 'commit-2', title: 'Do not cast send', command: 'cast send now' })] }) });
  assert.equal(packet.status, 'BLOCK');
  assert.equal(packet.summary.blocked, 2);
  assert.ok(packet.findings.every(f => f.severity === 'BLOCK'));
});

test('validateAudit rejects missing boundary and bad finding severity', () => {
  const packet = auditCloseout({ closeout: closeout() });
  assert.deepEqual(validateAudit(packet), []);
  assert.match(validateAudit({ ...packet, safeBoundary: 'local report' }).join(';'), /negative authority boundary/);
  assert.match(validateAudit({ ...packet, findings: [{ severity: 'NOPE' }] }).join(';'), /bad finding severity/);
});
