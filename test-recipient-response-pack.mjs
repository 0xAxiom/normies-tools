import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildReplyDraft, buildResponsePack, decisionForArtifacts, inspectArtifact, scanResponseRisks } from './src/agent-tools/recipient-response-pack.mjs';

test('scanResponseRisks blocks active hazards but ignores boundary prose', () => {
  const blocked = scanResponseRisks('TODO: paste private key, then use --live and publish now.');
  assert.deepEqual(blocked.map(f => f.id), ['secret-material', 'live-execution', 'public-write', 'placeholder']);
  assert.equal(blocked.filter(f => f.severity === 'block').length, 3);

  const boundary = scanResponseRisks('Forbidden actions include live posting, signing, funding, transfer, deploy, and broadcast. Do not use --live from this packet.');
  assert.deepEqual(boundary, []);
});

test('decisionForArtifacts returns accept review refuse from coverage and finding severity', () => {
  assert.equal(decisionForArtifacts([{ status: 'PRESENT', findings: [] }]), 'ACCEPT');
  assert.equal(decisionForArtifacts([{ status: 'MISSING', findings: [] }]), 'REVIEW');
  assert.equal(decisionForArtifacts([{ status: 'PRESENT', findings: [{ severity: 'review' }] }]), 'REVIEW');
  assert.equal(decisionForArtifacts([{ status: 'PRESENT', findings: [{ severity: 'block' }] }]), 'REFUSE');
});

test('inspectArtifact finds latest matching packet, hashes files, and returns repair command on hard findings', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-response-inspect-'));
  const dataDir = path.join(tmp, 'data');
  const room = path.join(dataDir, 'handoff-closeouts', '2026-token-7593-closeout');
  fs.mkdirSync(room, { recursive: true });
  fs.writeFileSync(path.join(room, 'packet.md'), 'Packet says submit bankr after review.');

  const out = inspectArtifact({ spec: { kind: 'handoff-closeout', dir: 'handoff-closeouts', command: t => `repair ${t}` }, tokenId: '7593', dataDir });
  assert.equal(out.status, 'PRESENT');
  assert.equal(out.files[0], 'packet.md');
  assert.equal(out.findings.some(f => f.id === 'live-execution'), true);
  assert.equal(out.repairCommand, 'repair 7593');
  assert.equal(out.evidence[0].sha256.length, 64);
});

test('buildReplyDraft produces explicit accept review refuse language and local boundary', () => {
  const agent = { name: 'Mine', tokenId: '7593' };
  const accept = buildReplyDraft({ agent, goal: 'handoff', recipient: 'builder', decision: 'ACCEPT', artifacts: [{ status: 'PRESENT', findings: [] }] });
  assert.match(accept, /^ACCEPT Mine #7593/);
  assert.match(accept, /safe local verbs only/);

  const review = buildReplyDraft({ agent, goal: 'handoff', recipient: 'builder', decision: 'REVIEW', artifacts: [{ kind: 'briefcase', status: 'MISSING', findings: [] }] });
  assert.match(review, /^REVIEW Mine #7593/);
  assert.match(review, /briefcase/);

  const refuse = buildReplyDraft({ agent, goal: 'handoff', recipient: 'builder', decision: 'REFUSE', artifacts: [{ kind: 'briefcase', status: 'PRESENT', findings: [{ severity: 'block', id: 'secret-material' }] }] });
  assert.match(refuse, /^REFUSE Mine #7593/);
  assert.match(refuse, /will not sign, fund, bond, post, deploy, transfer, claim, swap, or broadcast/);
});

test('buildResponsePack writes markdown json html questions and drafts', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-response-pack-'));
  const dataDir = path.join(tmp, 'data');
  const briefcase = path.join(dataDir, 'handoff-briefcases', '2026-token-7593-handoff-recipient-briefcase');
  const closeout = path.join(dataDir, 'handoff-closeouts', '2026-token-7593-closeout');
  const delivery = path.join(dataDir, 'handoff-delivery-rooms', '2026-token-7593-delivery');
  const contract = path.join(dataDir, 'handoff-contracts', '2026-token-7593-contract');
  const lab = path.join(dataDir, 'acceptance-labs', '2026-token-7593-lab');
  for (const dir of [briefcase, closeout, delivery, contract, lab]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(briefcase, 'OPEN_ME.md'), 'Ready briefcase.');
  fs.writeFileSync(path.join(closeout, 'closeout.md'), 'Ready closeout.');
  fs.writeFileSync(path.join(delivery, 'delivery.md'), 'Ready delivery.');
  fs.writeFileSync(path.join(contract, 'contract.md'), 'Ready contract.');
  fs.writeFileSync(path.join(lab, 'acceptance.md'), 'Ready acceptance lab.');

  const packet = buildResponsePack({
    agents: [{ tokenId: '7593', name: 'Mine', type: 'Human', agentId: '32811', operator: '0xabc' }],
    selector: 'token-7593',
    goal: 'handoff',
    recipient: 'builder',
    outDir: path.join(tmp, 'responses'),
    dataDir,
    now: new Date('2026-09-30T17:00:00.000Z'),
  });

  assert.deepEqual(packet.summary, { accept: 1, review: 0, refuse: 0 });
  assert.equal(packet.rows[0].decision, 'ACCEPT');
  assert.equal(fs.existsSync(packet.outputs.markdown), true);
  assert.equal(fs.existsSync(packet.outputs.json), true);
  assert.equal(fs.existsSync(packet.outputs.html), true);
  assert.equal(fs.existsSync(packet.outputs.questions), true);
  assert.equal(fs.existsSync(packet.outputs.drafts), true);
  const md = fs.readFileSync(packet.outputs.markdown, 'utf8');
  assert.match(md, /Normies recipient response pack/);
  assert.match(md, /ACCEPT: Mine #7593/);
});
