# 2026-10-10 14:19 PDT — Tool Pass request ticket

## Purpose

Advance the Normies ↔ AXIOM Tool Pass bridge without live binding, signing, payment, deployment, transfer, or broadcast. Prior receipts proved that premium access can follow a Normie owner through resale when the Tool Pass stays in the Normie's TBA. This increment adds the next consumer seam: a request-scoped access ticket that binds the entitlement to one endpoint call.

## Artifact

- `src/agent-tools/toolpass-request-ticket.mjs`
- `test-toolpass-request-ticket.mjs`
- README usage and queue entry updated.

The ticket is local-only and unsigned. It binds:

- chain id (`eip155:8453` default)
- endpoint id
- request nonce
- deadline
- caller wallet
- Normie token id/current owner
- Normie TBA
- Tool Pass count

It emits an `access_digest` plus response-header-shaped fields for a future gateway/verifier, but performs no cryptographic signing and no network call.

## Verification

```bash
node --check src/agent-tools/toolpass-request-ticket.mjs
# exit 0

node src/agent-tools/toolpass-request-ticket.mjs --self-test
# PASS toolpass-request-ticket self-test checks=7

npm test
# tests 155
# pass 155
# fail 0
```

Live watchlist-derived local fixture:

```bash
node src/agent-tools/toolpass-request-ticket.mjs --latest --token 7593 --caller 0x95D543f031FE0955fE1dEB1a495Be03D80e070e8 --endpoint axiom.premium.mcp --nonce cron-2026-10-10-1415 --assume-bound --json
```

Receipt excerpt:

- Snapshot: `data/watchlist/snapshots/2026-10-10T16-33-50.json`
- Current live snapshot still has `toolPassCount: 0`; the run used `--assume-bound` explicitly as a proposed-pattern fixture.
- Decision: `allowed: true` under the assumed-bound fixture.
- Digest: `9d85b6d3de3b4155fe56920761d112351b31535b6f1b4a775423142ec423a19c`

## Boundary

No RPC. No API calls. No signing. No payment. No deployment. No Tool Pass transfer. No Normie transfer. No broadcast. This is an offline consumer-path proof only.

## Next safe step

If live binding remains gated, the next local-only increment is a saved-nonce verifier packet that reads ticket JSON plus a local nonce ledger and proves exactly one accept followed by replay denial. The live step — bonding a Tool Pass to a Normie TBA or making a gateway honor this ticket — remains operator-gated.
