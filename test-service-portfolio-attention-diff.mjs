import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAttentionDiff, parseArgs, validateAttentionDiff, writeAttentionDiff } from './src/agent-tools/service-portfolio-attention-diff.mjs';

const pack = (actions, generatedAt) => ({ schema: 'normies.servicePortfolioOperatorPack.v1', generatedAt, localOnly: true, actions });
const row = (tokenId, status, priority, action, sha256 = 'a'.repeat(64)) => ({ tokenId, name: `Normie #${tokenId}`, status, priority, action, sha256 });

function fixtureDir(root, name, value) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'operator-pack.json'), JSON.stringify(value));
  return dir;
}

test('parseArgs requires two operator-pack directories', () => {
  assert.throws(() => parseArgs([]), /--before DIR is required/);
  assert.throws(() => parseArgs(['--before', 'a']), /--after DIR is required/);
  assert.deepEqual(parseArgs(['--before', 'a', '--after', 'b', '--json']).json, true);
});

test('buildAttentionDiff classifies movement and preserves source hashes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-attention-'));
  const beforeDir = fixtureDir(root, 'before', pack([row('1', 'READY', 'P2', 'record local check'), row('2', 'REVIEW', 'P1', 'review evidence')], '2026-12-10T00:00:00.000Z'));
  const afterDir = fixtureDir(root, 'after', pack([row('1', 'HOLD', 'P0', 'inspect blocker'), row('3', 'READY', 'P2', 'record local check')], '2026-12-11T00:00:00.000Z'));
  const before = { dir: beforeDir, pack: JSON.parse(fs.readFileSync(path.join(beforeDir, 'operator-pack.json'))), hash: 'b'.repeat(64) };
  const after = { dir: afterDir, pack: JSON.parse(fs.readFileSync(path.join(afterDir, 'operator-pack.json'))), hash: 'c'.repeat(64) };
  const diff = buildAttentionDiff(before, after, { now: new Date('2026-12-11T08:43:00.000Z') });
  assert.equal(diff.status, 'REVIEW');
  assert.deepEqual(diff.changes.map(item => item.kind), ['ESCALATED', 'REMOVED', 'ADDED']);
  assert.equal(diff.summary.attentionMoves, 3);
  assert.deepEqual(validateAttentionDiff(diff), []);
});

test('writeAttentionDiff emits portable views and verifier', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-attention-write-'));
  const before = { dir: root, pack: pack([row('7', 'REVIEW', 'P1', 'review evidence')], '2026-12-10T00:00:00.000Z'), hash: 'b'.repeat(64) };
  const after = { dir: root, pack: pack([row('7', 'READY', 'P2', 'record local check')], '2026-12-11T00:00:00.000Z'), hash: 'c'.repeat(64) };
  const diff = buildAttentionDiff(before, after);
  const out = writeAttentionDiff(diff, path.join(root, 'out'));
  for (const file of ['attention-diff.json', 'attention-diff.md', 'attention-diff.csv', 'index.html', 'verify-attention-diff.sh']) assert.equal(fs.existsSync(path.join(out, file)), true, file);
});
