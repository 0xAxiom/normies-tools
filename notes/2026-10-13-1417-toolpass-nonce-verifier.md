# 2026-10-13 14:17 PDT — Tool Pass saved-nonce verifier

## Purpose

Advance the Normies ↔ AXIOM Tool Pass bridge without live binding, signing, payment, deployment, transfer, or broadcast. Prior receipts produced an unsigned request-scoped access ticket. This increment adds the next gateway seam: a saved-nonce verifier packet that reads a ticket JSON plus a local nonce ledger and proves exactly one fresh accept followed by same-nonce replay denial.

## Artifact

- `src/agent-tools/toolpass-nonce-verifier.mjs`
- `test-toolpass-nonce-verifier.mjs`
- `data/toolpass-nonce-verifiers/2026-10-13-request-ticket.json`
- `data/toolpass-nonce-verifiers/2026-10-13-nonce-ledger.json`
- `data/toolpass-nonce-verifiers/2026-10-13-verifier-packet.json`
- README usage and queue entry updated.

The verifier is local-only and does not mutate the ledger. It validates that the ticket is local-only, unsigned, allowed, digest-bound, and nonce-bearing, then emits a packet with:

- first decision: fresh nonce accepted;
- replay decision: same nonce denied as already used;
- source ticket path and local nonce ledger path;
- `mutates_ledger:false` boundary receipt.

## Verification

```bash
node --check src/agent-tools/toolpass-nonce-verifier.mjs
# exit 0

node src/agent-tools/toolpass-nonce-verifier.mjs --self-test
# PASS toolpass-nonce-verifier self-test checks=4

npm test
# tests 183
# pass 183
# fail 0
```

Saved fixture packet:

```bash
node src/agent-tools/toolpass-request-ticket.mjs --latest --token 7593 --caller 0x95D543f031FE0955fE1dEB1a495Be03D80e070e8 --endpoint axiom.premium.mcp --nonce cron-2026-10-13-1415 --assume-bound --json > data/toolpass-nonce-verifiers/2026-10-13-request-ticket.json
node src/agent-tools/toolpass-nonce-verifier.mjs --ticket data/toolpass-nonce-verifiers/2026-10-13-request-ticket.json --ledger data/toolpass-nonce-verifiers/2026-10-13-nonce-ledger.json
```

Receipt excerpt:

- Ticket digest: `938611222201a311a194bcac9476df87267330dc253c587ca2818d8259ca1148`
- First decision: `ALLOW` because nonce `cron-2026-10-13-1415` is fresh.
- Replay decision: `DENY` because the same nonce is already used in the simulated post-accept verifier state.
- Ledger before accept contained nonce: `false`.
- Packet boundary: `no RPC`, `no API calls`, `no signing`, `no payment`, `no deployment`, `no transfers`, `no broadcast`, `no ledger mutation`.

## Boundary

No RPC. No API calls. No signing. No payment. No deployment. No Tool Pass transfer. No Normie transfer. No broadcast. No ledger mutation. This is an offline consumer-path proof only.

## Next safe step

If live binding remains gated, the next local-only increment is a gateway receipt adapter that consumes the nonce-verifier packet and renders a client-facing ACCEPT / REPLAY_DENIED envelope. The live step — bonding a Tool Pass to a Normie TBA or making a gateway honor this ticket — remains operator-gated.
