#!/usr/bin/env node
/**
 * toolpass-access-gate.mjs — Offline access predicate for Tool-Pass-bound Normies.
 *
 * Evaluates the proposed rule: if a Normie's TBA holds an AXIOM Tool Pass,
 * premium endpoint access follows the current Normie owner. This is a local
 * consumer-side guard: no RPC, no API calls, no signing, no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/toolpass-access-gate.mjs --snapshot data/watchlist/snapshots/latest.json
 *   node src/agent-tools/toolpass-access-gate.mjs --latest --json
 *   node src/agent-tools/toolpass-access-gate.mjs --latest --simulate-transfer 7593:0xabc...
 *   node src/agent-tools/toolpass-access-gate.mjs --self-test
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const WATCHLIST_SNAPSHOTS_DIR = path.join(ROOT, "data", "watchlist", "snapshots");

function usage() {
  console.log(`Usage:
  node src/agent-tools/toolpass-access-gate.mjs --latest [--json] [--simulate-transfer <tokenId:0xOwner>]
  node src/agent-tools/toolpass-access-gate.mjs --snapshot <path> [--json] [--simulate-transfer <tokenId:0xOwner>]
  node src/agent-tools/toolpass-access-gate.mjs --self-test

Offline consumer predicate for the proposed Tool-Pass-bound Normie pattern.
No RPC, no API calls, no signing, no on-chain writes.`);
}

function parseArgs(argv) {
  const opts = { latest: false, snapshot: null, json: false, simulateTransfer: null, selfTest: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--latest") opts.latest = true;
    else if (a === "--snapshot") opts.snapshot = requireValue(argv, ++i, a);
    else if (a === "--simulate-transfer") opts.simulateTransfer = parseTransfer(requireValue(argv, ++i, a));
    else if (a === "--json") opts.json = true;
    else if (a === "--self-test") opts.selfTest = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (opts.help || opts.selfTest) return opts;
  const selectors = [opts.latest, Boolean(opts.snapshot)].filter(Boolean).length;
  if (selectors !== 1) throw new Error("Choose exactly one input: --latest or --snapshot <path>");
  return opts;
}

function requireValue(argv, idx, flag) {
  const v = argv[idx];
  if (!v || v.startsWith("--")) throw new Error(`${flag} requires a value`);
  return v;
}

function parseTransfer(v) {
  const [tokenId, owner] = String(v).split(":");
  if (!/^\d+$/.test(tokenId || "")) throw new Error("--simulate-transfer must be tokenId:0xOwner");
  if (!isAddress(owner)) throw new Error("--simulate-transfer owner must be a full EVM address");
  return { tokenId: String(Number(tokenId)), owner };
}

function isAddress(v) {
  return /^0x[a-fA-F0-9]{40}$/.test(String(v || ""));
}

function short(v) {
  if (!v || String(v).length < 12) return String(v || "unknown");
  const s = String(v);
  return `${s.slice(0, 6)}...${s.slice(-4)}`;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function latestSnapshotPath() {
  if (!fs.existsSync(WATCHLIST_SNAPSHOTS_DIR)) throw new Error(`Missing watchlist snapshot dir: ${WATCHLIST_SNAPSHOTS_DIR}`);
  const files = fs.readdirSync(WATCHLIST_SNAPSHOTS_DIR).filter(f => f.endsWith(".json")).sort();
  if (!files.length) throw new Error(`No watchlist snapshots found in ${WATCHLIST_SNAPSHOTS_DIR}`);
  return path.join(WATCHLIST_SNAPSHOTS_DIR, files.at(-1));
}

function loadSnapshot(opts) {
  const snapshotPath = opts.latest ? latestSnapshotPath() : path.resolve(opts.snapshot);
  const data = readJson(snapshotPath);
  if (!Array.isArray(data.agents)) throw new Error("Snapshot must contain an agents array");
  return { snapshotPath, data };
}

function normalizeAgent(agent) {
  const tokenId = String(agent.tokenId);
  return {
    tokenId,
    name: agent.name || `Normie #${tokenId}`,
    type: agent.type || "unknown",
    owner: agent.owner || null,
    tba: agent.tba || null,
    tbaDeployedL1: Boolean(agent.tbaDeployedL1),
    tbaDeployedBase: Boolean(agent.tbaDeployedBase),
    toolPassCount: Number(agent.toolPassCount || 0),
    awakened: Boolean(agent.awakened),
    agentId: agent.agentId || null,
  };
}

function evaluateAgent(agent) {
  const a = normalizeAgent(agent);
  const bound = a.toolPassCount > 0;
  const holder = bound ? a.owner : null;
  const readyForPremium = bound && isAddress(a.owner) && isAddress(a.tba);
  return {
    tokenId: a.tokenId,
    name: a.name,
    type: a.type,
    tba: a.tba,
    owner: a.owner,
    awakened: a.awakened,
    agentId: a.agentId,
    toolPassCount: a.toolPassCount,
    access: {
      premium: readyForPremium,
      holder,
      reason: readyForPremium
        ? "Normie TBA holds Tool Pass; current Normie owner is authorized"
        : bound
          ? "Tool Pass present but owner/TBA field is invalid"
          : "Normie TBA does not hold a Tool Pass",
    },
  };
}

function applyTransfer(agents, transfer) {
  if (!transfer) return { agents, simulation: null };
  let found = false;
  const next = agents.map(agent => {
    if (String(agent.tokenId) !== transfer.tokenId) return agent;
    found = true;
    return { ...agent, previousOwner: agent.owner || null, owner: transfer.owner };
  });
  if (!found) throw new Error(`Token ${transfer.tokenId} not found in snapshot`);
  return {
    agents: next,
    simulation: { tokenId: transfer.tokenId, to: transfer.owner },
  };
}

function buildReport(snapshotPath, snapshot, opts = {}) {
  const original = snapshot.agents.map(normalizeAgent);
  const { agents, simulation } = applyTransfer(original, opts.simulateTransfer || null);
  const rows = agents.map(evaluateAgent);
  const bound = rows.filter(r => r.toolPassCount > 0);
  const transferred = simulation ? rows.find(r => r.tokenId === simulation.tokenId) : null;
  const previous = simulation ? original.find(r => r.tokenId === simulation.tokenId) : null;
  const transferVerdict = simulation ? {
    tokenId: simulation.tokenId,
    previousOwner: previous?.owner || null,
    currentOwner: transferred?.owner || null,
    previousOwnerAuthorizedAfterTransfer: false,
    currentOwnerAuthorizedAfterTransfer: Boolean(transferred?.access.premium),
    bondTransfersWithNormie: Boolean(transferred?.access.premium && previous?.owner !== transferred?.owner),
    reason: transferred?.access.premium
      ? "Access follows owner field while Tool Pass remains held by the Normie TBA"
      : "No premium access after simulated transfer because the TBA is not Tool-Pass-bound",
  } : null;
  return {
    ok: true,
    snapshotPath,
    timestamp: snapshot.timestamp || null,
    checked: rows.length,
    boundCount: bound.length,
    premiumHolderCount: rows.filter(r => r.access.premium).length,
    simulation: transferVerdict,
    rows,
  };
}

function renderText(report) {
  const lines = [];
  lines.push("Normies Tool Pass access gate — offline predicate");
  lines.push(`Snapshot: ${report.snapshotPath}`);
  lines.push(`Checked: ${report.checked} | Tool-Pass-bound: ${report.boundCount} | Premium holders: ${report.premiumHolderCount}`);
  if (report.simulation) {
    const s = report.simulation;
    lines.push(`Simulation token #${s.tokenId}: ${short(s.previousOwner)} → ${short(s.currentOwner)} | transfers-with-Normie=${s.bondTransfersWithNormie}`);
  }
  for (const row of report.rows) {
    lines.push(`${row.access.premium ? "✓" : "·"} #${row.tokenId} ${row.name} owner=${short(row.owner)} tba=${short(row.tba)} toolPass=${row.toolPassCount} access=${row.access.premium ? "premium" : "none"}`);
  }
  return lines.join("\n");
}

function runSelfTest() {
  const beforeOwner = "0x1111111111111111111111111111111111111111";
  const afterOwner = "0x2222222222222222222222222222222222222222";
  const tba = "0x3333333333333333333333333333333333333333";
  const fixture = {
    timestamp: "fixture",
    agents: [
      { tokenId: 1, name: "Bound", owner: beforeOwner, tba, awakened: true, toolPassCount: 1 },
      { tokenId: 2, name: "Unbound", owner: beforeOwner, tba, awakened: true, toolPassCount: 0 },
    ],
  };
  const initial = buildReport("fixture.json", fixture, {});
  const transferred = buildReport("fixture.json", fixture, { simulateTransfer: { tokenId: "1", owner: afterOwner } });
  const unboundTransferred = buildReport("fixture.json", fixture, { simulateTransfer: { tokenId: "2", owner: afterOwner } });
  const errors = [];
  if (!initial.rows.find(r => r.tokenId === "1")?.access.premium) errors.push("bound Normie should grant premium access");
  if (initial.rows.find(r => r.tokenId === "2")?.access.premium) errors.push("unbound Normie should not grant premium access");
  if (!transferred.simulation?.bondTransfersWithNormie) errors.push("bound transfer should move access to current owner");
  if (transferred.simulation?.previousOwnerAuthorizedAfterTransfer) errors.push("previous owner must not remain authorized after transfer");
  if (unboundTransferred.simulation?.currentOwnerAuthorizedAfterTransfer) errors.push("unbound transfer must not authorize current owner");
  return { ok: errors.length === 0, errors, cases: 5 };
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    if (opts.selfTest) {
      const result = runSelfTest();
      console.log(JSON.stringify(result, null, 2));
      if (!result.ok) process.exit(1);
      return;
    }
    const { snapshotPath, data } = loadSnapshot(opts);
    const report = buildReport(snapshotPath, data, opts);
    console.log(opts.json ? JSON.stringify(report, null, 2) : renderText(report));
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

main();
