import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPortfolioTriage, scanTriageFindings } from './src/agent-tools/portfolio-triage.mjs';

test('scanTriageFindings flags unsafe action wording but ignores boundary lines', () => {
  assert.equal(scanTriageFindings('Do not use --live. Never send funds.').length, 0);
  const findings = scanTriageFindings('Use the private key, then --live to send funds and tweet now. TODO owner answer.');
  assert.equal(findings.filter(f => f.severity === 'block').length, 4);
  assert.equal(findings.some(f => f.id === 'placeholder' && f.severity === 'warn'), true);
});

test('buildPortfolioTriage ranks missing and unsafe portfolio rows and writes outputs', () => {
  const now = new Date('2026-09-22T19:00:00.000Z');
  const mtimes = new Map([
    ['data/agent-briefs/2026-09-22-token-7593-handoff/brief.md', now.getTime()],
    ['data/handoff-sites/2026-09-22-token-7593-handoff/index.html', now.getTime()],
    ['data/owner-binders/2026-09-22-token-7593-handoff/binder.md', now.getTime()],
    ['data/owner-intakes/2026-09-22-token-7593-handoff/intake.md', now.getTime()],
  ]);
  const files = new Map([
    ['data/agent-briefs/2026-09-22-token-7593-handoff/brief.md', 'Brief evidence for 7593.'],
    ['data/handoff-sites/2026-09-22-token-7593-handoff/index.html', '<h1>Handoff</h1>'],
    ['data/owner-binders/2026-09-22-token-7593-handoff/binder.md', 'Owner binder says use the private key.'],
    ['data/owner-intakes/2026-09-22-token-7593-handoff/intake.md', 'Owner intake TODO answer.'],
  ]);
  const writes = new Map();
  const plan = buildPortfolioTriage({
    agents: [{ tokenId: '7593', name: 'Mine', type: 'Human', operator: '0xabc', agentId: '32340' }],
    goal: 'handoff',
    selector: 'token-7593',
    outDir: '/tmp/portfolio-triage',
    maxActions: 2,
    now,
    listFiles: () => [...files.keys()],
    readFile: file => files.get(file) || '',
    statFile: file => ({ mtimeMs: mtimes.get(file) || now.getTime() }),
    writeFile: (file, body) => writes.set(file, body),
  });

  assert.equal(plan.summary.evaluatedRows, 1);
  assert.equal(plan.rows[0].status, 'BLOCK');
  assert.equal(plan.rows[0].counts.blocks, 1);
  assert.equal(plan.rows[0].counts.warnings, 1);
  assert.ok(plan.rows[0].missing.includes('handoff-audit'));
  assert.ok(plan.recommended[0].topActions.some(a => a.type === 'repair-safety'));
  assert.ok(writes.get(plan.outputs.markdown).includes('Normies portfolio triage'));
  assert.ok(writes.get(plan.outputs.csv).includes('"tokenId","name","goal"'));
  assert.ok(writes.get(plan.outputs.commands).includes('node src/agent-tools/handoff-audit.mjs --token 7593'));
  assert.ok(writes.get(plan.outputs.html).includes('Local-only'));
});
