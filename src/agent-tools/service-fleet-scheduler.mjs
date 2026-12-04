#!/usr/bin/env node
/**
 * Offline fleet scheduler for Normie service maintenance calendars.
 *
 * Merges saved per-lane calendars into one horizon-bounded queue, prioritizing
 * REVIEW/BLOCK lanes before READY work on the same day. Local only: no RPC,
 * API calls, signing, payments, transfers, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_INPUT = path.join(DATA, 'service-maintenance-calendars');
const DEFAULT_OUT = path.join(DATA, 'service-fleet-schedules');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const STATUS_RANK = { BLOCK: 0, REVIEW: 1, READY: 2, NEEDS_EVIDENCE: 3 };
const list = p => { try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return []; } };
const read = p => fs.readFileSync(p, 'utf8');
const json = p => JSON.parse(read(p));
const hash = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const integer = (v, flag, min, max) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${flag} must be an integer from ${min} to ${max}`); return n; };

export function parseArgs(argv) {
  const o = { input: DEFAULT_INPUT, horizonDays: 14, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--input') o.input = path.resolve(value(argv, ++i, a));
    else if (a === '--horizon-days') o.horizonDays = integer(value(argv, ++i, a), a, 1, 180);
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return o;
}

function findCalendars(root) {
  const found = [];
  const walk = dir => {
    for (const entry of list(dir)) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile() && entry.name === 'maintenance-calendar.json') found.push(file);
      else if (entry.isFile() && entry.name === 'calendar.json') found.push(file);
    }
  };
  walk(root);
  return found;
}

export function loadCalendars(root = DEFAULT_INPUT) {
  return findCalendars(root).map(file => {
    let packet;
    try { packet = json(file); } catch (error) { throw new Error(`invalid calendar ${file}: ${error.message}`); }
    if (packet?.schema !== 'normies.serviceMaintenanceCalendar.v1' || !packet.generatedAt || !Array.isArray(packet.calendar)) throw new Error(`invalid maintenance calendar: ${file}`);
    return { file: rel(file), packet };
  }).sort((a, b) => String(a.packet.tokenId).localeCompare(String(b.packet.tokenId), undefined, { numeric: true }) || a.file.localeCompare(b.file));
}

function priority(calendarStatus, itemStatus) {
  if (calendarStatus === 'BLOCK' || itemStatus === 'BLOCK') return 'BLOCK';
  if (calendarStatus === 'REVIEW' || itemStatus === 'NEEDS_EVIDENCE') return 'REVIEW';
  return 'READY';
}

export function buildFleetSchedule({ calendars, now = new Date(), horizonDays = 14 }) {
  if (!Array.isArray(calendars) || !calendars.length) throw new Error('no maintenance calendars found');
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const end = new Date(start); end.setUTCDate(end.getUTCDate() + horizonDays);
  const tasks = [];
  for (const source of calendars) {
    const p = source.packet;
    for (const item of p.calendar) {
      const day = new Date(`${item.day}T00:00:00.000Z`);
      if (Number.isNaN(day.getTime()) || day < start || day >= end) continue;
      const command = String(item.safeCommand || '');
      if (UNSAFE.test(command)) throw new Error(`unsafe command in ${source.file}: ${command}`);
      tasks.push({
        id: `${p.tokenId}:${item.id}`,
        tokenId: String(p.tokenId), normieName: String(p.normieName || `Normie #${p.tokenId}`),
        day: item.day, lane: String(item.lane || 'general'), title: String(item.title || 'Unnamed maintenance task'),
        owner: String(item.owner || 'unassigned'), priority: priority(p.status, item.status),
        status: p.status, evidencePath: source.file, safeCommand: command, proof: String(item.proof || ''),
      });
    }
  }
  tasks.sort((a, b) => a.day.localeCompare(b.day) || STATUS_RANK[a.priority] - STATUS_RANK[b.priority] || Number(a.tokenId) - Number(b.tokenId) || a.id.localeCompare(b.id));
  if (!tasks.length) throw new Error(`no calendar tasks fall within the next ${horizonDays} days`);
  const counts = Object.fromEntries(['BLOCK', 'REVIEW', 'READY'].map(s => [s, tasks.filter(t => t.priority === s).length]));
  const packet = {
    schema: 'normies.serviceFleetSchedule.v1', generatedAt: now.toISOString(), horizonDays,
    window: { start: start.toISOString().slice(0, 10), endExclusive: end.toISOString().slice(0, 10) },
    status: counts.BLOCK ? 'BLOCK' : counts.REVIEW ? 'REVIEW' : 'READY',
    summary: { calendars: calendars.length, tasks: tasks.length, owners: new Set(tasks.map(t => t.owner)).size, counts },
    tasks,
    newVerb: `Owners can schedule one evidence-bound maintenance queue across ${calendars.length} Normie service lane(s) before live work.`,
    nextActions: [...new Set(tasks.filter(t => t.priority !== 'READY').slice(0, 10).map(t => `review ${t.priority.toLowerCase()} task ${t.id} before running its local command`))],
    sources: calendars.map(c => ({ file: c.file, sha256: hash(JSON.stringify(c.packet)) })),
    localOnly: true,
    boundary: 'Offline fleet scheduling only. It grants no wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
  };
  const errors = validateFleetSchedule(packet);
  if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateFleetSchedule(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceFleetSchedule.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/no .*authority/i.test(packet?.boundary || '')) errors.push('local-only authority boundary required');
  if (!Array.isArray(packet?.tasks) || !packet.tasks.length) errors.push('tasks required');
  for (const t of packet?.tasks || []) {
    if (!/^\d+$/.test(t.tokenId)) errors.push(`bad token ${t.tokenId}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.day)) errors.push(`bad day ${t.id}`);
    if (!['BLOCK', 'REVIEW', 'READY'].includes(t.priority)) errors.push(`bad priority ${t.id}`);
    if (!t.safeCommand || UNSAFE.test(t.safeCommand)) errors.push(`unsafe command ${t.id}`);
    if (!t.proof) errors.push(`missing proof ${t.id}`);
  }
  return errors;
}

function markdown(p) {
  return ['# Normies service fleet schedule', '', `Generated: ${p.generatedAt}`, `Status: **${p.status}**`, `Window: ${p.window.start} through ${p.window.endExclusive} (exclusive)`, '', p.boundary, '', p.newVerb, '', `Calendars: ${p.summary.calendars} | Tasks: ${p.summary.tasks} | BLOCK: ${p.summary.counts.BLOCK} | REVIEW: ${p.summary.counts.REVIEW} | READY: ${p.summary.counts.READY}`, '', '| Day | Priority | Normie | Owner | Task | Command |', '|---|---|---|---|---|---|', ...p.tasks.map(t => `| ${t.day} | ${t.priority} | ${t.normieName} (#${t.tokenId}) | ${t.owner} | ${t.title} | \`${t.safeCommand}\` |`), '', '## Next safe actions', '', ...(p.nextActions.length ? p.nextActions.map(x => `- ${x}`) : ['- No review tasks in this horizon.']), ''].join('\n');
}
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service fleet schedule</title><style>body{font:15px system-ui;max-width:1250px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}code{color:#9fd}</style><h1>Normies service fleet schedule</h1><p>Status: <b>${esc(p.status)}</b> | ${esc(p.window.start)} through ${esc(p.window.endExclusive)}</p><p>${esc(p.boundary)}</p><p>${esc(p.newVerb)}</p><table><tr><th>Day</th><th>Priority</th><th>Normie</th><th>Owner</th><th>Task</th><th>Command</th></tr>${p.tasks.map(t => `<tr><td>${esc(t.day)}</td><td class="${esc(t.priority)}">${esc(t.priority)}</td><td>${esc(t.normieName)} (#${esc(t.tokenId)})</td><td>${esc(t.owner)}</td><td>${esc(t.title)}</td><td><code>${esc(t.safeCommand)}</code></td></tr>`).join('')}</table><h2>Next safe actions</h2><ul>${(p.nextActions.length ? p.nextActions : ['No review tasks in this horizon.']).map(x => `<li>${esc(x)}</li>`).join('')}</ul>`; }
function csvText(p) { return [['day','priority','tokenId','normieName','owner','lane','title','safeCommand','proof','evidencePath'], ...p.tasks.map(t => [t.day,t.priority,t.tokenId,t.normieName,t.owner,t.lane,t.title,t.safeCommand,t.proof,t.evidencePath])].map(r => r.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return `#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e 'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("fleet-schedule.json","utf8")); if(p.schema!=="normies.serviceFleetSchedule.v1"||!p.localOnly||!p.tasks?.length||p.tasks.some(t=>/PRIVATE_KEY|cast\\s+send|--broadcast|--live/.test(t.safeCommand))) process.exit(1); console.log("PASS fleet schedule",p.summary.tasks,"tasks",p.status);'\n`; }

export function writeFleetSchedule(packet, out = DEFAULT_OUT) {
  const dir = path.join(out, `schedule-${packet.window.start}-to-${packet.window.endExclusive}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'fleet-schedule.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'fleet-schedule.md'), markdown(packet));
  fs.writeFileSync(path.join(dir, 'fleet-schedule.csv'), csvText(packet));
  fs.writeFileSync(path.join(dir, 'index.html'), html(packet));
  fs.writeFileSync(path.join(dir, 'verify-fleet-schedule.sh'), verifier(), { mode: 0o755 });
  return dir;
}

function usage() { console.log('Usage: node src/agent-tools/service-fleet-scheduler.mjs [--input DIR] [--horizon-days N] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) usage();
    else {
      const packet = buildFleetSchedule({ calendars: loadCalendars(opts.input), horizonDays: opts.horizonDays });
      packet.outputDir = rel(writeFleetSchedule(packet, opts.out));
      console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_FLEET_SCHEDULE ${packet.status} tasks=${packet.summary.tasks} review=${packet.summary.counts.REVIEW} output=${packet.outputDir}`);
    }
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}
