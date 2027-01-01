#!/usr/bin/env node
/**
 * Rehearse generated safe command packets without turning them into authority.
 *
 * Default mode is a no-execution audit. --execute runs only a narrow allowlist
 * of offline Node tools, with argv parsing that never invokes a shell.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'safe-command-rehearsals');
const OFFLINE_ALLOWLIST = new Set([
  'activation-campaign.mjs', 'activation-lab.mjs', 'activation-rehearsal.mjs',
  'agent-brief.mjs', 'artifact-index.mjs', 'claim-room.mjs', 'conversation-kit.mjs',
  'decision-board.mjs', 'daily-brief.mjs', 'evidence-locker.mjs', 'eval-pack.mjs',
  'handoff-audit.mjs', 'handoff-briefcase.mjs', 'handoff-closeout.mjs',
  'handoff-contract.mjs', 'handoff-decision-digest.mjs', 'handoff-delivery-room.mjs',
  'handoff-delta-brief.mjs', 'handoff-followup.mjs', 'handoff-meeting-pack.mjs',
  'handoff-red-team.mjs', 'handoff-response-router.mjs', 'handoff-scorecard.mjs',
  'handoff-simulator.mjs', 'launch-console.mjs', 'launch-gate.mjs', 'mission-pack.mjs',
  'operator-briefing-room.mjs', 'operator-inbox.mjs', 'operator-roadmap.mjs',
  'owner-binder.mjs', 'owner-command-center.mjs', 'owner-intake.mjs', 'owner-kit.mjs',
  'portfolio-triage.mjs', 'proof-pack.mjs', 'public-surface-review.mjs',
  'recipient-action-queue.mjs', 'recipient-briefing-matrix.mjs', 'recipient-proof-route.mjs',
  'recipient-response-pack.mjs', 'recipient-update-room.mjs', 'recipient-war-room.mjs',
  'repair-plan.mjs', 'relationship-map.mjs', 'safe-command-center.mjs', 'service-acceptance-pack.mjs',
  'service-acceptance-review.mjs', 'service-action-plan.mjs', 'service-audit-trail.mjs',
  'service-change-impact.mjs', 'service-change-request-room.mjs', 'service-change-window.mjs',
  'service-client-kit.mjs', 'service-command-palette.mjs', 'service-compliance-diff.mjs',
  'service-compliance-room.mjs', 'service-consumer-contract.mjs', 'service-consumer-path.mjs',
  'service-consumer-simulator.mjs', 'service-continuity-brief.mjs', 'service-control-tower.mjs',
  'service-coverage-matrix.mjs', 'service-dependency-map.mjs', 'service-deploy-plan.mjs',
  'service-evidence-inventory.mjs', 'service-evidence-search.mjs', 'service-experiment-roadmap.mjs',
  'service-fleet-baseline.mjs', 'service-fleet-board.mjs', 'service-history.mjs',
  'service-incident-bridge.mjs', 'service-incident-drill.mjs', 'service-intake.mjs',
  'service-lifecycle-replay.mjs', 'service-maintenance-calendar.mjs', 'service-observability-room.mjs',
  'service-oncall-board.mjs', 'service-operator-console.mjs', 'service-operator-handoff.mjs',
  'service-portfolio-acceptance.mjs', 'service-portfolio-action-plan.mjs', 'service-portfolio-alerts.mjs',
  'service-portfolio-attention-diff.mjs', 'service-portfolio-audit.mjs', 'service-portfolio-baseline.mjs',
  'service-portfolio-brief.mjs', 'service-portfolio-briefing-room.mjs', 'service-portfolio-checkpoint.mjs',
  'service-portfolio-closure.mjs', 'service-portfolio-command-center.mjs', 'service-portfolio-compare.mjs',
  'service-portfolio-consumer-path.mjs', 'service-portfolio-coverage-map.mjs', 'service-portfolio-dashboard.mjs',
  'service-portfolio-decision-log.mjs', 'service-portfolio-digest.mjs', 'service-portfolio-escalation-pack.mjs',
  'service-portfolio-evidence-bundle.mjs', 'service-portfolio-forecast.mjs', 'service-portfolio-freeze.mjs',
  'service-portfolio-gate.mjs', 'service-portfolio-handoff.mjs', 'service-portfolio-heatmap.mjs',
  'service-portfolio-incident-board.mjs', 'service-portfolio-metrics.mjs', 'service-portfolio-morning-pack.mjs',
  'service-portfolio-operating-plan.mjs', 'service-portfolio-operator-pack.mjs', 'service-portfolio-owner-summary.mjs',
  'service-portfolio-pipeline.mjs', 'service-portfolio-radar.mjs', 'service-portfolio-reconciler.mjs',
  'service-portfolio-rehearsal.mjs', 'service-portfolio-release-notes.mjs', 'service-portfolio-release-readiness.mjs',
  'service-portfolio-review-index.mjs', 'service-portfolio-review.mjs', 'service-portfolio-runbook.mjs',
  'service-portfolio-scorecard.mjs', 'service-portfolio-shift-handoff.mjs', 'service-portfolio-sprint-board.mjs',
  'service-portfolio-timeline.mjs', 'service-portfolio-triage-room.mjs', 'service-portfolio-triage.mjs',
  'service-portfolio-verifier.mjs', 'service-playbook.mjs', 'service-receipt-diff.mjs', 'service-receipt-studio.mjs',
  'service-regression-gate.mjs', 'service-release-candidate.mjs', 'service-release-room.mjs',
  'service-release-summary.mjs', 'service-resilience-lab.mjs', 'service-retrospective-room.mjs',
  'service-risk-register.mjs', 'service-safety-case.mjs', 'service-shift-brief.mjs',
  'service-support-desk.mjs', 'service-testbench.mjs', 'service-verification-pack.mjs',
  'service-verification-runner.mjs', 'session-board.mjs', 'share-card.mjs', 'squad-planner.mjs',
  'starter-workflow.mjs', 'toolpass-access-gate.mjs', 'toolpass-endpoint-authorizer.mjs',
  'toolpass-gateway-receipt.mjs', 'toolpass-nonce-verifier.mjs', 'toolpass-request-ticket.mjs',
  'toolpass-resale-receipt.mjs'
]);
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|git\s+(?:push|reset|clean)|rm\s+-rf)/i;
const META = /[;&|><`$\\!]/;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const argValue = (argv, index, flag) => { const value = argv[index]; if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`); return value; };

function tokenize(line) {
  const tokens = []; const re = /'([^']*)'|"([^"]*)"|(\S+)/g; let match;
  while ((match = re.exec(line))) tokens.push(match[1] ?? match[2] ?? match[3]);
  return tokens;
}

export function parseCommandPacket(file) {
  const body = fs.readFileSync(file, 'utf8');
  return body.split(/\r?\n/).map((raw, index) => ({ raw: raw.trim(), line: index + 1 }))
    .filter(row => row.raw && !row.raw.startsWith('#') && !/^#!/.test(row.raw))
    .map(row => {
      const command = row.raw;
      if (META.test(command)) return { ...row, command, classification: 'REJECTED', reason: 'shell metacharacter or escape syntax is not executable' };
      const tokens = tokenize(command);
      if (tokens[0] !== 'node' || !/^src\/agent-tools\/[A-Za-z0-9_-]+\.mjs$/.test(tokens[1] || '')) return { ...row, command, classification: 'REJECTED', reason: 'only direct node src/agent-tools/*.mjs commands are supported' };
      const script = path.basename(tokens[1]);
      if (!OFFLINE_ALLOWLIST.has(script)) return { ...row, command, script, classification: 'REJECTED', reason: `${script} is not on offline allowlist` };
      if (UNSAFE.test(command)) return { ...row, command, script, classification: 'REJECTED', reason: 'live, secret, financial, or destructive verb detected' };
      return { ...row, command, script, args: tokens.slice(2), classification: 'ALLOWED', reason: 'offline allowlisted command' };
    });
}

function runRow(row) {
  const result = spawnSync(process.execPath, [path.join(ROOT, 'src/agent-tools', row.script), ...row.args], { cwd: ROOT, encoding: 'utf8', timeout: 120000, maxBuffer: 1024 * 1024 });
  return { ...row, exitCode: result.status ?? 1, timedOut: Boolean(result.error?.code === 'ETIMEDOUT'), stdout: (result.stdout || '').trim().slice(0, 4000), stderr: (result.stderr || '').trim().slice(0, 4000), result: result.status === 0 ? 'PASS' : 'FAIL' };
}

export function rehearsePacket({ packet, execute = false, now = new Date() } = {}) {
  if (!packet) throw new Error('--packet is required');
  const absolute = path.resolve(packet); const rows = parseCommandPacket(absolute);
  const results = rows.map(row => row.classification === 'ALLOWED' && execute ? runRow(row) : row);
  const allowed = results.filter(row => row.classification === 'ALLOWED').length;
  const rejected = results.length - allowed;
  const failed = results.filter(row => row.result === 'FAIL').length;
  const output = {
    schema: 'normies.safeCommandRehearsal.v1', generatedAt: now.toISOString(), packet: rel(absolute), packetSha256: sha256(fs.readFileSync(absolute)),
    executed: Boolean(execute), status: rejected || failed ? 'REVIEW' : 'READY',
    summary: { commands: results.length, allowed, rejected, failed }, results,
    boundary: 'Offline command rehearsal only. Allowlisted runs are local context and are not wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
    newVerb: 'Owners can rehearse a generated safe command packet and receive a line-by-line allowlist receipt before running anything.'
  };
  const errors = validateRehearsal(output); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return output;
}

export function validateRehearsal(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.safeCommandRehearsal.v1') errors.push('schema mismatch');
  if (packet?.executed !== true && packet?.executed !== false) errors.push('executed flag required');
  if (!/^([a-f0-9]{64})$/.test(packet?.packetSha256 || '')) errors.push('packet hash required');
  if (!['READY', 'REVIEW'].includes(packet?.status)) errors.push('invalid status');
  if (!packet?.localOnly && !/not .*authority/i.test(packet?.boundary || '')) errors.push('boundary required');
  if (!Array.isArray(packet?.results)) errors.push('results required');
  if (packet?.summary?.commands !== packet?.results?.length) errors.push('summary command count mismatch');
  for (const row of packet?.results || []) {
    if (!['ALLOWED', 'REJECTED'].includes(row.classification)) errors.push(`invalid classification line ${row.line}`);
    if (row.classification === 'ALLOWED' && !OFFLINE_ALLOWLIST.has(row.script)) errors.push(`unsafe allowlist row ${row.line}`);
    if (row.classification === 'REJECTED' && !row.reason) errors.push(`missing rejection reason line ${row.line}`);
  }
  return errors;
}

function markdown(packet) {
  return ['# Normies safe command rehearsal', '', `Status: **${packet.status}**`, `Generated: ${packet.generatedAt}`, '', packet.newVerb, '', packet.boundary, '', `Packet: ${packet.packet}`, `Packet SHA-256: ${packet.packetSha256}`, `Executed: ${packet.executed}`, '', `Commands: ${packet.summary.commands} | Allowed: ${packet.summary.allowed} | Rejected: ${packet.summary.rejected} | Failed: ${packet.summary.failed}`, '', '## Line-by-line receipt', '', '| Line | Classification | Script | Result | Reason |', '|---:|---|---|---|---|', ...packet.results.map(row => `| ${row.line} | ${row.classification} | ${row.script || ''} | ${row.result || 'NOT_RUN'} | ${row.reason} |`), '', ''].join('\n');
}
function csvText(packet) { return [['line','classification','script','result','exitCode','reason'], ...packet.results.map(row => [row.line,row.classification,row.script || '',row.result || 'NOT_RUN',row.exitCode ?? '',row.reason])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function html(packet) { return `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Normies safe command rehearsal</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left;vertical-align:top}.ALLOWED{color:#9cf}.REJECTED{color:#f88}.PASS{color:#8f8}.FAIL{color:#f88}.boundary{border:1px solid #555;padding:1rem;background:#181818}</style><h1>Normies safe command rehearsal</h1><p><b>${esc(packet.status)}</b> | ${packet.summary.commands} commands | ${packet.summary.allowed} allowed | ${packet.summary.rejected} rejected | ${packet.summary.failed} failed</p><p class="boundary">${esc(packet.boundary)}</p><table><tr><th>Line</th><th>Class</th><th>Script</th><th>Result</th><th>Reason</th></tr>${packet.results.map(row => `<tr><td>${row.line}</td><td class="${esc(row.classification)}">${esc(row.classification)}</td><td>${esc(row.script || '')}</td><td class="${esc(row.result || '')}">${esc(row.result || 'NOT_RUN')}</td><td>${esc(row.reason)}</td></tr>`).join('')}</table>`; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module - <<\'NODE\'\nimport fs from "node:fs";\nconst p=JSON.parse(fs.readFileSync("rehearsal.json","utf8"));\nif(p.schema!=="normies.safeCommandRehearsal.v1"||!Array.isArray(p.results)||p.summary.commands!==p.results.length||p.results.some(r=>r.classification!=="ALLOWED"&&r.classification!=="REJECTED")) process.exit(1);\nconsole.log("PASS safe command rehearsal",p.summary.commands,"commands",p.summary.allowed,"allowed",p.summary.rejected,"rejected");\nNODE\n'; }

export function writeRehearsal(packet, out = DEFAULT_OUT) {
  const dir = path.join(out, `${packet.generatedAt.slice(0, 10)}-rehearsal`); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'rehearsal.json'), JSON.stringify(packet, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'rehearsal.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'rehearsal.csv'), csvText(packet));
  fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-rehearsal.sh'), verifier(), { mode: 0o755 }); return dir;
}
function usage() { console.log('Usage: node src/agent-tools/safe-command-rehearsal.mjs --packet FILE [--execute] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const argv = process.argv.slice(2); const opts = { packet: '', execute: false, out: DEFAULT_OUT, json: false, help: false };
    for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (a === '--packet') opts.packet = argValue(argv, ++i, a); else if (a === '--execute') opts.execute = true; else if (a === '--out') opts.out = path.resolve(argValue(argv, ++i, a)); else if (a === '--json') opts.json = true; else if (a === '--help' || a === '-h') opts.help = true; else throw new Error(`Unknown argument: ${a}`); }
    if (opts.help) usage(); else { const packet = rehearsePacket(opts); const dir = writeRehearsal(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SAFE_COMMAND_REHEARSAL ${packet.status} commands=${packet.summary.commands} allowed=${packet.summary.allowed} rejected=${packet.summary.rejected} failed=${packet.summary.failed} output=${rel(dir)}`); }
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}
