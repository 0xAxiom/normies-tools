#!/usr/bin/env node
/**
 * toolpass-endpoint-authorizer.mjs — Offline endpoint entitlement check for Tool-Pass-bound Normies.
 *
 * Converts the Tool Pass access predicate into the first consumer decision an
 * endpoint needs: given a wallet owner and endpoint id, should premium access be
 * granted because that owner currently holds a Tool-Pass-bound Normie?
 *
 * No RPC, no API calls, no signing, no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/toolpass-endpoint-authorizer.mjs --latest --owner 0x... --endpoint axiom.premium.mcp
 *   node src/agent-tools/toolpass-endpoint-authorizer.mjs --snapshot data/watchlist/snapshots/latest.json --owner 0x... --endpoint axiom.premium.mcp --json
 *   node src/agent-tools/toolpass-endpoint-authorizer.mjs --latest --owner 0x... --endpoint axiom.premium.mcp --require-type Tool --json
 *   node src/agent-tools/toolpass-endpoint-authorizer.mjs --latest --owner 0x... --endpoint axiom.premium.mcp --simulate-transfer 7593:0xabc...
 *   node src/agent-tools/toolpass-endpoint-authorizer.mjs --self-test
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const WATCHLIST_SNAPSHOTS_DIR = path.join(ROOT, "data", "watchlist", "snapshots");

const DEFAULT_POLICY = Object.freeze({
  version: 1,
  premiumEndpoints: [
    "axiom.premium.agent-card",
    "axiom.premium.mcp",
    "axiom.premium.toolpass",
  ],
});

function usage() {
  console.log(`Usage:
  node src/agent-tools/toolpass-endpoint-authorizer.mjs --latest --owner <0xWallet> --endpoint <endpointId> [--json] [--policy <file>] [--require-type <AgentType>] [--simulate-transfer <tokenId:0xOwner>]
  node src/agent-tools/toolpass-endpoint-authorizer.mjs --snapshot <path> --owner <0xWallet> --endpoint <endpointId> [--json] [--policy <file>] [--require-type <AgentType>] [--simulate-transfer <tokenId:0xOwner>]
  node src/agent-tools/toolpass-endpoint-authorizer.mjs --self-test

Offline endpoint entitlement check for Tool-Pass-bound Normies.
No RPC, no API calls, no signing, no on-chain writes.`);
}

function parseArgs(argv) {
  const opts = {
    latest: false,
    snapshot: null,
    owner: null,
    endpoint: null,
    policy: null,
    requireType: null,
    simulateTransfer: null,
    json: false,
    selfTest: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--latest") opts.latest = true;
    else if (a === "--snapshot") opts.snapshot = requireValue(argv, ++i, a);
    else if (a === "--owner") opts.owner = requireValue(argv, ++i, a);
    else if (a === "--endpoint") opts.endpoint = requireValue(argv, ++i, a);
    else if (a === "--policy") opts.policy = requireValue(argv, ++i, a);
    else if (a === "--require-type") opts.requireType = requireValue(argv, ++i, a);
    else if (a === "--simulate-transfer") opts.simulateTransfer = parseTransfer(requireValue(argv, ++i, a));
    else if (a === "--json") opts.json = true;
    else if (a === "--self-test") opts.selfTest = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (opts.help || opts.selfTest) return opts;
  const selectors = [opts.latest, Boolean(opts.snapshot)].filter(Boolean).length;
  if (selectors !== 1) throw new Error("Choose exactly one input: --latest or --snapshot <path>");
  if (!isAddress(opts.owner)) throw new Error("--owner must be a full EVM address");
  if (!opts.endpoint) throw new Error("--endpoint is required");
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

function normalizeAddress(v) {
  return String(v || "").toLowerCase();
}

function normalizeType(v) {
  return String(v || "").trim().toLowerCase();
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

function loadPolicy(file) {
  if (!file) return DEFAULT_POLICY;
  const policyPath = path.resolve(file);
  const policy = readJson(policyPath);
  if (!Array.isArray(policy.premiumEndpoints)) throw new Error("Policy must contain premiumEndpoints[]");
  return { ...policy, policyPath };
}

function normalizeAgent(agent) {
  const tokenId = String(agent.tokenId);
  return {
    tokenId,
    name: agent.name || `Normie #${tokenId}`,
    type: agent.type || "unknown",
    owner: agent.owner || null,
    tba: agent.tba || null,
    toolPassCount: Number(agent.toolPassCount || 0),
    awakened: Boolean(agent.awakened),
    agentId: agent.agentId || null,
  };
}

function applyTransfer(agents, transfer) {
  if (!transfer) return agents;
  let found = false;
  const next = agents.map(agent => {
    if (String(agent.tokenId) !== transfer.tokenId) return agent;
    found = true;
    return { ...agent, previousOwner: agent.owner || null, owner: transfer.owner };
  });
  if (!found) throw new Error(`Token ${transfer.tokenId} not found in snapshot`);
  return next;
}

function premiumHolder(agent) {
  const bound = agent.toolPassCount > 0;
  const fieldsValid = isAddress(agent.owner) && isAddress(agent.tba);
  return {
    premium: bound && fieldsValid,
    holder: bound && fieldsValid ? agent.owner : null,
    reason: bound && fieldsValid
      ? "Normie TBA holds Tool Pass; current owner is authorized"
      : bound
        ? "Tool Pass present but owner/TBA field is invalid"
        : "Normie TBA does not hold a Tool Pass",
  };
}

function authorize(snapshotPath, snapshot, opts, policy) {
  const owner = normalizeAddress(opts.owner);
  const requiredType = normalizeType(opts.requireType);
  const endpoints = new Set(policy.premiumEndpoints);
  const endpointAllowedByPolicy = endpoints.has(opts.endpoint);
  const original = snapshot.agents.map(normalizeAgent);
  const agents = applyTransfer(original, opts.simulateTransfer || null);
  const holders = agents
    .map(agent => ({ ...agent, access: premiumHolder(agent) }))
    .filter(agent => agent.access.premium);
  const ownerMatches = endpointAllowedByPolicy
    ? holders.filter(agent => normalizeAddress(agent.access.holder) === owner)
    : [];
  const matches = requiredType
    ? ownerMatches.filter(agent => normalizeType(agent.type) === requiredType)
    : ownerMatches;
  const allowed = endpointAllowedByPolicy && matches.length > 0;
  const reason = !endpointAllowedByPolicy
    ? "Endpoint is not in the premium endpoint policy"
    : allowed
      ? (requiredType
        ? `Owner holds at least one Tool-Pass-bound ${opts.requireType} Normie for this endpoint`
        : "Owner holds at least one Tool-Pass-bound Normie for this endpoint")
      : requiredType && ownerMatches.length > 0
        ? `Owner holds Tool-Pass-bound Normies, but none match required type: ${opts.requireType}`
        : "Owner does not currently hold a Tool-Pass-bound Normie";
  return {
    ok: true,
    allowed,
    owner: opts.owner,
    endpoint: opts.endpoint,
    requiredType: opts.requireType || null,
    reason,
    snapshotPath,
    timestamp: snapshot.timestamp || null,
    policyVersion: policy.version || null,
    policyPath: policy.policyPath || "default:toolpass-endpoint-authorizer",
    checked: agents.length,
    premiumHolderCount: holders.length,
    matchedTokenIds: matches.map(agent => agent.tokenId),
    matches: matches.map(agent => ({
      tokenId: agent.tokenId,
      name: agent.name,
      type: agent.type,
      owner: agent.owner,
      tba: agent.tba,
      toolPassCount: agent.toolPassCount,
      agentId: agent.agentId,
    })),
    simulation: opts.simulateTransfer ? { tokenId: opts.simulateTransfer.tokenId, to: opts.simulateTransfer.owner } : null,
    responseHeaders: allowed ? {
      "X-Axiom-ToolPass-Access": "premium",
      "X-Axiom-ToolPass-Endpoint": opts.endpoint,
      "X-Axiom-ToolPass-Normie": matches[0]?.tokenId || "",
      "X-Axiom-ToolPass-Normie-Type": matches[0]?.type || "",
    } : {
      "X-Axiom-ToolPass-Access": "none",
      "X-Axiom-ToolPass-Endpoint": opts.endpoint,
      ...(opts.requireType ? { "X-Axiom-ToolPass-Required-Type": opts.requireType } : {}),
    },
  };
}

function renderText(report) {
  const lines = [];
  lines.push("Normies Tool Pass endpoint authorizer — offline entitlement");
  lines.push(`Decision: ${report.allowed ? "ALLOW premium" : "DENY premium"}`);
  lines.push(`Owner: ${short(report.owner)} | Endpoint: ${report.endpoint}`);
  if (report.requiredType) lines.push(`Required Normie type: ${report.requiredType}`);
  lines.push(`Reason: ${report.reason}`);
  lines.push(`Snapshot: ${report.snapshotPath}`);
  lines.push(`Checked: ${report.checked} | Premium holders: ${report.premiumHolderCount} | Matches: ${report.matchedTokenIds.join(",") || "none"}`);
  if (report.simulation) lines.push(`Simulation: token #${report.simulation.tokenId} owner -> ${short(report.simulation.to)}`);
  for (const [k, v] of Object.entries(report.responseHeaders)) lines.push(`${k}: ${v}`);
  return lines.join("\n");
}

function runSelfTest() {
  const owner = "0x1111111111111111111111111111111111111111";
  const nextOwner = "0x2222222222222222222222222222222222222222";
  const stranger = "0x4444444444444444444444444444444444444444";
  const tba = "0x3333333333333333333333333333333333333333";
  const fixture = {
    timestamp: "fixture",
    agents: [
      { tokenId: 1, name: "Bound", type: "Tool", owner, tba, awakened: true, toolPassCount: 1 },
      { tokenId: 2, name: "Unbound", type: "Lore", owner, tba, awakened: true, toolPassCount: 0 },
      { tokenId: 3, name: "Malformed", type: "Tool", owner, tba: "not-an-address", awakened: true, toolPassCount: 1 },
    ],
  };
  const policy = DEFAULT_POLICY;
  const endpoint = "axiom.premium.mcp";
  const errors = [];
  const boundOwner = authorize("fixture.json", fixture, { owner, endpoint }, policy);
  const typeMatched = authorize("fixture.json", fixture, { owner, endpoint, requireType: "tool" }, policy);
  const typeMismatched = authorize("fixture.json", fixture, { owner, endpoint, requireType: "Lore" }, policy);
  const unknownEndpoint = authorize("fixture.json", fixture, { owner, endpoint: "axiom.free.status" }, policy);
  const strangerCheck = authorize("fixture.json", fixture, { owner: stranger, endpoint }, policy);
  const afterTransferOld = authorize("fixture.json", fixture, { owner, endpoint, simulateTransfer: { tokenId: "1", owner: nextOwner } }, policy);
  const afterTransferNew = authorize("fixture.json", fixture, { owner: nextOwner, endpoint, simulateTransfer: { tokenId: "1", owner: nextOwner } }, policy);
  if (!boundOwner.allowed || boundOwner.matchedTokenIds.join(",") !== "1") errors.push("bound owner should be allowed by token #1 only");
  if (!typeMatched.allowed || typeMatched.requiredType !== "tool" || typeMatched.matchedTokenIds.join(",") !== "1") errors.push("required type should allow matching Tool-type bound Normie");
  if (typeMismatched.allowed || typeMismatched.reason !== "Owner holds Tool-Pass-bound Normies, but none match required type: Lore") errors.push("required type should deny non-matching bound Normie type");
  if (unknownEndpoint.allowed) errors.push("unknown endpoint must deny even for a bound owner");
  if (strangerCheck.allowed) errors.push("stranger must not be allowed");
  if (afterTransferOld.allowed) errors.push("previous owner must lose access after simulated transfer");
  if (!afterTransferNew.allowed || afterTransferNew.matchedTokenIds.join(",") !== "1") errors.push("new owner should gain access after simulated transfer");
  return { ok: errors.length === 0, errors, cases: 7 };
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
    const policy = loadPolicy(opts.policy);
    const report = authorize(snapshotPath, data, opts, policy);
    console.log(opts.json ? JSON.stringify(report, null, 2) : renderText(report));
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

main();
