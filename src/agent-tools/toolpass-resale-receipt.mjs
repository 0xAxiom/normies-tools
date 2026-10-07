#!/usr/bin/env node
/**
 * toolpass-resale-receipt.mjs — Offline resale invariant proof for Tool-Pass-bound Normies.
 *
 * Simulates the proposed pattern where an AXIOM Tool Pass lives inside a
 * Normie's token-bound account (TBA), then the Normie is resold. The receipt
 * proves the endpoint entitlement moves to the buyer and is revoked from the
 * seller while the Tool Pass remains held by the Normie's TBA.
 *
 * Local only: no RPC, no API calls, no signing, no transfers, no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/toolpass-resale-receipt.mjs --latest --token 7593 --assume-bound
 *   node src/agent-tools/toolpass-resale-receipt.mjs --snapshot data/watchlist/snapshots/latest.json --token 7593 --buyer 0x... --json
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const WATCHLIST_SNAPSHOTS_DIR = path.join(ROOT, 'data', 'watchlist', 'snapshots');
const DEFAULT_OUT = path.join(ROOT, 'data', 'toolpass-resale-receipts');
const DEFAULT_BUYER = '0x2222222222222222222222222222222222222222';
const DEFAULT_ENDPOINT = 'axiom.premium.mcp';
const PREMIUM_ENDPOINTS = new Set(['axiom.premium.agent-card', 'axiom.premium.mcp', 'axiom.premium.toolpass']);
const LIVE_ACTION_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { latest: false, snapshot: null, token: null, buyer: DEFAULT_BUYER, endpoint: DEFAULT_ENDPOINT, assumeBound: false, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--latest') opts.latest = true;
    else if (a === '--snapshot') opts.snapshot = requireValue(argv, ++i, a);
    else if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--buyer') opts.buyer = requireAddress(requireValue(argv, ++i, a), '--buyer');
    else if (a === '--endpoint') opts.endpoint = requireValue(argv, ++i, a);
    else if (a === '--assume-bound') opts.assumeBound = true;
    else if (a === '--out') opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (opts.help) return opts;
  const selectors = [opts.latest, Boolean(opts.snapshot)].filter(Boolean).length;
  if (selectors !== 1) throw new Error('Choose exactly one input: --latest or --snapshot <path>');
  if (opts.token === null) throw new Error('--token is required');
  if (!PREMIUM_ENDPOINTS.has(opts.endpoint)) throw new Error(`--endpoint must be one of: ${[...PREMIUM_ENDPOINTS].join(', ')}`);
  return opts;
}

function usage() {
  console.log(`Usage:\n  node src/agent-tools/toolpass-resale-receipt.mjs --latest --token <tokenId> [--buyer 0xWallet] [--endpoint axiom.premium.mcp] [--assume-bound] [--out <dir>] [--json]\n  node src/agent-tools/toolpass-resale-receipt.mjs --snapshot <path> --token <tokenId> [--assume-bound]\n\nWrites an offline resale receipt: README.md, receipt.json, entitlement-diff.md, safe-commands.sh, index.html, and verify-receipt.sh. Local only: no network, no signing, no transfers, no broadcasts.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 9999) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function isAddress(v) { return /^0x[a-fA-F0-9]{40}$/.test(String(v || '')); }
function requireAddress(v, label) { if (!isAddress(v)) throw new Error(`${label} must be a full EVM address`); return v; }
function normalizeAddress(v) { return String(v || '').toLowerCase(); }
function short(v) { const s = String(v || 'unknown'); return s.length > 12 ? `${s.slice(0, 6)}...${s.slice(-4)}` : s; }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 120) || 'toolpass-resale-receipt'; }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function rel(file) { return path.relative(ROOT, file).replaceAll(path.sep, '/'); }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function sha256(text) { return createHash('sha256').update(text).digest('hex'); }
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

function latestSnapshotPath() {
  if (!fs.existsSync(WATCHLIST_SNAPSHOTS_DIR)) throw new Error(`Missing watchlist snapshot dir: ${WATCHLIST_SNAPSHOTS_DIR}`);
  const files = fs.readdirSync(WATCHLIST_SNAPSHOTS_DIR).filter(f => f.endsWith('.json')).sort();
  if (!files.length) throw new Error(`No watchlist snapshots found in ${WATCHLIST_SNAPSHOTS_DIR}`);
  return path.join(WATCHLIST_SNAPSHOTS_DIR, files.at(-1));
}

function loadSnapshot(opts) {
  const snapshotPath = opts.latest ? latestSnapshotPath() : path.resolve(opts.snapshot);
  const data = readJson(snapshotPath);
  if (!Array.isArray(data.agents)) throw new Error('Snapshot must contain an agents array');
  return { snapshotPath, data };
}

function normalizeAgent(agent) {
  const tokenId = String(agent.tokenId);
  return {
    tokenId,
    name: String(agent.name || `Normie #${tokenId}`),
    type: String(agent.type || 'unknown'),
    owner: agent.owner || null,
    tba: agent.tba || null,
    toolPassCount: Number(agent.toolPassCount || 0),
    awakened: Boolean(agent.awakened),
    agentId: agent.agentId || null,
  };
}

function premiumDecision(agent, owner, endpoint) {
  const fieldsValid = isAddress(agent.owner) && isAddress(agent.tba) && isAddress(owner);
  const bound = Number(agent.toolPassCount || 0) > 0;
  const ownsNormie = normalizeAddress(agent.owner) === normalizeAddress(owner);
  const endpointAllowed = PREMIUM_ENDPOINTS.has(endpoint);
  const allowed = endpointAllowed && fieldsValid && bound && ownsNormie;
  return {
    allowed,
    owner,
    endpoint,
    reason: !endpointAllowed
      ? 'Endpoint is not in the premium endpoint policy'
      : !bound
        ? 'Normie TBA does not hold a Tool Pass'
        : !fieldsValid
          ? 'Tool Pass present but owner/TBA/caller field is invalid'
          : ownsNormie
            ? 'Caller currently owns the Tool-Pass-bound Normie'
            : 'Caller does not currently own the Tool-Pass-bound Normie',
    headers: allowed ? {
      'X-Axiom-ToolPass-Access': 'premium',
      'X-Axiom-ToolPass-Endpoint': endpoint,
      'X-Axiom-ToolPass-Normie': agent.tokenId,
      'X-Axiom-ToolPass-TBA': agent.tba,
      'X-Axiom-ToolPass-Receipt': 'normie-resale-invariant',
    } : {
      'X-Axiom-ToolPass-Access': 'none',
      'X-Axiom-ToolPass-Endpoint': endpoint,
      'X-Axiom-ToolPass-Normie': agent.tokenId,
    },
  };
}

export function buildReceipt({ snapshotPath, snapshot, tokenId, buyer = DEFAULT_BUYER, endpoint = DEFAULT_ENDPOINT, assumeBound = false, now = new Date() }) {
  const found = snapshot.agents.map(normalizeAgent).find(a => a.tokenId === String(tokenId));
  if (!found) throw new Error(`Token ${tokenId} not found in snapshot`);
  if (!isAddress(found.owner)) throw new Error(`Token ${tokenId} snapshot owner is not a full EVM address`);
  if (!isAddress(found.tba)) throw new Error(`Token ${tokenId} snapshot TBA is not a full EVM address`);
  if (normalizeAddress(found.owner) === normalizeAddress(buyer)) throw new Error('--buyer must differ from the current owner/seller');
  const before = { ...found, toolPassCount: assumeBound ? Math.max(1, found.toolPassCount) : found.toolPassCount };
  const after = { ...before, previousOwner: before.owner, owner: buyer };
  const sellerBefore = premiumDecision(before, before.owner, endpoint);
  const buyerBefore = premiumDecision(before, buyer, endpoint);
  const sellerAfter = premiumDecision(after, before.owner, endpoint);
  const buyerAfter = premiumDecision(after, buyer, endpoint);
  const invariants = [
    { id: 'toolpass-remains-in-tba', ok: before.toolPassCount > 0 && after.toolPassCount === before.toolPassCount && after.tba === before.tba, detail: 'Tool Pass balance is modeled as staying with the Normie TBA across resale.' },
    { id: 'seller-authorized-before-sale', ok: sellerBefore.allowed, detail: 'Current owner can use premium endpoint before resale.' },
    { id: 'buyer-not-authorized-before-sale', ok: !buyerBefore.allowed, detail: 'Future buyer has no premium access before owning the Normie.' },
    { id: 'seller-revoked-after-sale', ok: !sellerAfter.allowed, detail: 'Previous owner loses endpoint access after Normie ownership changes.' },
    { id: 'buyer-authorized-after-sale', ok: buyerAfter.allowed, detail: 'Buyer gains premium endpoint access from the same TBA-held Tool Pass.' },
  ];
  const status = invariants.every(i => i.ok) ? 'READY' : 'BLOCK';
  const packet = {
    generated_at: now.toISOString(),
    status,
    local_only: true,
    endpoint,
    source: { snapshotPath: rel(snapshotPath), timestamp: snapshot.timestamp || null, assumeBound },
    normie: { tokenId: before.tokenId, name: before.name, type: before.type, agentId: before.agentId, awakened: before.awakened, tba: before.tba },
    resale: { seller: before.owner, buyer, simulated: true },
    toolPass: { beforeCount: before.toolPassCount, afterCount: after.toolPassCount, holder: before.tba },
    decisions: { sellerBefore, buyerBefore, sellerAfter, buyerAfter },
    invariants,
    summary: {
      status,
      passed: invariants.filter(i => i.ok).length,
      failed: invariants.filter(i => !i.ok).length,
      sentence: status === 'READY'
        ? `Premium ${endpoint} access moves with Normie #${before.tokenId} from ${short(before.owner)} to ${short(buyer)} because the Tool Pass stays in ${short(before.tba)}.`
        : `Resale invariant is blocked for Normie #${before.tokenId}; ${invariants.filter(i => !i.ok).map(i => i.id).join(', ')}`,
    },
  };
  packet.receipt_sha256 = sha256(JSON.stringify({ ...packet, receipt_sha256: undefined }));
  return packet;
}

export function validateReceipt(packet) {
  const problems = [];
  if (!packet || packet.local_only !== true) problems.push('receipt must be local_only=true');
  if (!['READY', 'BLOCK'].includes(packet?.status)) problems.push('receipt status must be READY or BLOCK');
  if (!Array.isArray(packet?.invariants) || packet.invariants.length < 5) problems.push('receipt must include resale invariants');
  if (packet?.status === 'READY' && packet.invariants.some(i => !i.ok)) problems.push('READY receipt cannot contain failed invariants');
  if (LIVE_ACTION_RE.test(JSON.stringify(packet))) problems.push('receipt contains unsafe live-action language');
  return { ok: problems.length === 0, problems };
}

function renderReadme(packet) {
  return `# Tool Pass resale receipt — Normie #${packet.normie.tokenId}\n\n${packet.summary.sentence}\n\n- Status: ${packet.status}\n- Endpoint: ${packet.endpoint}\n- Snapshot: ${packet.source.snapshotPath}\n- Local-only: ${packet.local_only}\n- Assumed bound fixture: ${packet.source.assumeBound}\n- Receipt SHA-256: ${packet.receipt_sha256}\n\n## Invariants\n\n${packet.invariants.map(i => `- ${i.ok ? 'PASS' : 'FAIL'} \`${i.id}\` — ${i.detail}`).join('\n')}\n\n## Boundary\n\nNo RPC, no API calls, no signing, no transfer, no payment, no deployment, and no broadcast occurred. This is an offline consumer-path receipt for the proposed Tool-Pass-bound Normie pattern.\n`;
}

function renderDiff(packet) {
  const rows = [
    ['seller before resale', packet.decisions.sellerBefore],
    ['buyer before resale', packet.decisions.buyerBefore],
    ['seller after resale', packet.decisions.sellerAfter],
    ['buyer after resale', packet.decisions.buyerAfter],
  ];
  return `# Entitlement diff\n\n| phase | owner | premium | reason |\n|---|---:|---:|---|\n${rows.map(([phase, d]) => `| ${phase} | ${short(d.owner)} | ${d.allowed ? 'ALLOW' : 'DENY'} | ${d.reason} |`).join('\n')}\n\n## Buyer premium headers after resale\n\n${Object.entries(packet.decisions.buyerAfter.headers).map(([k, v]) => `${k}: ${v}`).join('\n')}\n`;
}

function renderSafeCommands(packet) {
  return `#!/usr/bin/env bash\nset -euo pipefail\nDIR="$(cd "$(dirname "$0")" && pwd)"\nREPO="$(cd "$DIR/../../.." && pwd)"\ncd "$REPO"\n# Safe local-only replay for this resale receipt. No network, no signing, no transfers.\nnode src/agent-tools/toolpass-resale-receipt.mjs --snapshot ${JSON.stringify(path.join(ROOT, packet.source.snapshotPath))} --token ${packet.normie.tokenId} --buyer ${packet.resale.buyer} --endpoint ${packet.endpoint}${packet.source.assumeBound ? ' --assume-bound' : ''} --json\n"$DIR/verify-receipt.sh"\n`;
}

function renderHtml(packet) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Tool Pass resale receipt</title><style>body{font-family:ui-sans-serif,system-ui;background:#111;color:#e7e1d6;margin:2rem;line-height:1.45}section{border:1px solid #333;background:#181818;padding:1rem;margin:1rem 0}.pass{color:#8ec07c}.fail{color:#e06c75}code{color:#d8c78f}</style></head><body><main><h1>Tool Pass resale receipt — Normie #${esc(packet.normie.tokenId)}</h1><p>${esc(packet.summary.sentence)}</p><section><h2>Invariant status: ${esc(packet.status)}</h2><ul>${packet.invariants.map(i => `<li class="${i.ok ? 'pass' : 'fail'}">${i.ok ? 'PASS' : 'FAIL'} <code>${esc(i.id)}</code> — ${esc(i.detail)}</li>`).join('')}</ul></section><section><h2>Boundary</h2><p>Local-only simulation. No RPC, API calls, signing, transfers, payments, deployments, or broadcasts.</p></section></main></body></html>`;
}

export function writeReceipt(packet, outDir = DEFAULT_OUT) {
  const validation = validateReceipt(packet);
  if (!validation.ok) throw new Error(`Receipt validation failed: ${validation.problems.join('; ')}`);
  const dir = path.join(outDir, `${packet.generated_at.slice(0, 10)}-token-${packet.normie.tokenId}-${slug(packet.endpoint)}-resale-receipt`);
  write(path.join(dir, 'README.md'), renderReadme(packet));
  write(path.join(dir, 'receipt.json'), JSON.stringify(packet, null, 2) + '\n');
  write(path.join(dir, 'entitlement-diff.md'), renderDiff(packet));
  write(path.join(dir, 'safe-commands.sh'), renderSafeCommands(packet), 0o755);
  write(path.join(dir, 'index.html'), renderHtml(packet));
  const verifier = `#!/usr/bin/env bash\nset -euo pipefail\nDIR="$(cd "$(dirname "$0")" && pwd)"\nnode -e 'const fs=require("fs"); const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if(p.local_only!==true) throw new Error("not local-only"); if(!Array.isArray(p.invariants)||p.invariants.length<5) throw new Error("missing invariants"); if(p.status==="READY"&&p.invariants.some(i=>!i.ok)) throw new Error("READY with failed invariant"); if(JSON.stringify(p).match(/PRIVATE_KEY|NET_PRIVATE_KEY|wallet\\.env|cast\\s+send|--broadcast|--send\\b|--live\\b|submit bankr|transfer funds|tweet now|post now|deploy now/i)) throw new Error("unsafe live-action language"); console.log("OK toolpass-resale-receipt status="+p.status+" token="+p.normie.tokenId+" passed="+p.summary.passed);' "$DIR/receipt.json"\ntest -s "$DIR/entitlement-diff.md"\ntest -s "$DIR/index.html"\n`;
  write(path.join(dir, 'verify-receipt.sh'), verifier, 0o755);
  return { dir, files: ['README.md', 'receipt.json', 'entitlement-diff.md', 'safe-commands.sh', 'index.html', 'verify-receipt.sh'].map(f => path.join(dir, f)) };
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const { snapshotPath, data } = loadSnapshot(opts);
    const packet = buildReceipt({ snapshotPath, snapshot: data, tokenId: opts.token, buyer: opts.buyer, endpoint: opts.endpoint, assumeBound: opts.assumeBound });
    const result = writeReceipt(packet, opts.out);
    if (opts.json) console.log(JSON.stringify({ outDir: rel(result.dir), summary: packet.summary, receipt_sha256: packet.receipt_sha256 }, null, 2));
    else console.log(`Wrote ${rel(result.dir)} status=${packet.status} passed=${packet.summary.passed}/${packet.invariants.length}`);
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();
