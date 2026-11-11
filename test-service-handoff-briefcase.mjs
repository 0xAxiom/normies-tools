import test from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, collectAgent, validate } from './src/agent-tools/service-handoff-briefcase.mjs';
test('selector validation is fail closed', () => { assert.throws(() => parseArgs([]), /exactly one selector/); assert.deepEqual(parseArgs(['--tokens', '7593,294', '--json']).tokens, ['7593', '294']); assert.throws(() => parseArgs(['--token', '10000']), /0 to 9999/); });
test('missing local receipts fail closed with findings', () => { const x = collectAgent({ tokenId: '7593', name: 'Test', type: 'Cat', operator: 'local' }); assert.equal(x.files.length, 8); assert.ok(['REVIEW', 'BLOCK'].includes(x.decision)); assert.ok(x.findings.some(f => f.id === 'missing-source' || f.id === 'upstream-block')); });
test('validator rejects unsafe or malformed receipts', () => { const p = { schema: 'normies.serviceHandoffBriefcase.v1', agents: [{ tokenId: '1', files: [{ source: 'x', sha256: 'bad', bytes: 1, unsafe: false }] }] }; assert.ok(validate(p).some(x => /invalid receipt/.test(x))); });
