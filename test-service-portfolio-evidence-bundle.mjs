import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildEvidenceBundle, parseArgs, validateEvidenceBundle, writeEvidenceBundle } from './src/agent-tools/service-portfolio-evidence-bundle.mjs';

const reviews = path.join(process.cwd(), 'data', 'service-portfolio-reviews');

test('parseArgs validates token filters and output mode', () => {
  const parsed = parseArgs(['--token', '7593', '--out', './tmp', '--json']);
  assert.equal(parsed.token, '7593');
  assert.equal(parsed.json, true);
  assert.throws(() => parseArgs(['--token', 'seven']), /numeric/);
});

test('buildEvidenceBundle copies referenced source packets with verified hashes', () => {
  const result = buildEvidenceBundle({ root: reviews, token: '7593', now: new Date('2026-12-30T16:43:00.000Z') });
  assert.equal(result.packet.schema, 'normies.servicePortfolioEvidenceBundle.v1');
  assert.equal(result.packet.summary.lanes, 1);
  assert.ok(result.packet.summary.sources > 0);
  assert.deepEqual(validateEvidenceBundle(result.packet), []);

  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-evidence-bundle-'));
  const dir = writeEvidenceBundle(result, out);
  assert.ok(fs.existsSync(path.join(dir, 'evidence-bundle.json')));
  assert.ok(fs.existsSync(path.join(dir, 'evidence-bundle.md')));
  assert.ok(fs.existsSync(path.join(dir, 'verify-evidence-bundle.sh')));
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'evidence-bundle.json'), 'utf8'));
  assert.equal(saved.sources.length, result.packet.sources.length);
  assert.ok(saved.sources.every(source => source.bundlePath.startsWith('evidence/')));
});

test('validation rejects unsafe source metadata and malformed hashes', () => {
  const result = buildEvidenceBundle({ root: reviews, token: '7593' });
  const unsafe = { ...result.packet, sources: [{ ...result.packet.sources[0], sha256: 'bad', status: 'cast send now' }] };
  assert.match(validateEvidenceBundle(unsafe).join('; '), /invalid source/);
});
