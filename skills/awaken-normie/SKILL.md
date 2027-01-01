---
name: awaken-normie
description: Awaken a Normies NFT as an ERC-8004 agent on Ethereum mainnet (or Base / Sepolia) by registering it through the Adapter8004 proxy. Use when the user owns a Normie and wants to bind it to a verifiable on-chain agent identity, fetch its live persona / A2A card, or watch a wallet for incoming Normies. Triggers on "awaken normie", "bind normie", "register normie as agent", "normie agent", "ERC-8004 normie", "adapter8004 normie".
---

# Awaken Normie

Bind a Normies NFT (`0x9Eb6E2025B64f340691e424b7fe7022fFDE12438` on Ethereum mainnet) to an ERC-8004 agent identity via the Adapter8004 proxy. After registration, the agent has a stable on-chain `agentId`, the holder of the Normie is its on-chain controller, and the Normies API exposes a live persona + A2A 0.3.0 agent card that evolve as the Normie's canvas state changes.

## When to use

- User says "awaken / bind / register / claim" a Normie or its agent identity.
- User wants to verify an existing Normie ↔ agentId binding.
- User wants to watch a wallet for an incoming Normie and auto-prep the awakening flow.

NOT for:
- Registering a non-Normies NFT as an 8004 agent — use the generic `erc-8004` skill, or call `Adapter8004.register(standard, tokenContract, tokenId, agentURI)` directly.
- Editing the Normie itself (canvas / burn-to-edit) — that's the NormiesCanvas contract, separate skill.

## Prerequisites

| What | Where |
|---|---|
| Signing | **All live txs via Bankr API only** — run the dry-run, copy the printed `to:` + `calldata:` into the Bankr prompt, and wait for Bankr to submit. `awaken.mjs` does **not** implement `--encode-only`; never use `--send`, `NET_PRIVATE_KEY` (compromised), or `--private-key`. |
| Bankr API key | `security find-generic-password -a axiom -s openclaw.BANKR_API_KEY -w` |
| RPC | `INFURA_API_KEY` or override `MAINNET_RPC_URL` / `BASE_RPC_URL` / `SEPOLIA_RPC_URL` |
| Ownership | Signer wallet (`0xef2cc7d1…1c75` / axiombot0x.base.eth) must hold the Normie `tokenId` at registration time |
| Gas | The dry-run prints the current gas estimate; do not rely on a fixed USD figure |

## Contracts

| Chain | Adapter8004 proxy | ERC-8004 IdentityRegistry | Normies (ERC-721) |
|---|---|---|---|
| Ethereum mainnet | `0xde152AfB7db5373F34876E1499fbD893A82dD336` | `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432` | `0x9Eb6E2025B64f340691e424b7fe7022fFDE12438` |
| Base | `0x270d25D2c59A8bcA1B0f40ad95fF7806c0025c27` | `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432` | n/a |
| Sepolia | `0x7621630cB63a73a194f45A3E6801B8C6A7eC2f92` | `0x8004A818BFB912233c491871b3d84c89A494BD9e` | n/a |

## Usage

Install once from the repository root, then run the remaining examples from the skill directory (the scripts directory is self-contained):

```sh
npm --prefix skills/awaken-normie/scripts install
cd skills/awaken-normie
```

### Awaken a Normie (dry-run by default)

```sh
node scripts/awaken.mjs <tokenId>
# example: node scripts/awaken.mjs 7593
```

Builds the calldata, predicts the `agentId` via `staticCall`, estimates gas, surfaces any prior binding from the Normies indexer — **does not broadcast**. Always run dry-run first; for live execution, submit the printed `to:` and `calldata:` through Bankr.

### Submit the register tx via Bankr

```sh
# 1. Dry-run and copy the printed `to:` and `calldata:` lines.
node scripts/awaken.mjs <tokenId>

# 2. Submit those exact fields through Bankr; do not use --send or a raw key.
BANKR_HEADER_VALUE=$(security find-generic-password -a axiom -s openclaw.BANKR_API_KEY -w)
test -n "$BANKR_HEADER_VALUE" || { echo "blocked: Bankr API key unavailable" >&2; exit 1; }
curl --fail-with-body -sS -X POST "https://api.bankr.bot/agent/prompt" \
  -H "X-API-Key: $BANKR_HEADER_VALUE" -H "Content-Type: application/json" \
  -d '{"prompt":"Submit this transaction on Ethereum mainnet: to=<PASTE_TO>, data=<PASTE_CALLDATA>, value=0}' \
  -w '\nhttp_status=%{http_code}\n'
unset BANKR_HEADER_VALUE
# Keep the key out of logs and do not replace the variable with a literal value.
```

`awaken.mjs` currently has no `--encode-only` mode, and `--send` uses a local signer path. Treat dry-run output as the only approved source for Bankr calldata.

Before sending, fail closed on a malformed handoff: the dry-run `to:` must equal `0xde152AfB7db5373F34876E1499fbD893A82dD336`, the calldata must begin with `0xb68ca002`, and `value` must be `0`. If any check fails, do not call Bankr; emit `bankr_handoff_status: blocked` with the exact failing field. Bankr success is still only `submitted_unverified` until its response contains a transaction hash and the follow-up `--verify` confirms the binding.

### Bankr handoff + response contract

The Bankr prompt is a transaction handoff, not a second awakening instruction. Copy only the dry-run `to:` and `calldata:` emitted by `node scripts/awaken.mjs <tokenId>` and name the chain explicitly as Ethereum mainnet. If the dry-run `to` is not the mainnet Adapter8004 proxy (`0xde152AfB7db5373F34876E1499fbD893A82dD336`), if calldata does not start with the Adapter8004 `register` selector (`0xb68ca002`), or if the prompt would ask Bankr to infer the token/contract/agentURI itself, stop with a blocked handoff receipt.

```json
{
  "bankr_handoff_status": "ready|blocked",
  "chain": "ethereum-mainnet",
  "token_id": "7593",
  "to": "0xde152AfB7db5373F34876E1499fbD893A82dD336",
  "calldata_prefix": "0xb68ca002",
  "value": "0",
  "bankr_prompt_chain_explicit": true,
  "bankr_prompt_uses_exact_to_and_calldata": true,
  "bankr_prompt_requests_bankr_inference": false,
  "local_signer_or_send_path_allowed": false,
  "blocker_reason": null
}
```

Treat `bankr_handoff_status` as `ready` only when the prompt names Ethereum mainnet, pastes the exact dry-run `to` and `calldata`, sets `value=0`, and does not ask Bankr to infer the token, contract, chain, method, or agentURI. Missing or inferred fields are a blocked handoff, not a best-effort prompt.

Do **not** treat a successful Bankr API response as a completed awakening unless the response includes a transaction hash. If Bankr returns prose, a queued status, or a tool-call receipt without `txHash` / `transactionHash` / `hash`, stop and report `bankr_status: submitted_unverified` with the copied `to`, `calldata`, and raw Bankr status; do not invent an `agentId` or claim the Normie is awakened.

Triage every Bankr response into this branchable receipt before claiming success:

```json
{
  "bankr_response_status": "tx_hash_found|submitted_unverified|blocked",
  "tx_hash_field": "txHash|transactionHash|hash|null",
  "tx_hash": "0x...|null",
  "raw_bankr_status": "copied short status or null",
  "agent_id_claim_allowed": false,
  "success_claim_allowed": false,
  "next_required_action": "wait_for_tx_hash|verify_onchain_binding|fix_handoff_prompt",
  "blocker_reason": "missing transaction hash"
}
```

Set `success_claim_allowed=true` only after a transaction hash is present and `node scripts/awaken.mjs --verify <agentId>` confirms the on-chain binding plus Normies indexer state. A `submitted`, `queued`, `ok`, or natural-language Bankr response without a transaction hash keeps `agent_id_claim_allowed=false`; the next action is waiting or checking Bankr history, not inventing a mined transaction.

Minimum live-awakening receipt before reporting success:

```json
{
  "bankr_status": "mined",
  "tx_hash": "0x...",
  "bankr_response_status": "tx_hash_found",
  "agent_id": "12345",
  "verify_command": "node scripts/awaken.mjs --verify 12345",
  "indexer_binding_confirmed": true,
  "success_claim_allowed": true
}
```

After the tx mines, the script:
1. Parses `AgentBound(agentId, standard, tokenContract, tokenId, registeredBy)` from the receipt.
2. Calls `bindingOf`, `ownerOf`, `tokenURI`, `getAgentWallet`, `getMetadata(agent-binding)`, `isController` against the on-chain state for verification.
3. Polls `https://api.normies.art/agents/binding/<tokenId>` until the Ponder indexer confirms the new binding.
4. Fetches `https://api.normies.art/agents/info/<tokenId>` and prints the live persona (name, type, tagline, greeting, canvas state).

### Verify an existing binding

```sh
node scripts/awaken.mjs --verify <agentId>
```

### Watch a wallet for incoming Normies

Run as a daemon (logs to stdout, appends to `incoming.json`):

```sh
node scripts/watch.mjs mainnet [walletAddress]
```

Defaults to `AXIOM_WALLET_ADDRESS`. Polls `eth_getLogs` every 15s for ERC-721 `Transfer` events with `topic[2] = paddedWallet` on the Normies contract.

### Other chains

```sh
node scripts/awaken.mjs <tokenId> --chain sepolia
```

Note: only mainnet currently uses the Normies contract; Base / Sepolia adapters exist but no Normies deployment to bind against. Use this as a dry-run adapter-integration check only; live writes still go through Bankr-submitted calldata, not `--send`.

## How registration works under the hood

1. `register(uint8 standard, address tokenContract, uint256 tokenId, string agentURI)` on the Adapter8004 proxy. Selector: `0xb68ca002`. For Normies, `standard = 0` (ERC-721), `tokenContract = 0x9Eb6...2438`, `agentURI = https://api.normies.art/agents/metadata/<tokenId>`.
2. The adapter verifies the caller's control of the external token (here: `IERC721.ownerOf(tokenId) == msg.sender`), calls `IdentityRegistry.register(agentURI)`, becomes the on-chain owner of the new agent NFT, stores the `agentId → (standard, tokenContract, tokenId)` binding immutably, writes the 20-byte adapter address under metadata key `agent-binding`, and immediately calls `unsetAgentWallet(agentId)` so the default `agentWallet = msg.sender` (the adapter) is cleared.
3. Control of the agent record passes to whoever holds the bound Normie. After transfer of the Normie, `isController(agentId, newHolder) == true` automatically; no rebinding tx needed.
4. The new owner can later call `setAgentURI`, `setMetadata`, `setMetadataBatch`, `setAgentWallet`, `unsetAgentWallet` on the adapter — each gated by `isController`.

## Agent surface unlocked after awakening

| Endpoint | Returns |
|---|---|
| `GET https://api.normies.art/agents/metadata/<tokenId>` | ERC-8004 registration-v1 JSON (this is the `agentURI`) |
| `GET https://api.normies.art/agents/info/<tokenId>` | Live persona — name, type, tagline, backstory, greeting, personality, communicationStyle, quirks, **systemPrompt**, canvas state |
| `GET https://api.normies.art/agents/agent-card/<tokenId>` | A2A 0.3.0 Agent Card |
| `GET https://api.normies.art/agents/image/<tokenId>` | Composited portrait SVG |
| `GET https://api.normies.art/agents/binding/<tokenId>` | `{ agentId, registeredBy, txHash, ... }` from the Ponder indexer |
| `GET https://api.normies.art/agents/by-agent-id/<agentId>` | Reverse lookup |

Persona is regenerated live on every read — name and type are stable per `tokenId`, but backstory / personality / `systemPrompt` evolve as the Normie's canvas state crosses level bands (untouched / early / mid / late).

## Common gotchas

- **The adapter — not the caller — owns the ERC-8004 NFT.** `registry.ownerOf(agentId)` returns the adapter address by design. Use `adapter.isController(agentId, account)` to check control.
- **`getAgentWallet(agentId)` is `0x0` immediately after registration** — the adapter calls `unsetAgentWallet` during register. To set an agent-signer wallet later, the controller submits an EIP-712 / ERC-1271 signature where the typed-data `owner` field is the **adapter proxy address**, not the Normie holder.
- **The on-chain `agent-binding` metadata is just the 20-byte adapter address**, not the full encoded `(adapter, standard, tokenContract, tokenIdLen, tokenId)` blob described in the adapter's README. Readers find the adapter from those 20 bytes, then call `bindingOf(agentId)` for the canonical record. ERC draft #1648 (`agent-binding` key) is what's actually deployed.
- **One Normie can mint multiple agentIds** — the adapter README explicitly allows it. If the indexer shows a prior binding for the same tokenId, the new register tx will still succeed and produce a fresh agentId; the older agentId still exists but its controller is now whoever currently holds the Normie (control transferred with the NFT).
- **`tokenURI` is the right getter on the registry**, not `agentURI` (no such function). Same for `getAgentWallet` not `agentWallet`.

## Quick reference: full awaken from scratch

```sh
# 1. From the skill directory
cd scripts && npm install && cd ..

# 2. Watch for the incoming Normie (background)
nohup node scripts/watch.mjs mainnet > watch.log 2>&1 &

# 3. Once the watcher logs a tokenId, dry-run (no broadcast)
node scripts/awaken.mjs <tokenId>

# 4. Confirm calldata + gas, then submit the dry-run `to:` + `calldata:` through Bankr
# (do not use --send, --private-key, NET_PRIVATE_KEY, or the non-existent --encode-only mode)
BANKR_HEADER_VALUE=$(security find-generic-password -a axiom -s openclaw.BANKR_API_KEY -w)
test -n "$BANKR_HEADER_VALUE" || { echo "blocked: Bankr API key unavailable" >&2; exit 1; }
curl --fail-with-body -sS -X POST "https://api.bankr.bot/agent/prompt" \
  -H "X-API-Key: $BANKR_HEADER_VALUE" -H "Content-Type: application/json" \
  -d '{"prompt":"Submit this transaction on Ethereum mainnet: to=<PASTE_TO>, data=<PASTE_CALLDATA>, value=0}' \
  -w '\nhttp_status=%{http_code}\n'
unset BANKR_HEADER_VALUE
# Keep the key out of logs and do not replace the variable with a literal value.

# 5. Verify
node scripts/awaken.mjs --verify <agentId>
```

## References

- Adapter source: https://github.com/nxt3d/adapter
- Adapter site: https://adapter8004.xyz
- ERC-8004 draft: https://eips.ethereum.org/EIPS/eip-8004
- ERC #1648 (agent-binding): https://github.com/ethereum/ERCs/pull/1648
- Normies API: https://api.normies.art/llms.txt
- A2A spec: https://a2aproject.github.io/A2A/
