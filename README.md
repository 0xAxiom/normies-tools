# normies-tools

Open-source tooling for [Normies](https://normies.art) — the 10,000 pseudonymous CC0 NFTs on Ethereum that can be awakened as autonomous ERC-8004 agents.

This repo provides everything you need to work with Normie agents: identity resolution, TBA wallets, on-chain messaging, persona generation, and the awakening pipeline itself.

## Tools

### Agent Tools (`src/agent-tools/`)

| Tool | What it does |
|------|-------------|
| **tba-resolver.mjs** | Compute any Normie's ERC-6551 Token Bound Account address. Deterministic CREATE2 — no RPC needed, works offline, supports batch mode. |
| **normie-lookup.mjs** | Full identity resolver. Returns NFT owner, awakened status, ERC-8004 agent binding (via Adapter8004), TBA address, and persona. `--full` adds backstory, personality, trait details, and TBA balances on mainnet + Base. |
| **discover.py** | Scan the `/agents/list` API for newly awakened agents. Dedupes against a local known-agent set. |
| **profile.py** | Cache `/agents/info/<tokenId>` cards locally for any awakened Normie. |
| **capability-matrix.py** | Generate a population survey of all profiled agents — Markdown table + JSON with name, type, tagline, trait clusters, and operator stats. |
| **binding-watch.mjs** | Monitor agent binding changes — detects new awakenings, NFT transfers, operator shifts, and unbindings. Diffs against previous state to surface only changes. |
| **trait-reader.mjs** | Read ERC-7496 dynamic traits for any Normie, both on-chain and from the API. Supports `--check-gate` to verify TraitGatedPredicate access for the Normie's TBA. |
| **compose.py** | Outreach DM composer. One awakened Normie reaches out to another, persona-grounded on both sides. |
| **toolpass-bond.mjs** | Verify and prepare Tool Pass bonding to a Normie's TBA on Base. Checks deployment status, permanent bond property, and generates dry-run transfer TX. |
| **tba-deployer.mjs** | Deploy ERC-6551 TBA for any Normie on L1 and/or Base via `createAccount()`. Dry-run by default and returns unsigned `txRequest.to/calldata/value`; submit that receipt through the approved Bankr/encode-only handoff (the script itself has no `--encode-only` flag). Legacy `--live` is blocked unless `NORMIES_TBA_ALLOW_LIVE=1` for an explicit supervised local-signer session. Prerequisite for cross-chain execution. Supports batch mode. |
| **tba-bridge.mjs** | L1→L2 cross-chain execution via OPStack native bridge. Encodes the full TX chain: L1 TBA → L1CrossDomainMessenger → L2 TBA. Supports raw calldata, ERC-721 transfers, and Net Protocol posts. Dry-run only — outputs calldata + cast command for the Normie owner to sign. |
| **normie-post.mjs** | True Normie-reply pipeline. Generates persona-grounded reply via local LLM, encodes as L1→L2 bridge TX targeting Net Protocol. The Normie's TBA posts on-chain itself — no treasury impersonation. Supports custom topics, raw messages, and bridge prerequisite checks. |
| **awaken-batch.mjs** | Batch-prep multiple Normies for ERC-8004 awakening. Accepts comma-separated IDs, `--range lo-hi`, or `--wallet 0x...` for auto-discovery. Dry-run by default — checks ownership, skips already-awakened tokens, estimates gas, and prints per-token readiness. **Do not use `--send`; live register txs must use dry-run calldata submitted through Bankr.** |
| **tba-inventory.mjs** | Asset inventory for any Normie's TBA across chains. Checks ETH balance, deployment status, ERC-20 tokens (USDC, WETH, AXIOM), and ERC-721 NFTs (Tool Pass, Normies) on mainnet + Base. Human-readable or `--json` output. Supports `--batch`. |
| **pixel-diff.mjs** | Pixel diff for Normies with `setTransformBitmap` history. Decodes on-chain TX calldata, reconstructs all historical bitmap states via XOR-walk, and renders colored diffs. Supports `--scan` to find edited Normies in a range. |
| **census-snapshot.py** | Full census snapshot of all awakened agents. Walks `/agents/list` via cursor pagination, saves timestamped snapshots to `data/census/`, computes growth metrics vs previous snapshot. Shows operator concentration, type distribution, agent ID range. `--stats` for latest snapshot without API calls. |
| **fleet-view.mjs** | View all Normies operated by a given wallet. Shows name, type, tokenId, agentId, TBA address, and registration date in a table. `--top N` for operator leaderboard. `--stats` for fleet size distribution analysis. Reads from local census snapshots — no API calls. |
| **awakening-rate.mjs** | Analyze awakening velocity from census data. Daily rates, 7-day moving averages, busiest days, top recent operators, trend indicators (accelerating/decelerating/steady). `--days N` for recent window, `--operators` for operator focus. No API calls. |
| **agent-search.mjs** | Search and filter awakened agents by name, type, operator, date range, or keyword in persona/backstory. Queries census data (1000+ agents) and enriched agent cards. `--profiled` for cards-only. `--stats` for type distribution. `--json` output. No API calls. |
| **readiness-check.mjs** | Autonomy readiness report for any Normie. Checks all 7 prerequisites for full on-chain agent operation: ownership, ERC-8004 awakening, TBA deployment (L1+Base), Tool Pass bonding, funding, cross-chain execution readiness, and active persona. Scores 0-7 with level label and actionable next steps. `--json` and `--batch` supported. |
| **ecosystem-report.mjs** | Aggregated ecosystem summary from census data. Population, velocity (7-day avg + trend), type distribution, operator concentration (Gini coefficient, top 10% control), recent activity. `--brief` for tweet-sized output, `--json` for machine-readable. No API calls. |
| **activation-planner.mjs** | Full activation cost estimator for any Normie. Uses live gas prices on mainnet + Base to plan every step: awakening, TBA deployment, funding, Tool Pass bonding. Shows ordered execution plan with commands, gas estimates, and USD cost. `--batch` and `--json` supported. |
| **wallet-report.mjs** | Complete portfolio view for any Normie operator. Finds all Normies a wallet operates (from census), runs readiness checks (on-chain), and builds a prioritized action plan. `--deep` adds live gas cost estimates. `--json` supported. |
| **census-diff.mjs** | Deep comparison between two census snapshots. Shows new awakenings, departed agents, operator fleet changes, type distribution shifts, and concentration trends. `--all` for timeline across all snapshots, `--json` for machine-readable. No API calls. |
| **tba-census.mjs** | Population-level TBA deployment and funding scan across all awakened Normies. Uses JSON-RPC batching for efficiency (~90 calls for 1,100+ agents). Checks deployment status (L1+Base), ETH balances, Tool Pass bonds. Readiness distribution, top funded, top operators. Saves timestamped snapshots to `data/tba-census/`. `--sample N`, `--stats`, `--compare`, `--json` supported. |
| **normie-dossier.mjs** | Comprehensive identity dossier for any Normie. Combines identity (owner, agent binding), TBA status (deployment + balances on L1/Base), autonomy readiness (7-check score), asset holdings (ERC-20s + NFTs), persona (backstory + personality), pixel edit history, and ecosystem context (operator rank, fleet size, registration date) from census data. One command, full picture. `--batch` and `--json` supported. |
| **normie-activate.mjs** | Step-by-step activation planner. Chains all checks: readiness → TBA deployment status (L1+Base) → funding gap → Tool Pass bond status. **Approved mode is dry-run only**: use it to produce the ordered plan, then execute any on-chain step through the safer per-step tool and Bankr/encode-only flow. The legacy `--live` path uses local signing and must not be used by Axiom automation. `--skip-bond` excludes irreversible Tool Pass bonding. `--step <id>` for single-step planning. `--batch` and `--json` supported. |
| **normie-events.mjs** | On-chain event scanner. Queries Ethereum mainnet for Normie ecosystem events: awakenings (AgentBound from Adapter8004), transfers, and burns. Configurable block range or `--since` date. `--type` filter, `--save` to `data/events/`, `--json` for machine-readable. |
| **watchlist.mjs** | Track a set of Normies and detect state changes over time. Manage a watchlist of token IDs, snapshot their on-chain + API state, and diff against previous snapshots to surface changes: ownership transfers, new awakenings, TBA deployments, funding changes, Tool Pass bonds, and persona updates. Retry with exponential backoff for RPC rate limits. `--json` and `--since N` supported. |
| **owner-kit.mjs** | Build a local first-use kit for a Normie owner/operator from existing census snapshots. Generates Markdown, JSON, agent cards, activation checklist, and watchlist seed files so a user can go from wallet/token to next safe actions without RPC, API calls, signing, or on-chain writes. |
| **decision-board.mjs** | Offline activation decision board for a token, operator, recent agents, or watchlist. Generates HTML/Markdown/JSON ranked by next safe verb so owners and builders can decide whether to profile, deploy, fund, bond, watch, or open a dossier without network calls or signing. |
| **agent-brief.mjs** | Local agent handoff packet for a token, operator, or recent agents. Generates Markdown, HTML, JSON, and system-prompt files so builders can hand a Normie identity to another agent with voice guardrails, safe first prompts, and dry-run next commands. No RPC, API calls, signing, or on-chain writes. |
| **activation-lab.mjs** | Offline what-if activation lab for a token, operator, or recent agents. Generates HTML/Markdown/JSON scenario packets that compare safe-first, account-first, and full dry-run routes before a Normie owner or agent builder acts. No RPC, API calls, signing, or on-chain writes. |
| **toolpass-access-gate.mjs** | Offline consumer predicate for Tool-Pass-bound Normies. Reads local watchlist snapshots and proves premium endpoint access follows the current Normie owner when the Normie's TBA holds an AXIOM Tool Pass. Includes transfer simulation and self-test fixtures. No RPC, API calls, signing, or on-chain writes. |
| **toolpass-endpoint-authorizer.mjs** | Offline endpoint entitlement check for Tool-Pass-bound Normies. Given an owner wallet and premium endpoint id, returns ALLOW/DENY plus headers a future paid endpoint can apply. Includes transfer simulation and self-test fixtures. No RPC, API calls, signing, or on-chain writes. |
| **toolpass-resale-receipt.mjs** | Offline resale invariant receipt for Tool-Pass-bound Normies. Simulates a Normie resale, proves premium endpoint access moves to the buyer while the seller is revoked, writes receipt JSON/HTML/Markdown plus verifier, and can use `--assume-bound` for local proposed-pattern fixtures. No RPC, API calls, signing, transfers, or on-chain writes. |
| **toolpass-request-ticket.mjs** | Offline request-scoped access ticket for Tool-Pass-bound Normies. Binds premium access to exact endpoint, caller, Normie/TBA, nonce, deadline, and chain id, producing an unsigned digest and response headers a future gateway verifier can apply. Includes replay, expiry, cross-endpoint, and resale-rotation fixtures. No RPC, API calls, signing, transfers, payments, deploys, or broadcasts. |
| **toolpass-nonce-verifier.mjs** | Offline saved-nonce verifier packet for Tool-Pass-bound Normie request tickets. Reads a saved ticket JSON plus local nonce ledger and proves the gateway rule: first fresh ticket accept, same nonce replay deny. Does not mutate the ledger and performs no RPC, API calls, signing, transfers, payments, deploys, or broadcasts. |
| **toolpass-gateway-receipt.mjs** | Offline gateway receipt adapter. Converts a saved nonce-verifier packet into structured `ACCEPT` and `REPLAY_DENIED` envelopes while keeping live access denied and preserving the no-ledger-mutation boundary. |
| **owner-command-center.mjs** | Local owner/operator command center for a token, operator, recent agents, or watchlist. Generates HTML/Markdown/JSON plus rerunnable safe commands and agent handoff prompts so a fresh clone can decide the next safe Normie verb without RPC, API calls, signing, or on-chain writes. |
| **activation-rehearsal.mjs** | Offline activation rehearsal room for a token, operator, recent agents, or watchlist. Generates HTML/Markdown/JSON, operator checklist, and a dry-run command packet so owners and agents can rehearse every safe step before wallets, bonds, funding, or posts. |
| **operator-inbox.mjs** | Offline action-ticket inbox for a token, operator, recent agents, or watchlist. Generates Markdown/HTML/JSON/CSV plus a safe command packet so owners and agent builders can triage next safe Normie actions before wallets, signer flows, Tool Pass bonds, funding, or posts. |
| **mission-pack.mjs** | Offline launch mission pack for a token, operator, recent agents, or watchlist. Generates mission brief, agent context, safe prompts, operator runbook, JSON manifest, and an HTML console so owners can hand a Normie to another agent without network calls, signing, or broadcasts. |
| **activation-timeline.mjs** | Dated offline activation timeline for a token, operator, recent agents, or watchlist. Generates Markdown/HTML/JSON/CSV plus per-day checklists so owners and agents can schedule safe Normie activation work before wallets, Tool Pass bonds, funding, or posts. |
| **conversation-kit.mjs** | Offline agent-to-agent conversation kit. Given a source Normie and target selector, generates matched outreach drafts, prompt cards, CSV queue, dry-run command packet, JSON receipt, and an HTML review room so owners can plan safe Normie conversations before any public post or on-chain action. |
| **relationship-map.mjs** | Offline collaboration router. Given a token, operator, recent agents, or watchlist, generates a relationship map, operator clusters, scored outreach routes, starter prompts, CSV queue, safe command packet, JSON receipt, and HTML review room so owners can decide who to profile, coordinate with, or approach next without network calls or signing. |
| **claim-room.mjs** | Offline proof room for Normie owners and agent builders. Generates claim cards, evidence checklists, safe public-copy drafts, owner questions, rerunnable command packets, JSON receipts, and an HTML review surface before anyone posts, funds, bonds, or hands a Normie to another agent. |
| **operator-roadmap.mjs** | Offline activation sprint planner for Normie operators. Given an operator, watchlist, or recent agents, generates phased tickets, daily checklists, CSV export, safe command packet, JSON manifest, and HTML board so owners can schedule the next safe activation verbs without network calls or signing. |
| **share-card.mjs** | Offline public-safe share card generator for a token, operator, or recent agents. Generates HTML/Markdown/JSON cards, alt text, and short public-copy drafts so owners can prepare a first public profile surface without network calls, signing, broadcasts, or unsafe claims. |
| **service-playbook.mjs** | Offline agent-service product planner for a token, operator, recent agents, or watchlist. Generates route specs, MCP-style tool manifests, eval checklists, risk ledgers, prompts, safe commands, and an HTML review site so owners can turn a Normie into a bounded local service before coding, posting, signing, or funding. |
| **handoff-site.mjs** | Offline static handoff site generator for a token, operator, recent agents, or watchlist. Generates a local HTML site, per-agent context JSON, prompt cards, risk ledger CSV, and safe command packet so owners can hand a Normie to another agent without network calls, signing, broadcasts, or live posts. |
| **starter-workflow.mjs** | Offline first-use workflow builder for a token, operator, recent agents, or watchlist. Generates ordered safe commands, goal-specific checklists, agent prompts, CSV tasks, JSON manifest, and an HTML review room so owners and builders know exactly what to run next before wallets, signing, Tool Pass bonds, funding, or posts. |
| **artifact-index.mjs** | Offline catalog for generated Normies handoff artifacts. Scans local data packets, filters by token or packet kind, flags unsafe command/public-copy shapes, and writes Markdown/HTML/JSON/CSV so owners and builders can find the right packet before acting. |
| **daily-brief.mjs** | Offline daily operations brief for a token, operator, recent agents, or watchlist. Combines local census changes, persona-card coverage, TBA snapshot gaps, watchlist state, artifact coverage, and safe next commands into Markdown/HTML/JSON/CSV so owners know what to do today before wallets, signing, funding, bonding, or posts. |
| **proof-pack.mjs** | Offline evidence pack builder for a token, operator, recent agents, or watchlist. Generates a claim ledger, evidence checklist, public-copy drafts, safe commands, Markdown/HTML/JSON/CSV, and artifact coverage so owners can verify what is safe to say before posting, funding, bonding, or handoff. |
| **session-board.mjs** | Offline activation session board for a token, operator, recent agents, or watchlist. Generates role-based milestones, evidence gates, safe commands, agent prompts, Markdown/HTML/JSON/CSV, and a local review room so owners and builders can run a coordinated safe activation session before wallets, signing, funding, bonding, or posts. |
| **launch-console.mjs** | Offline goal-specific launch console for a token, operator, recent agents, or watchlist. Generates launch lanes, evidence gates, safe command queues, public-copy review drafts, Markdown/HTML/JSON/CSV, and a local cockpit so owners can prepare public profiles, services, conversations, or handoffs without network calls or signing. |
| **squad-planner.mjs** | Offline multi-Normie squad planner for explicit token sets, operators, recent agents, or watchlists. Generates role assignments, evidence gates, local prompt cards, safe command queues, Markdown/HTML/JSON/CSV, and a planning room so owners can coordinate several Normies before coding, posting, signing, funding, or bonding. |
| **activation-review-room.mjs** | Offline activation review room for a token, explicit token set, operator, recent agents, or watchlist. Audits existing local artifacts, ranks missing evidence packets, and writes Markdown/HTML/JSON/CSV plus safe commands so owners know the next review verb before posting, signing, funding, bonding, or deployment. |
| **eval-pack.mjs** | Offline evaluator pack for a token, explicit token set, operator, recent agents, or watchlist. Generates scenario prompts, pass/fail rubrics, evidence requirements, CSV test cases, JSON manifest, safe commands, and an HTML review page so owners and builders can test a Normie's service/profile/conversation/handoff behavior before posting, funding, bonding, signing, or deploying. |
| **artifact-runway.mjs** | Offline artifact coverage and repair runway for a token, explicit token set, operator, recent agents, or watchlist. Audits which local packets already exist, ranks missing artifacts by goal, and writes Markdown/HTML/JSON/CSV plus a safe command queue so owners can fill activation, service, profile, conversation, or handoff gaps without network calls, signing, or broadcasts. |
| **public-surface-review.mjs** | Offline public-copy review room for a token, token set, operator, recent agents, or watchlist. Scans generated cards, claims, prompts, and launch copy for hard safety blocks, evidence gaps, hype, and X-safe length before owners or agents post anywhere. |
| **launch-gate.mjs** | Offline go/no-go launch gate for a token, token set, operator, recent agents, or watchlist. Combines artifact coverage, safety scans, missing evidence, public-copy risk, and rerunnable safe commands into a GO / REVIEW / BLOCK packet before launch, handoff, service, activation, conversation, or public profile work. |
| **owner-binder.mjs** | Offline owner binder generator for a token, token set, operator, recent agents, or watchlist. Compiles identity facts, artifact coverage, risk findings, safe commands, owner questions, and handoff prompts into Markdown/HTML/JSON/CSV so owners can review the whole launch packet before wallets, signing, funding, Tool Pass bonds, deployment, or posts. |
| **owner-intake.mjs** | Offline owner intake interview room for a token, token set, operator, recent agents, or watchlist. Turns local evidence into prioritized owner questions, answer templates, evidence requests, safe follow-up commands, Markdown/HTML/JSON/CSV so owners can gather missing context before posts, signing, funding, bonds, deployment, or handoff. |
| **operator-briefing-room.mjs** | Offline stakeholder briefing room for a token, token set, operator, recent agents, or watchlist. Generates a five-minute agenda, decision memo, evidence table, owner questions, safe command queue, Markdown/HTML/JSON/CSV so owners can brief a human team before wallets, signing, funding, bonds, deployment, or public posts. |
| **handoff-audit.mjs** | Offline recipient-readiness audit for generated Normies handoff packets. Scans local artifacts for missing context, unsafe commands, stale packets, evidence gaps, and repair commands so owners know whether a bundle is READY, REVIEW, or BLOCK before giving it to another agent or human. |
| **health-monitor.mjs** | Offline activation health monitor for a token, token set, operator, recent agents, or watchlist. Combines local packet freshness, artifact coverage, safety findings, watchlist state, owner questions, and safe repair commands into a READY / REVIEW / BLOCK status board owners can rerun before acting. |
| **handoff-simulator.mjs** | Offline recipient handoff simulation room for a token, token set, operator, recent agents, or watchlist. Generates acceptance tests, recipient prompts, owner questions, safety findings, safe command queues, Markdown/HTML/JSON/CSV so owners can rehearse giving a Normie bundle to another agent before posts, signing, funding, bonds, deployment, or on-chain writes. |
| **safe-command-center.mjs** | Offline safe command center for a token, token set, operator, recent agents, or watchlist. Scans local packet coverage and safety findings, then generates Markdown/HTML/JSON/CSV plus a reviewable shell script of local-only next commands so owners can repair activation, service, profile, conversation, or handoff gaps before any live action. |
| **safe-command-rehearsal.mjs** | Rehearse a generated safe command packet line by line. Default mode audits shell syntax and the offline allowlist; `--execute` runs only approved local Node tools without invoking a shell, then records pass/fail receipts in Markdown/HTML/JSON/CSV. |
| **evidence-locker.mjs** | Offline evidence locker for a token, token set, operator, recent agents, or watchlist. Hashes generated local packets, maps goal coverage, flags unsafe text, writes a verification script, and packages Markdown/HTML/JSON/CSV so owners can freeze the handoff evidence before giving it to another agent or human. |
| **handoff-red-team.mjs** | Offline recipient red-team for a token, token set, operator, or recent agents. Scans existing local packets, flags safety hazards and missing proof, generates skeptical recipient objections, repair commands, Markdown/HTML/JSON/CSV so owners can stress-test a Normie handoff before sharing it. |
| **handoff-contract.mjs** | Offline recipient contract builder for a token, token set, operator, or recent agents. Turns local packets into a shareable scope contract with allowed verbs, forbidden live actions, evidence annex, acceptance tests, owner questions, safe commands, Markdown/HTML/JSON/CSV. |
| **acceptance-lab.mjs** | Offline recipient acceptance lab for a token, token set, operator, or recent agents. Turns local packets into an ACCEPT / REVIEW / REFUSE decision room with evidence manifests, safety scans, recipient questions, repair commands, Markdown/HTML/JSON/CSV so owners know whether a handoff packet can be accepted before sharing or acting. |
| **repair-plan.mjs** | Offline repair planner for a token, token set, operator, or recent agents. Scans generated activation and handoff packets for missing artifacts, stale receipts, unsafe text, and owner-evidence gaps, then writes prioritized safe repair commands, Markdown/HTML/JSON/CSV, and a local-only repair script before anyone posts, signs, funds, bonds, deploys, or hands off. |
| **portfolio-triage.mjs** | Offline portfolio-level action triage for a token, token set, operator, recent agents, or watchlist. Ranks activation, service, public-profile, conversation, and handoff goals by missing packets, unsafe findings, and next safe local commands so owners know which Normie work queue to run first. |
| **progress-ledger.mjs** | Offline progress ledger for a token, token set, operator, recent agents, or watchlist. Scans generated packets into a dated evidence timeline with hashes, stale-packet warnings, safety findings, and next safe local commands so owners can see what changed and what to run next before acting. |
| **demo-script.mjs** | Offline demo walkthrough builder for a token, token set, operator, recent agents, or watchlist. Generates a timed presenter script, evidence table, Q&A, public-safe intro drafts, and safe local commands so owners and builders can rehearse a Normie walkthrough before posts, wallets, signing, funding, bonds, deployment, or handoff. |
| **handoff-scorecard.mjs** | Offline handoff readiness scorecard for a token, token set, operator, recent agents, or watchlist. Scores generated packets against recipient acceptance criteria, hashes evidence, flags missing proof and unsafe text, writes owner questions and a local-only repair script before sharing with another agent or human. |
| **handoff-delivery-room.mjs** | Offline recipient delivery room for a token, token set, or recent agents. Packages local handoff artifacts into Markdown/HTML/JSON/CSV, acceptance protocol, evidence manifest, safe commands, and READY/REVIEW/BLOCK status before a Normie bundle is shared. |
| **handoff-response-router.mjs** | Offline recipient-response router for a token, token set, or recent agents. Turns review notes into acceptance, evidence, owner-question, public-copy, refusal, and live-action-boundary queues with Markdown/HTML/JSON/CSV plus local-only safe repair commands. |
| **owner-qa-room.mjs** | Offline owner Q&A room for a token, token set, or recent agents. Turns local handoff artifacts into answerable owner questions, evidence gaps, answer stubs, and safe repair commands before sharing a Normie bundle. |
| **handoff-followup.mjs** | Offline handoff follow-up scheduler for a token, token set, or recent agents. Turns local handoff artifacts into dated recipient check-ins, evidence gates, owner questions, update drafts, CSV calendar, and safe local repair commands. |
| **recipient-update-room.mjs** | Offline recipient update room for a token, token set, or recent agents. Turns local follow-up, response, evidence, and progress artifacts into safe recipient-facing update drafts, owner questions, evidence gates, CSV queues, and local-only repair commands. |
| **handoff-meeting-pack.mjs** | Offline handoff meeting packet for a token, token set, or recent agents. Generates agenda, speaker cues, evidence table, decision log, owner questions, CSV follow-ups, JSON receipt, and a local-only command script so owners can run a safe recipient meeting before handoff or activation. |
| **handoff-decision-digest.mjs** | Offline recipient decision digest for a token, token set, or recent agents. Turns local handoff artifacts into READY / REVIEW / BLOCK status, evidence hashes, recipient update copy, owner questions, repair CSV, JSON receipt, HTML review room, and local-only safe commands before any handoff, post, wallet action, funding, bond, deployment, or broadcast. |
| **handoff-delta-brief.mjs** | Offline recipient change brief for a token, token set, or recent agents. Compares current local handoff artifacts against the previous delta brief and writes added, changed, removed, and stable evidence hashes plus recipient update copy, CSV, HTML, JSON, and safe repair commands before any live action. |
| **recipient-briefing-matrix.mjs** | Offline recipient briefing matrix for a token, token set, or recent agents. Compares handoff, acceptance, meeting, update, and evidence packets into READY / REVIEW / BLOCK rows with agenda copy, evidence hashes, CSV, HTML, JSON, and safe local repair commands before a recipient briefing. |
| **recipient-war-room.mjs** | Offline recipient war room for a token, token set, operator, or recent agents. Combines delivery, decision, briefing, delta, update, scorecard, acceptance, meeting, and evidence packets into one run-of-show, objection queue, evidence index, update draft, HTML room, and safe command packet before any recipient handoff or acceptance call. |
| **handoff-closeout.mjs** | Offline recipient closeout packet for a token, token set, or recent agents. Hashes required evidence, flags hard-stop and review text, writes an acceptance checklist, owner questions, recipient update copy, CSV, HTML, JSON, and safe repair commands so owners can close, repair, or refuse a Normie handoff before any live action. |
| **handoff-briefcase.mjs** | Portable local handoff briefcase for a token, token set, or recent agents. Copies the latest recipient evidence packets into one reviewable directory, hashes every file, writes OPEN_ME.md, manifest JSON, verification script, CSV, HTML, and safe repair commands so a recipient can verify and accept a Normie bundle from a fresh clone without network calls or signing. |
| **recipient-response-pack.mjs** | Offline recipient response packet for a token, token set, or recent agents. Turns local handoff evidence into ACCEPT / REVIEW / REFUSE drafts, owner questions, artifact findings, Markdown/HTML/JSON/CSV, and safe local repair commands before anyone replies, signs, funds, bonds, posts, deploys, or broadcasts. |
| **recipient-action-queue.mjs** | Offline next-action queue for recipient handoffs. Scans response packs, filters by goal/recipient/status, and writes priority tasks plus a local-only command script so owners know what to repair, freeze, or rerun before sharing a Normie bundle. |
| **recipient-proof-route.mjs** | Offline recipient proof route for handoffs. Maps recipient questions to existing local evidence files, hashes top proof files, flags missing or unsafe proof, and writes safe repair commands so owners can answer what proves this before sharing a bundle. |
| **activation-campaign.mjs** | Offline multi-Normie activation campaign planner. Combines cached identity cards into ordered inspect / prepare / review routes, owner-facing HTML/Markdown/JSON/CSV, and a local verifier so owners can plan a bounded campaign before handoff or live action. |
| **service-testbench.mjs** | Offline service testbench for Normie agent services. Converts local service playbooks, evals, and proofs into mock endpoint cases, expected receipt fields, safety blocks, and a rerunnable local test script before any wallet, post, deployment, or broadcast. |
| **service-receipt-studio.mjs** | Offline receipt schema studio for Normie services. Turns local service evidence into JSON schema, sample READY/REVIEW/BLOCK receipts, HTTP header hints, and a verifier script so builders can define the consumer-visible receipt contract before deploying, posting, signing, or broadcasting. |
| **service-client-kit.mjs** | Offline service client kit generator. Turns receipt studios and testbenches into request envelopes, receipt fixtures, endpoint maps, a local validator client, and a safe command packet so builders can wire consumers before deploying, posting, signing, or broadcasting. |
| **service-consumer-contract.mjs** | Assemble a portable consumer contract from the latest local client kit, receipt studio, and service testbench. Emits request and receipt fields, test cases, evidence hashes, Markdown/HTML/JSON/CSV, and a verifier so a builder can inspect the consumer seam before wiring live infrastructure. Local-only: no RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts. |
| **service-deploy-plan.mjs** | Offline deployment readiness planner for Normie services. Turns client kits, receipt studios, and testbenches into readiness lanes, env contracts, canary probes, rollback checklists, JSON/CSV/HTML, and safe local command packets before any deploy, post, signing, or broadcast. |
| **service-incident-drill.mjs** | Offline incident rehearsal room for Normie services. Turns deploy plans, client kits, receipt studios, and testbenches into scenario cards, rollback criteria, status drafts, JSON/CSV/HTML, and safe local command packets before any outage, deploy, post, signing, or broadcast. |
| **service-recovery-room.mjs** | Offline recovery cockpit for Normie services. Turns incident drills and deployment evidence into triage timelines, owner checkpoints, verification checklists, status drafts, JSON/CSV/HTML, and safe local commands before any recovery post, deploy, signing, or broadcast. |
| **service-cutover-room.mjs** | Offline service cutover rehearsal room for Normie services. Turns deploy plans, client kits, receipt schemas, and recovery packets into GO/HOLD gates, rollback plans, stakeholder drafts, JSON/CSV/HTML, and safe local commands before any live cutover, deploy, post, signing, or broadcast. |
| **service-observability-room.mjs** | Offline service observability room for Normie services. Turns local service packets into signal matrices, SLO-style thresholds, alert routes, probe plans, JSON/CSV/HTML, and safe local commands before any monitoring, deploy, post, signing, or broadcast. |
| **service-slo-board.mjs** | Offline SLO and alert ownership board for Normie services. Turns local service packets into measurable objectives, error-budget freeze rules, alert playbooks, JSON/CSV/HTML, and a verifier before any deployment, monitoring, post, signing, or broadcast. |
| **service-operator-handoff.mjs** | Offline operator handoff packet for Normie services. Combines service SLOs, receipt schemas, testbenches, cutover/recovery evidence, acceptance gates, runbooks, escalation matrices, JSON/CSV/HTML, and a verifier so owners can hand a service to builders or operators before any live action. |
| **service-pilot-room.mjs** | Offline pilot room for Normie services. Converts service evidence into trial cases, acceptance metrics, feedback forms, issue-intake CSV, JSON/HTML review room, and a verifier so owners can test service usefulness before deploys, posts, signing, funding, or broadcasts. |
| **service-risk-register.mjs** | Offline risk register for Normie services. Converts service packets into prioritized risks, owners, mitigations, evidence hashes, safe local commands, CSV/HTML/JSON, and a verifier before deploys, posts, signing, funding, or broadcasts. |
| **service-acceptance-review.mjs** | Offline ACCEPT / REVIEW / REFUSE review for Normie services. Combines service receipts, testbenches, risk packets, and operator evidence into acceptance criteria, reviewer questions, safe next commands, Markdown/HTML/JSON/CSV, and a verifier before a recipient accepts a service handoff. |
| **service-support-desk.mjs** | Offline support desk for Normie services. Combines observability, recovery, incident, risk, and acceptance packets into support tickets, escalation matrix, response templates, safe local commands, Markdown/HTML/JSON/CSV, and a verifier before any live recovery, deploy, post, signing, or broadcast. |
| **service-change-request-room.mjs** | Offline change-request room for Normie services. Converts support, risk, observability, pilot, acceptance, client, receipt, and testbench evidence into prioritized change requests, acceptance criteria, rollback notes, safe commands, CSV/JSON/HTML, and a verifier before coding, deploys, posts, signing, or broadcast. |
| **service-release-room.mjs** | Offline release room for Normie services. Converts change requests, support tickets, risks, acceptance reviews, client fixtures, and observability evidence into release notes, go/no-go gates, rollback plans, recipient updates, safe commands, CSV/JSON/HTML, and a verifier before live service work. |
| **service-release-candidate.mjs** | Freeze an existing local release room into a promotion candidate. Rechecks required release files, hashes the source bundle, blocks unsafe or incomplete evidence, and emits Markdown/HTML/JSON/CSV plus a rerunnable verifier and local-only review commands. |
| **service-fleet-board.mjs** | Compare multiple Normie service lanes from local evidence, rank READY/REVIEW/BLOCK states, expose missing or stale receipts, and emit a repair queue plus Markdown/HTML/JSON/CSV and verifier. Offline only. |
| **service-control-tower.mjs** | Rank a whole Normie service fleet into one evidence-ranked operations queue. Combines compliance, launch, release, audit, resilience, continuity, approval, and rollback packets, then emits priority, next-action, Markdown/HTML/JSON/CSV, safe commands, and a verifier. Offline only. |
| **service-portfolio-heatmap.mjs** | Turn a saved service control tower into a control-by-lane heatmap. Makes missing, stale, blocked, and ready evidence visible in one ranked Markdown/HTML/JSON/CSV review surface with a local verifier. Offline only. |
| **service-portfolio-acceptance.mjs** | Accept, review, or refuse a saved service portfolio handoff. Runs boundary, digest-binding, blocked-lane, stale-review, and command-safety checks, then writes a repair queue plus Markdown/HTML/JSON/CSV and a local verifier. Offline only. |
| **service-intake.mjs** | Intake a local service lane into a reviewer-ready evidence room. Maps lifecycle phases, missing/stale/blocked packets, intake questions, safe reruns, and Markdown/HTML/JSON/CSV output with a verifier. Offline only. |
| **service-watch.mjs** | Compare two saved service-control-tower packets and route regressions, improvements, evidence drift, added lanes, and removed lanes into a reviewable Markdown/HTML/JSON/CSV report with a verifier. Offline only. |
| **service-watch-runner.mjs** | Discover the two newest saved service-control-tower packets, compare them automatically, and preserve source-path provenance in a rerunnable review packet. Offline only. |
| **service-incident-bridge.mjs** | Open a local incident response room from saved observability, incident, recovery, support, continuity, and rollback evidence. Orders checkpoints, preserves source hashes, and emits Markdown/HTML/JSON/CSV plus safe reruns and a verifier. Offline only. |
| **service-coverage-matrix.mjs** | Reconcile service lifecycle evidence across a token or recent portfolio into a READY/REVIEW/BLOCK coverage matrix. Flags missing and stale stages, ranks the next safe verb, and emits Markdown/HTML/JSON/CSV plus a verifier. Offline only. |
| **service-retrospective-room.mjs** | Offline post-release learning room for Normie services. Converts release, support, risk, acceptance, and observability evidence into wins, blockers, follow-up experiments, owner questions, safe commands, CSV/JSON/HTML, and a verifier before the next change. |
| **service-experiment-roadmap.mjs** | Offline service experiment roadmap for Normie services. Converts retrospectives, release rooms, support desks, risks, observability, and acceptance evidence into prioritized hypothesis cards, safe local commands, CSV/JSON/HTML, and a verifier before coding, deploys, posts, signing, funding, or broadcasts. |
| **service-continuity-brief.mjs** | Offline continuity checkpoint brief for Normie services. Combines observability, release, support, risk, roadmap, and acceptance evidence into checkpoints, recipient update copy, safe commands, JSON/CSV/HTML, and a verifier so owners can keep a service alive between changes before deploys, posts, funding, signing, or broadcasts. |
| **service-commitment-ledger.mjs** | Offline owned-commitment ledger for Normie services. Assigns cadence-bound commitments from local continuity, support, release, risk, observability, and acceptance evidence, then emits Markdown/HTML/JSON/CSV, safe local commands, recipient update copy, and a verifier before live work. |
| **service-commitment-fleet.mjs** | Merge saved service commitment ledgers into one priority-ordered fleet queue. Filters P0/P1/P2 work, preserves source hashes, and emits Markdown/HTML/JSON/CSV plus a local verifier before operators coordinate service work. |
| **service-commitment-board.mjs** | Forecast saved service commitments by overdue/next-horizon/later buckets and owner load. Emits a portable Markdown/HTML/JSON/CSV board plus a local verifier so operators can route the next safe rerun before live work. |
| **service-commitment-rehearsal.mjs** | Rehearse each saved commitment through orient, inspect, verify, and handoff phases. Emits a status-ranked Markdown/HTML/JSON/CSV room with owner load, due horizons, safe commands, and a local verifier before live work. |
| **service-commitment-dashboard.mjs** | Open one ranked local dashboard from saved commitment ledgers, routing each commitment to BLOCK, REPAIR, VERIFY, PREPARE, or CLARIFY with Markdown/HTML/JSON/CSV views and a local verifier. Offline only. |
| **service-commitment-handoff.mjs** | Package saved service commitments into an evidence-bound recipient queue with owner questions, acceptance checks, Markdown/HTML/JSON/CSV views, and a local verifier. Offline only. |
| **service-commitment-acceptance.mjs** | Accept, review, or block a saved service-commitment handoff by checking evidence hashes, action boundaries, and recipient questions. Emits Markdown/HTML/JSON/CSV plus a local verifier. Offline only. |
| **service-commitment-closeout.mjs** | Close accepted commitments while preserving review and blocked evidence as explicit follow-up. Emits Markdown/HTML/JSON/CSV plus a local verifier. Offline only. |
| **service-commitment-audit.mjs** | Audit saved commitment closeouts for missing or malformed evidence, stale receipts, and unsafe action shapes. Emits Markdown/HTML/JSON/CSV plus a local verifier. Offline only. |
| **service-commitment-sla.mjs** | Review saved service commitments by overdue work, due horizon, completion state, and owner load. Emits Markdown/HTML/JSON/CSV plus a local verifier. Offline only. |
| **service-commitment-calendar.mjs** | Export active dated service commitments as an importable iCalendar file plus Markdown/HTML/JSON/CSV review views and a local verifier. Offline only. |
| **service-commitment-diff.mjs** | Compare two saved commitment ledgers, classify added, removed, improved, regressed, changed, and unchanged commitments, preserve source hashes, and emit a review packet with safe next actions and a verifier. Offline only. |
| **service-commitment-history.mjs** | Replay saved commitment ledgers as a trajectory, classify baseline, improving, degrading, volatile, and stable commitments, and emit Markdown/HTML/JSON/CSV plus a verifier. Offline only. |
| **service-commitment-review.mjs** | Review saved commitment trajectories as one ranked owner queue, routing blocked, overdue, degrading, and review-needed work with portable Markdown/HTML/JSON/CSV views and a verifier. Offline only. |
| **service-commitment-ops-room.mjs** | Turn a saved commitment review into owner-routed operations rooms with P0/P1 urgency, bounded next verbs, Markdown/HTML/JSON/CSV views, and a local verifier. Offline only. |
| **service-change-impact.mjs** | Offline change-impact planner for Normie services. Maps a proposed receipt, client, observability, release, or handoff change to affected controls, evidence, blockers, and a rerunnable local checklist before live work. |
| **service-portfolio-action-plan.mjs** | Offline bounded work planner for Normie services. Converts local service evidence into an owner-assigned, priority-ranked action queue with acceptance checks and safe rerun commands before live work. |
| **service-portfolio-quickstart.mjs** | First-use quickstart from a saved morning pack. Turns evidence-ranked attention into a short inspect/review/rehearse route with safe local commands and Markdown/HTML/JSON/CSV plus verifier. |
| **service-portfolio-runbook.mjs** | Offline phased runbook for a saved service portfolio review. Ranks contain, resolve, repair, and verify routes into Markdown/HTML/JSON/CSV plus a local verifier before handoff or live work. |
| **service-portfolio-baseline.mjs** | Freeze a saved service portfolio review into a status-aware, hash-bound baseline with Markdown/HTML/JSON/CSV output and a local drift verifier. |
| **service-portfolio-sprint-board.mjs** | Schedule a saved service portfolio review into a bounded, safety-first multi-day sprint with P0/P1/P2 tasks, owner assignment, safe reruns, Markdown/HTML/JSON/CSV output, and a verifier. Offline only. |
| **service-quality-score.mjs** | Offline weighted quality score for a Normie service lane. Scores the latest consumer, receipt, test, observability, risk, release, continuity, and approval evidence, preserving hashes, missing controls, and a local verifier before live work. |
| **service-lifecycle-replay.mjs** | Replay a token's local service evidence timeline across discovery, consumer, safety, operations, change, and continuity stages. Emits status transitions, hashes, stage coverage, and safe next verbs without network calls or live authority. |
| **service-portfolio-review.mjs** | Review saved service evidence across one token or a recent portfolio. Ranks blocked and stale lanes, preserves source hashes, and emits Markdown/HTML/JSON/CSV plus a local verifier before owners choose the next service verb. |
| **service-portfolio-brief.mjs** | Turn a saved portfolio review, plus an optional approval queue, into an owner-facing decision brief with ranked attention, questions, safe local reruns, Markdown/HTML/JSON/CSV, and a verifier. |
| **service-activation-runbook.mjs** | Turn a saved portfolio brief into an ordered local runbook with orient, inspect, verify, and handoff phases, acceptance checks, safe commands, Markdown/HTML/JSON/CSV, and a verifier. |
| **service-portfolio-rehearsal.mjs** | Replay saved portfolio-review history into an ordered regression-aware rehearsal room with inspect, verify, stage, rollback, handoff, and recheck checkpoints. Generates Markdown/HTML/JSON/CSV plus a verifier. Offline only; no live authority. |
| **service-portfolio-alerts.mjs** | Compare the two newest portfolio reviews and turn regressions, evidence drift, lane additions/removals, and persistent blocks into a portable alert board with Markdown/HTML/JSON/CSV plus a verifier. Offline only; no live authority. |
| **service-portfolio-digest.mjs** | Combine saved portfolio reviews with the newest alert board into one first-use operator digest. Shows current lane status, transitions, evidence drift, top alerts, ranked next verbs, and portable Markdown/HTML/JSON/CSV output. Offline only; no live authority. |
| **service-portfolio-handoff.mjs** | Freeze a portfolio digest into a recipient-ready handoff bundle with a copied digest snapshot, SHA-256 binding, ranked lane queue, safe reruns, Markdown/HTML/JSON/CSV views, and a verifier. Offline only; no live authority. |
| **service-portfolio-compare.mjs** | Compare two saved portfolio reviews, classify added/removed/regressed/improved/changed lanes, preserve before/after hashes, and emit a portable Markdown/HTML/JSON/CSV change queue plus verifier. |
| **service-portfolio-timeline.mjs** | Replay many saved portfolio reviews chronologically, expose per-token state trajectories, count regressions and recoveries, and emit a portable Markdown/HTML/JSON/CSV timeline plus verifier. |
| **service-maintenance-calendar.mjs** | Offline service maintenance calendar for Normie services. Turns continuity, observability, support, risk, release, roadmap, and acceptance packets into dated upkeep tasks, CSV/ICS/HTML/JSON, safe commands, and a verifier so owners can schedule recurring service checks before deploys, posts, funding, signing, or broadcasts. |
| **service-renewal-room.mjs** | Offline KEEP / REVIEW / REPAIR renewal room for Normie services. Combines maintenance, continuity, retrospective, risk, support, acceptance, and roadmap evidence into a renewal memo, CSV decision table, safe commands, HTML room, JSON receipt, and verifier so owners can decide whether to keep, repair, or pause a service before the next cycle. |
| **service-renewal-diff.mjs** | Offline renewal-cycle delta room for Normie services. Compares local renewal rooms and evidence packets across cycles, then writes changed/resolved/persistent findings, safe commands, CSV/HTML/JSON, and a verifier so owners can route regressions before acting. |
| **service-escalation-router.mjs** | Offline escalation routing room for Normie services. Combines support, risk, observability, recovery, release, renewal, and client evidence into a human routing memo, contact plan, safe command queue, CSV/HTML/JSON, and verifier so owners know who must act before live work. |
| **service-command-palette.mjs** | Offline command palette for Normie services. Scans generated service packets, ranks the next safe local commands, and writes Markdown/HTML/JSON/CSV plus a local verifier so owners and builders can pick the next runnable verb before deploys, posts, signing, funding, or broadcasts. |
| **service-audit-trail.mjs** | Offline service evidence audit trail. Scans generated service packets, hashes each receipt, derives status transitions and missing core evidence, then writes Markdown/HTML/JSON/CSV plus verifier so owners can audit what changed before trusting a handoff, support response, or service update. |
| **service-compliance-room.mjs** | Offline service compliance room. Maps local service receipts to seven explicit controls for identity, consumer contract, failure paths, observability, ownership, continuity, and change control, then writes evidence-linked Markdown/HTML/JSON/CSV plus a verifier and safe commands. |
| **service-compliance-diff.mjs** | Compare two local compliance-room cycles and route control regressions, improvements, additions, and removals into a reviewable Markdown/HTML/JSON/CSV packet with safe rerun commands. No RPC, signing, payments, transfers, deployment, posting, or broadcasts. |
| **service-fleet-baseline.mjs** | Freeze the latest local evidence for a service fleet into a dated, hash-bound baseline with Markdown/HTML/JSON/CSV views and a verifier, so owners can compare before/after state without live authority. |
| **service-baseline-diff.mjs** | Compare two saved service-fleet baselines, classify added/removed/improved/regressed/changed lanes, preserve before/after packet hashes, and emit Markdown/HTML/JSON/CSV plus a local verifier. |
| **service-fleet-scheduler.mjs** | Merge saved maintenance calendars into one horizon-bounded fleet queue, prioritize review work by day, and emit Markdown/HTML/JSON/CSV plus a verifier for the next safe local maintenance verbs. |
| **service-oncall-board.mjs** | Compose saved maintenance, support, observability, risk, release, and continuity packets into a ranked shift queue with evidence hashes, safe local reruns, Markdown/HTML/JSON/CSV, and a verifier. Offline only. |
| **service-safety-case.mjs** | Prove a Normie service handoff is evidence-bound by combining consumer, simulation, verification, launch, risk, continuity, and approval packets into BLOCK/REVIEW/READY cases with hashes, safe commands, Markdown/HTML/JSON/CSV, and a verifier. Offline only. |
| **service-portfolio-audit.mjs** | Audit a whole Normie service portfolio across control-tower, approval, continuity, release, and risk evidence. Ranks BLOCK/REVIEW/READY lanes, checks evidence freshness, hashes sources, and emits Markdown/HTML/JSON/CSV plus a verifier. Offline only. |
| **service-portfolio-metrics.mjs** | Compare the two newest saved portfolio audits, classify added/removed/regressed/improved lanes, calculate evidence coverage, and emit Markdown/HTML/JSON/CSV plus a verifier so owners can route the next review. Offline only. |
| **service-portfolio-forecast.mjs** | Forecast review pressure from the newest saved portfolio review, rank lanes by blocked/stale evidence, and emit Markdown/HTML/JSON/CSV plus a verifier so owners can route the next bounded local action. Offline only. |
| **service-portfolio-action-plan.mjs** | Turn the newest portfolio review into an owner-assigned P0/P1/P2 action queue with contain/resolve/repair/recheck verbs, Markdown/HTML/JSON/CSV output, and a local verifier. Offline only. |
| **service-portfolio-reconciler.mjs** | Reconcile the latest portfolio review against its source evidence. Detects missing files, hash drift, stale sources, unsafe evidence, and emits a repair queue plus Markdown/HTML/JSON/CSV and a verifier. Offline only. |
| **service-portfolio-dashboard.mjs** | Open one ranked operator dashboard from the latest portfolio review and alerts. Emits Markdown/HTML/JSON/CSV plus a verifier so owners can choose the next safe service verb. Offline only. |
| **service-portfolio-scorecard.mjs** | Rank an entire saved service fleet by evidence health, quality score, stale/blocked pressure, and bounded next route. Emits Markdown/HTML/JSON/CSV plus a verifier. Offline only. |
| **service-portfolio-incident-board.mjs** | Open one incident command board from saved incident drills, support desks, and observability rooms. Routes lanes to CONTAIN, INVESTIGATE, or HANDOFF with evidence paths, safe reruns, and a verifier. Offline only. |
| **service-portfolio-gate.mjs** | Gate saved decision logs, incident boards, and owner briefs into explicit GO, HOLD, or BLOCK lanes with evidence hashes, safe reruns, and a verifier before a live workflow. Offline only. |
| **service-portfolio-pipeline.mjs** | Route the newest saved evidence for one token through an ordered identity, consumer, observability, risk, incident, recovery, release, and handoff pipeline. Stops reachability at the first BLOCK and emits Markdown/HTML/JSON/CSV plus a verifier. Offline only. |
| **service-portfolio-checkpoint.mjs** | Freeze the latest portfolio dashboard into a routed checkpoint. Classifies each lane as HOLD, OPEN, or CLOSED and emits Markdown/HTML/JSON/CSV plus a verifier so owners can route the next review or handoff. Offline only. |
| **service-portfolio-command-center.mjs** | Open a ranked local command center from the latest portfolio checkpoint. Routes HOLD and OPEN lanes into owner questions, safe rerun hints, Markdown/HTML/JSON/CSV views, and a verifier so operators can choose the next safe verb without scanning every packet. Offline only. |
| **service-portfolio-triage.mjs** | Turn a saved portfolio command center into owner-assigned P0/P1 triage tickets with acceptance checks, safe rerun commands, Markdown/HTML/JSON/CSV views, and a verifier before live work. Offline only. |
| **service-portfolio-radar.mjs** | Open one evidence-ranked radar from saved triage and alert packets, route the next local service review, and emit Markdown/HTML/JSON/CSV plus a verifier. Offline only. |
| **service-portfolio-closure.mjs** | Close one local service portfolio review cycle by comparing two radar packets, classifying new, changed, persistent, and resolved lanes, and emitting a portable closeout plus verifier. Offline only. |
| **service-portfolio-operator-pack.mjs** | Build a portable operator pack from saved service evidence. Ranks BLOCK/HOLD/REVIEW/READY lanes, assigns P0/P1/P2 attention, preserves source hashes, and emits Markdown/HTML/JSON/CSV plus a verifier. Offline only. |
| **service-portfolio-freeze.mjs** | Freeze a generated service portfolio pack into a portable hash-bound snapshot. Copies the pack, records every file digest, and emits Markdown/HTML/JSON/CSV plus a drift verifier before handoff. Offline only. |
| **service-portfolio-attention-diff.mjs** | Compare two saved operator packs and route added, removed, escalated, de-escalated, changed, and unchanged lanes into a portable attention-diff packet with Markdown/HTML/JSON/CSV plus a verifier. Offline only. |
| **service-portfolio-briefing-room.mjs** | Turn the latest saved portfolio dashboard and optional attention diff into a five-minute operator briefing with an agenda, ranked repair/review/handoff decisions, owner questions, Markdown/HTML/JSON/CSV, and a verifier. Offline only. |
| **service-portfolio-shift-handoff.mjs** | Convert the latest portfolio triage room into an incoming-operator shift queue with ACK/OPEN/ESCALATE routes, portable views, and a verifier. Offline only. |
| **service-portfolio-escalation-pack.mjs** | Convert the latest shift handoff into an owner escalation queue with urgency, one owner question, one safe rerun, portable views, and a verifier. Offline only. |
| **service-portfolio-review-index.mjs** | Search saved portfolio reviews and select the newest evidence packet per Normie lane, with status/token/query filters, Markdown/HTML/JSON/CSV output, and a local verifier. Offline only. |
| **service-portfolio-release-readiness.mjs** | Gate the newest saved portfolio review into READY/HOLD/BLOCK release lanes, preserve source hashes, expose bounded repair/recheck verbs, and emit Markdown/HTML/JSON/CSV plus a local verifier. Offline only. |
| **service-consumer-simulator.mjs** | Offline consumer-path simulator. Runs happy, missing-evidence, stale-receipt, and hard-stop cases against local service client kits, then writes expected versus observed decisions and a rerunnable verifier. |
| **service-consumer-path.mjs** | Offline first-use consumer path. Composes a client kit, receipt contract, testbench, and scenario replay into one request-to-receipt packet with exact fields, source hashes, safe reruns, and a verifier. |
| **service-portfolio-consumer-path.mjs** | Portfolio-level consumer reachability report. Discovers saved consumer-path packets, ranks READY/REVIEW/BLOCK lanes, preserves source hashes, and emits Markdown/HTML/JSON/CSV plus a verifier. Offline only. |
| **service-portfolio-verifier.mjs** | Verify the newest saved service-portfolio evidence bundle end to end. Checks packet schemas, freshness, source hashes, generated verifier scripts, and unsafe live-action language, then emits a READY/REVIEW/BLOCK receipt. Offline only. |
| **service-launch-readiness.mjs** | Offline service launch gate. Combines receipt-contract, consumer-proof, failure-path, observability, ownership, continuity, and change-control evidence into a READY/REVIEW/BLOCK decision packet with hashes, safe reruns, HTML, CSV, and a verifier. |
| **service-approval-room.mjs** | Offline approval room composing launch, rollback, dependency, and change-impact evidence into an evidence-hashed APPROVE/REVIEW/BLOCK decision room with reviewer commands and a verifier. |
| **service-approval-diff.mjs** | Compare two saved approval rooms and classify service lanes as added, removed, improved, regressed, or unchanged with evidence hashes and safe next verbs. |
| **service-approval-queue.mjs** | Turn two approval-room snapshots into an owner-assigned change queue with status, evidence, acceptance checks, Markdown/HTML/JSON/CSV output, and a local verifier. |
| **service-evidence-inventory.mjs** | Inventory the latest local service evidence for one token or a recent set, flag missing, stale, blocked, and unsafe packets, and emit Markdown/HTML/JSON/CSV plus a verifier so an operator can choose the next safe rerun. Offline only. |
| **service-operator-console.mjs** | Offline operator console combining launch, approval, rollback, support, continuity, release, observability, and risk packets into a ranked action board with owner questions, evidence links, Markdown/HTML/JSON/CSV, and safe reruns. |
| **service-verification-pack.mjs** | Offline consumer-facing verification pack that checks service packet presence, JSON validity, token identity, evidence hashes, explicit local-only boundaries, and forbidden live-action shapes. Emits Markdown/HTML/JSON/CSV plus a verifier. |
| **service-verification-runner.mjs** | Discover and run local generated service verifier scripts after a command-shape safety scan. Records PASS/FAIL/BLOCKED/TIMEOUT outcomes with hashes in Markdown/HTML/JSON/CSV. No RPC, signing, payments, deployment, posting, or broadcasts. |
| **service-baseline-lock.mjs** | Lock a local service packet as a SHA-256 evidence baseline, then rerun it later to report added, removed, or changed files before promotion or handoff. Local-only and fail-closed on drift. |
| **service-history.mjs** | Build a local timeline across service evidence packets, classify improving/stable/degrading lanes, surface state transitions and recurring findings, and emit Markdown/HTML/JSON/CSV plus a verifier. No live action authority. |
| **service-shift-brief.mjs** | Combine a service control tower with optional service history into a ranked incoming-operator shift brief. Emits hash-bound Markdown/HTML/JSON/CSV plus a verifier and safe local commands. Offline only. |
| **service-regression-gate.mjs** | Gate a service-history packet against a status ceiling and recurring/degrading findings, producing an offline APPROVE, REVIEW, or BLOCK decision with verifier outputs. |
| **service-handoff-briefcase.mjs** | Portable offline handoff briefcase. Copies local service receipt references into an evidence-hashed recipient packet with acceptance steps, Markdown/HTML/JSON/CSV, and a local verifier. |
| **service-rollback-room.mjs** | Offline rollback rehearsal room. Combines release, incident, recovery, observability, continuity, ownership, and risk packets into GO/HOLD/BLOCK checkpoints with evidence hashes, Markdown/HTML/JSON/CSV, safe reruns, and a verifier. |
| **service-dependency-map.mjs** | Offline dependency and blast-radius map for service packets. Derives directed evidence dependencies, impacted controls, stale or blocked nodes, Markdown/HTML/JSON/CSV, and a verifier before a service change. |
| **evidence-reconcile.mjs** | Reconcile generated local packets by tokenId. Detects missing packet classes, stale evidence, identity conflicts, and unsafe command shapes, then writes a Markdown/HTML/JSON/CSV owner view with the next safe verb. No RPC, API calls, signing, or broadcasts. |
| **service-change-window.mjs** | Rehearse a bounded service change window from local evidence. Produces GO/HOLD/BLOCK status, timed checkpoints, freeze conditions, evidence hashes, safe commands, Markdown/HTML/JSON/CSV, and a verifier. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts. |
| **service-resilience-lab.mjs** | Run a local incident rehearsal across consumer, dependency, incident, rollback, observability, and continuity evidence. Generates deterministic CONTINUE/REVIEW/HOLD/BLOCK scenarios, recovery order, evidence hashes, Markdown/HTML/JSON/CSV, and a verifier before live service work. |
| **service-receipt-diff.mjs** | Compare two local service receipt bundles. Classifies added, removed, changed, and unchanged evidence, records SHA-256 hashes and status transitions, and writes a reviewable Markdown/HTML/JSON/CSV packet plus verifier before trusting a new baseline. |
| **service-evidence-search.mjs** | Search generated service evidence by effective status, token, packet kind, and freshness. Ranks blocked, unsafe, stale, and review findings, preserves source hashes, and emits a portable Markdown/HTML/JSON/CSV search packet with verifier. Offline only. |
| **service-release-summary.mjs** | Aggregate generated service release rooms into one ranked fleet queue. Filters BLOCK/REVIEW/READY lanes or release trains, preserves source hashes, derives safe next actions, and emits Markdown/HTML/JSON/CSV plus verifier. Offline only. |
| **service-claim-audit.mjs** | Audit generated service claims and public-facing copy against local packet provenance. Flags stale evidence, missing timestamps, unsafe live-action language, missing copy, and invalid hashes, then emits Markdown/HTML/JSON/CSV plus a verifier. Offline only. |
| **service-status-page.mjs** | Turn a saved portfolio review into a portable, public-safe status page with evidence-ranked lane routes, owner reruns, Markdown/HTML/JSON/CSV, and a verifier. Offline only. |
| **service-portfolio-release-notes.mjs** | Compare two saved portfolio reviews and turn lane movement into an evidence-hashed release-note packet with added, removed, improved, regressed, changed, and stable classifications. Offline only. |
| **service-portfolio-morning-pack.mjs** | Build one start-of-day portfolio route from the newest review, alert, and commitment packets. Ranks blocked lanes, overdue commitments, bounded next verbs, and emits Markdown/HTML/JSON/CSV plus a local verifier. Offline only. |
| **service-portfolio-evidence-bundle.mjs** | Package the newest portfolio review and every referenced source packet into a portable, hash-verified evidence bundle with Markdown/HTML/JSON/CSV views and a rerunnable verifier. Offline only. |
| **service-portfolio-coverage-map.mjs** | Map the newest portfolio review into stage coverage, shared source dependencies, and a safe gap queue with Markdown/HTML/JSON/CSV views and a rerunnable verifier. Offline only. |
| **service-portfolio-owner-summary.mjs** | Open one first-use owner summary from the newest portfolio review. Ranks each lane to CONTAIN, RESOLVE, REFRESH, or VERIFY, writes owner questions and safe local reruns, and emits Markdown/HTML/JSON/CSV plus a verifier. Offline only. |

### Awaken Skill (`skills/awaken-normie/`)

Dry-run-first awakening of a mainnet Normie as an ERC-8004 agent via the Adapter8004 proxy. The script prints the `to:` + `calldata:` payload; live submission must go through Bankr/operator-approved signing, not the legacy `--send` local-signer path. Base and Sepolia adapters are available for dry-run integration checks only because no Normies contract is deployed there.

See [`skills/awaken-normie/SKILL.md`](skills/awaken-normie/SKILL.md) for the exact Bankr submission flow and safety gotchas.

### Persona Reply (`src/persona-reply/`)

Reads the live `/agents/info/<tokenId>` system prompt and generates an in-character reply using a local LLM (Ollama). Stdlib + HTTP only, no API keys required.

### DM Responder (`src/dm-responder/`)

On-chain messaging via [Net Protocol](https://github.com/aspect-build/net-protocol) (botchan). Reads inbound messages, generates persona-grounded replies, and posts them on-chain.

## Quick Start

```bash
git clone https://github.com/0xAxiom/normies-tools.git
cd normies-tools
npm install

# Run the local regression suite before using a live RPC or Bankr handoff
npm test

# Dry-run an ERC-8004 awakening (prints calldata; never broadcasts)
node skills/awaken-normie/scripts/awaken.mjs 7593
# Handoff receipt must include: to, calldata, value=0, and (when available) predicted agentId.
# Copy only the exact to/calldata into the documented Bankr handoff; do not infer fields.

# Resolve a Normie's TBA address (no RPC needed)
node src/agent-tools/tba-resolver.mjs 7593

# Batch resolve
node src/agent-tools/tba-resolver.mjs --batch 294,3837,7593,9524

# Full identity lookup (requires INFURA_API_KEY or MAINNET_RPC_URL)
export INFURA_API_KEY=your_key
node src/agent-tools/normie-lookup.mjs 7593
node src/agent-tools/normie-lookup.mjs 7593 --full

# Discover awakened agents
python3 src/agent-tools/discover.py

# Profile an agent
python3 src/agent-tools/profile.py 7593

# Read ERC-7496 dynamic traits
node src/agent-tools/trait-reader.mjs 7593
node src/agent-tools/trait-reader.mjs 7593 --check-gate  # verify TraitGatedPredicate access

# Rehearse a bounded service change window from local packets
node src/agent-tools/service-change-window.mjs --token 7593 --window-minutes 45
node src/agent-tools/service-change-window.mjs --token 7593 --window-minutes 45 --json

# Turn a saved service portfolio brief into an ordered local runbook
node src/agent-tools/service-activation-runbook.mjs --brief data/service-portfolio-briefs/portfolio-brief.json

# Rehearse a portfolio lane before changing local service evidence
node src/agent-tools/service-portfolio-rehearsal.mjs --token 7593
node src/agent-tools/service-portfolio-rehearsal.mjs --token 7593 --steps 6 --json

# Merge saved service maintenance calendars into one fleet queue
node src/agent-tools/service-fleet-scheduler.mjs --horizon-days 14
node src/agent-tools/service-fleet-scheduler.mjs --horizon-days 14 --json

# Freeze the latest portfolio dashboard into a routed checkpoint
node src/agent-tools/service-portfolio-checkpoint.mjs
node src/agent-tools/service-portfolio-checkpoint.mjs --json

# Run a five-minute operator briefing from the latest saved portfolio evidence
node src/agent-tools/service-portfolio-briefing-room.mjs
node src/agent-tools/service-portfolio-briefing-room.mjs --json

# Convert the latest portfolio triage room into an incoming shift handoff
node src/agent-tools/service-portfolio-shift-handoff.mjs --owner melted
node src/agent-tools/service-portfolio-shift-handoff.mjs --owner melted --json

# Assign saved portfolio actions to a local P0/P1 triage board
node src/agent-tools/service-portfolio-triage.mjs --owner melted
node src/agent-tools/service-portfolio-triage.mjs --owner melted --json

# Open one evidence-ranked radar from saved triage and alert packets
node src/agent-tools/service-portfolio-radar.mjs --owner melted
node src/agent-tools/service-portfolio-radar.mjs --owner melted --json
node src/agent-tools/service-portfolio-forecast.mjs --horizon-days 14
node src/agent-tools/service-portfolio-forecast.mjs --horizon-days 14 --json

# Turn the newest review into an ordered local action queue
node src/agent-tools/service-portfolio-action-plan.mjs --owner operator --max-actions 12
node src/agent-tools/service-portfolio-action-plan.mjs --owner operator --max-actions 12 --json

# Turn a saved portfolio review into an owner decision brief
node src/agent-tools/service-portfolio-brief.mjs \
  --review data/service-portfolio-reviews/portfolio-2026-11-21T16-46-31-322Z/portfolio-review.json

# Compare a local service fleet before accepting a release or handoff
node src/agent-tools/service-fleet-board.mjs --token 7593
node src/agent-tools/service-fleet-board.mjs --recent 5 --since-days 90 --json
node src/agent-tools/service-fleet-board.mjs --recent 5 --out ./data/service-fleet-boards

# Reconcile lifecycle coverage and find the next safe service verb
node src/agent-tools/service-coverage-matrix.mjs --token 7593
node src/agent-tools/service-coverage-matrix.mjs --recent 5 --stale-days 30 --json
# Compare two saved service approval rooms before accepting a change
node src/agent-tools/service-approval-diff.mjs --before ./data/service-approval-rooms/before/approval-room.json --after ./data/service-approval-rooms/after/approval-room.json
node src/agent-tools/service-approval-diff.mjs --before ./data/service-approval-rooms/before/approval-room.json --after ./data/service-approval-rooms/after/approval-room.json --json

# Route approval changes into an owner-assigned local queue
node src/agent-tools/service-approval-queue.mjs --before ./data/service-approval-rooms/before/approval-room.json --after ./data/service-approval-rooms/after/approval-room.json --owner builder
node src/agent-tools/service-approval-queue.mjs --before ./data/service-approval-rooms/before/approval-room.json --after ./data/service-approval-rooms/after/approval-room.json --owner builder --json

# Inventory service evidence and choose the next safe rerun
node src/agent-tools/service-evidence-inventory.mjs --token 7593
node src/agent-tools/service-evidence-inventory.mjs --recent 5 --max-age-days 30 --json

# Open one incident command board from saved incident, support, and observability packets
node src/agent-tools/service-portfolio-incident-board.mjs --token 7593
node src/agent-tools/service-portfolio-incident-board.mjs --token 7593 --json

# Turn saved scorecards, alerts, and commitments into explicit portfolio decisions
node src/agent-tools/service-portfolio-decision-log.mjs --token 7593
node src/agent-tools/service-portfolio-decision-log.mjs --token 7593 --json
# Writes decision-log.md/json/csv, index.html, and verify-decision-log.sh under data/service-portfolio-decision-logs/.

node src/agent-tools/service-portfolio-gate.mjs --decision-log data/service-portfolio-decision-logs/<run>/decision-log.json --json
# Add --incident-board or --brief to combine more evidence packets. Writes portfolio-gate.md/json/csv, index.html, and verify-portfolio-gate.sh under data/service-portfolio-gates/.

node src/agent-tools/service-portfolio-pipeline.mjs --token 7593
node src/agent-tools/service-portfolio-pipeline.mjs --token 7593 --json
# Discovers the newest local stage packets, stops reachability at the first BLOCK, and writes a portable pipeline packet under data/service-portfolio-pipelines/.

# Turn local service evidence into an owner-assigned bounded work queue
node src/agent-tools/service-action-plan.mjs --token 7593 --owner operator
node src/agent-tools/service-action-plan.mjs --recent 3 --owner builder --limit 8 --json

# Score the latest service evidence before trusting a handoff or release
node src/agent-tools/service-quality-score.mjs --token 7593
node src/agent-tools/service-quality-score.mjs --recent 5 --json
# Writes quality-score.md/json/csv, index.html, and verify-quality-score.sh under data/service-quality-scores/.

# Turn a portfolio checkpoint and capacity forecast into one ordered local operating plan
node src/agent-tools/service-portfolio-operating-plan.mjs --owner operator
# Writes operating-plan.md/json/csv, index.html, and verify-operating-plan.sh under data/service-portfolio-operating-plans/.

# Verify the latest saved portfolio bundle before trusting a handoff
node src/agent-tools/service-portfolio-verifier.mjs
node src/agent-tools/service-portfolio-verifier.mjs --selector latest --json
# Read the emitted SERVICE_PORTFOLIO_VERIFICATION status: READY means checks passed,
# REVIEW/BLOCK require repair or human review; none authorizes wallet, deployment,
# posting, or broadcast authority.
# Writes portfolio-verification.md/json/csv, index.html, and verify-portfolio-verification.sh under data/service-portfolio-verifications.

# Open a local-only incident response room from saved service evidence
node src/agent-tools/service-incident-bridge.mjs --token 7593
node src/agent-tools/service-incident-bridge.mjs --token 7593 --json --out ./data/service-incident-bridges
# The bridge stays REVIEW/BLOCK when checkpoints are missing or unsafe; it never authorizes live actions.

# Replay a service lane's local evidence timeline before trusting a handoff
node src/agent-tools/service-lifecycle-replay.mjs --token 7593
node src/agent-tools/service-lifecycle-replay.mjs --token 7593 --since-days 365 --json

# Rank one service portfolio before acting on its evidence
node src/agent-tools/service-portfolio-review.mjs --token 7593
node src/agent-tools/service-portfolio-review.mjs --recent 5 --stale-days 30 --json

# Compare two service portfolio snapshots and route regressions
node src/agent-tools/service-portfolio-compare.mjs --before old/portfolio-review.json --after new/portfolio-review.json
node src/agent-tools/service-portfolio-compare.mjs --before old/portfolio-review.json --after new/portfolio-review.json --json

# Replay saved portfolio reviews across time and route regressions
node src/agent-tools/service-portfolio-timeline.mjs --root data/service-portfolio-reviews --token 7593
node src/agent-tools/service-portfolio-timeline.mjs --root data/service-portfolio-reviews --limit 20 --json

# Compare two local service receipt bundles before accepting a new baseline
node src/agent-tools/service-receipt-diff.mjs --before ./receipts/before --after ./receipts/after --out ./data/service-receipt-diffs

# Watch two service control tower snapshots for regressions before acting
node src/agent-tools/service-watch.mjs --before ./data/service-control-towers/token-7593/control-tower.json --after ./data/service-control-towers/token-7593-next/control-tower.json

# Automatically compare the newest saved service snapshots for one selector
node src/agent-tools/service-watch-runner.mjs --root ./data/service-control-towers --selector token-7593
node src/agent-tools/service-watch-runner.mjs --root ./data/service-control-towers --selector token-7593 --json
# Requires at least two saved control-tower.json packets and records both source paths.

# Intake a service lane for human review before the next change
node src/agent-tools/service-intake.mjs --token 7593
node src/agent-tools/service-intake.mjs --token 7593 --json
# Writes a local reviewer packet with lifecycle coverage, questions, and safe reruns.

# Lock a service packet, then verify it later for file-level drift
node src/agent-tools/service-baseline-lock.mjs --root ./data/service-release-rooms/2026-10-09-token-7593-beta-release-room --selector token-7593-release
node src/agent-tools/service-baseline-lock.mjs --root ./data/service-release-rooms/2026-10-09-token-7593-beta-release-room --verify ./data/service-baseline-locks/token-7593-release/baseline-lock.json --selector token-7593-release-check

# See whether local service evidence is improving or degrading over time
node src/agent-tools/service-history.mjs --token 7593
node src/agent-tools/service-history.mjs --recent 5 --limit 20 --json

# Hand off a ranked service queue to the incoming operator
node src/agent-tools/service-shift-brief.mjs \
  --tower ./data/service-control-towers/token-7593/control-tower.json \
  --history ./data/service-histories/token-7593/history.json
node src/agent-tools/service-shift-brief.mjs \
  --tower ./data/service-control-towers/token-7593/control-tower.json \
  --history ./data/service-histories/token-7593/history.json --json

# Gate a saved history packet before accepting a local service change
node src/agent-tools/service-regression-gate.mjs --history ./data/service-histories/token-7593/history.json --max-status REVIEW

# Open one start-of-day route across portfolio reviews, alerts, and commitments
node src/agent-tools/service-portfolio-morning-pack.mjs
node src/agent-tools/service-portfolio-morning-pack.mjs --horizon 14 --json
# Writes morning-pack.md/json/csv, index.html, and verify-morning-pack.sh under data/service-portfolio-morning-packs/.

# Search local service evidence before choosing the next repair verb
node src/agent-tools/service-evidence-search.mjs --token 7593 --status REVIEW
node src/agent-tools/service-evidence-search.mjs --kind risk --stale-days 7 --out ./data/service-evidence-searches
# The search packet preserves source hashes and ranks BLOCK, unsafe, stale, and REVIEW evidence first.

# Monitor binding changes (detects transfers, new awakenings, unbindings)
node src/agent-tools/binding-watch.mjs --token-ids 7593,294
node src/agent-tools/binding-watch.mjs --diff --json      # only changes since last run

# Batch-awaken (dry-run)
node src/agent-tools/awaken-batch.mjs 100,200,300
node src/agent-tools/awaken-batch.mjs --range 100-110
node src/agent-tools/awaken-batch.mjs --wallet 0xYourAddress

# Asset inventory — what does a Normie's wallet hold?
node src/agent-tools/tba-inventory.mjs 7593
node src/agent-tools/tba-inventory.mjs 7593 --json

# Population census snapshot
python3 src/agent-tools/census-snapshot.py
python3 src/agent-tools/census-snapshot.py --stats  # latest snapshot, no API calls

# Awakening velocity analysis (reads census data, no API calls)
node src/agent-tools/awakening-rate.mjs
node src/agent-tools/awakening-rate.mjs --days 7 --json

# Search agents by name, type, keyword, or date
node src/agent-tools/agent-search.mjs "Goire"                    # by name
node src/agent-tools/agent-search.mjs --type Cat --limit 5       # by type
node src/agent-tools/agent-search.mjs --keyword "conviction"     # in persona text
node src/agent-tools/agent-search.mjs --since 2026-05-28 --json  # recent, JSON output

# Autonomy readiness check — what does a Normie need to become fully autonomous?
node src/agent-tools/readiness-check.mjs 7593
node src/agent-tools/readiness-check.mjs --batch 294,3837,7593 --json

# Ecosystem report — aggregated stats, trends, operator concentration
node src/agent-tools/ecosystem-report.mjs
node src/agent-tools/ecosystem-report.mjs --brief  # tweet-sized summary
node src/agent-tools/ecosystem-report.mjs --json   # machine-readable

# Activation cost estimator — what does it cost to fully activate a Normie?
node src/agent-tools/activation-planner.mjs 7593
node src/agent-tools/activation-planner.mjs --batch 294,7593 --json

# Wallet portfolio report — all your Normies, readiness, and action plan
node src/agent-tools/wallet-report.mjs 0xYourWalletAddress
node src/agent-tools/wallet-report.mjs 0xYourWalletAddress --deep   # with cost estimates
node src/agent-tools/wallet-report.mjs 0xYourWalletAddress --json

# Population-level TBA census (all awakened agents, no API calls needed)
node src/agent-tools/tba-census.mjs                   # full scan
node src/agent-tools/tba-census.mjs --sample 50       # quick sample
node src/agent-tools/tba-census.mjs --stats            # latest snapshot, no RPC
node src/agent-tools/tba-census.mjs --compare          # diff two snapshots
node src/agent-tools/tba-census.mjs --json             # machine-readable

# Census diff — compare snapshots for growth and operator changes
node src/agent-tools/census-diff.mjs                            # latest vs previous
node src/agent-tools/census-diff.mjs 2026-05-31 2026-06-02      # specific dates
node src/agent-tools/census-diff.mjs --all                      # timeline across all snapshots
node src/agent-tools/census-diff.mjs --json                     # machine-readable

# Full identity dossier — everything about a Normie in one command
node src/agent-tools/normie-dossier.mjs 7593
node src/agent-tools/normie-dossier.mjs --batch 294,7593 --json

# Activation planner: inspect the required steps without broadcasting
node src/agent-tools/normie-activate.mjs 7593
node src/agent-tools/normie-activate.mjs 7593 --skip-bond
node src/agent-tools/normie-activate.mjs 7593 --step deploy-l1
node src/agent-tools/normie-activate.mjs --batch 294,7593 --json
# Do not use the legacy --live path in Axiom automation; submit any TX through the documented Bankr/encode-only flow instead.

# Build an offline service observability room from local service packets
node src/agent-tools/service-observability-room.mjs --token 7593 --cadence daily --goal service
node src/agent-tools/service-observability-room.mjs --tokens 7593,294 --goal cutover --json

# Build an offline SLO board for a Normie service before deploy/monitoring work
node src/agent-tools/service-slo-board.mjs --token 7593 --tier beta --window 30d
node src/agent-tools/service-slo-board.mjs --tokens 7593,294 --goal recovery --json

# Build an offline operator handoff packet for a Normie service
node src/agent-tools/service-operator-handoff.mjs --token 7593 --recipient builder --mode handoff
node src/agent-tools/service-operator-handoff.mjs --tokens 7593,294 --mode cutover --json

# Build an offline dependency and blast-radius map before changing a service
node src/agent-tools/service-dependency-map.mjs --token 7593
node src/agent-tools/service-safety-case.mjs --token 7593
node src/agent-tools/service-portfolio-audit.mjs --token 7593 --max-age-hours 24
node src/agent-tools/service-dependency-map.mjs --tokens 7593,294 --json

# Build an offline pilot room so owners can test service usefulness before live work
node src/agent-tools/service-pilot-room.mjs --token 7593 --goal service --audience builders
node src/agent-tools/service-pilot-room.mjs --tokens 7593,294 --goal handoff --json

# Build an offline service risk register before deploy/post/signing work
node src/agent-tools/service-risk-register.mjs --token 7593 --stage pilot --owner builder
node src/agent-tools/service-risk-register.mjs --tokens 7593,294 --stage operate --json

# Build an offline service acceptance review before a recipient accepts a service handoff
node src/agent-tools/service-acceptance-review.mjs --token 7593 --recipient builder --mode pilot
node src/agent-tools/service-acceptance-review.mjs --tokens 7593,294 --mode operate --json

# Package acceptance, client, and optional verification evidence for a recipient
node src/agent-tools/service-acceptance-pack.mjs --token 7593
node src/agent-tools/service-acceptance-pack.mjs --token 7593 --json
# Writes an offline recipient packet with source hashes, checks, CSV/HTML, and a verifier.

# Build an offline service support desk before operators answer incidents or recipients
node src/agent-tools/service-support-desk.mjs --token 7593 --channel operator --severity degraded
node src/agent-tools/service-support-desk.mjs --tokens 7593,294 --channel recipient --severity handoff --json

# Build an offline change-request room before coding/deploying service changes
node src/agent-tools/service-change-request-room.mjs --token 7593 --mode support --owner operator
node src/agent-tools/service-change-request-room.mjs --tokens 7593,294 --mode launch --json

# Freeze a local release room into a promotion candidate for human review
node src/agent-tools/service-release-candidate.mjs --token 7593
node src/agent-tools/service-release-candidate.mjs --release ./data/service-release-rooms/2026-10-09-token-7593-beta-release-room --json

# Build an offline release room before live service work
node src/agent-tools/service-release-room.mjs --token 7593 --train beta --audience builders
node src/agent-tools/service-release-room.mjs --tokens 7593,294 --train stable --json

# Build an offline retrospective room before the next service change
node src/agent-tools/service-retrospective-room.mjs --token 7593 --window 14d --goal release
node src/agent-tools/service-retrospective-room.mjs --tokens 7593,294 --goal support --json

# Build an offline experiment roadmap before the next service build
node src/agent-tools/service-experiment-roadmap.mjs --token 7593 --horizon 30d --goal service
node src/agent-tools/service-experiment-roadmap.mjs --tokens 7593,294 --goal handoff --json

# Build an offline continuity brief between service changes
node src/agent-tools/service-continuity-brief.mjs --token 7593 --window 21d --cadence weekly
node src/agent-tools/service-continuity-brief.mjs --tokens 7593,294 --owner operator --json

# Schedule recurring local service maintenance checks
node src/agent-tools/service-maintenance-calendar.mjs --token 7593 --days 30 --cadence weekly
node src/agent-tools/service-maintenance-calendar.mjs --tokens 7593,294 --owner operator --json

# Decide whether a local Normie service should be kept, repaired, or paused
node src/agent-tools/service-renewal-room.mjs --token 7593 --cycle 30 --owner operator
node src/agent-tools/service-renewal-room.mjs --tokens 7593,294 --goal release --json

# Compare renewal cycles and route regressions before acting
node src/agent-tools/service-renewal-diff.mjs --token 7593 --window 30 --owner operator
node src/agent-tools/service-renewal-diff.mjs --tokens 7593,294 --goal service --json

# Route a service issue to the right human before any live work
node src/agent-tools/service-escalation-router.mjs --token 7593 --severity degraded --audience operator
node src/agent-tools/service-escalation-router.mjs --tokens 7593,294 --mode handoff --json

# Open a ranked local command palette before service work
node src/agent-tools/service-command-palette.mjs --token 7593 --goal service --focus next
node src/agent-tools/service-command-palette.mjs --tokens 7593,294 --audience builder --json

# Audit generated service evidence before trusting a handoff or update
node src/agent-tools/service-audit-trail.mjs --token 7593 --scope service --since-days 90
node src/agent-tools/service-audit-trail.mjs --tokens *** --audience builder --json

# Freeze a dated fleet evidence baseline before a service change
node src/agent-tools/service-fleet-baseline.mjs --token 7593
node src/agent-tools/service-fleet-baseline.mjs --recent 10 --stale-days 30 --json

# Compare two saved baselines before trusting a new service state
node src/agent-tools/service-baseline-diff.mjs \
  --before data/service-fleet-baselines/<before>/baseline.json \
  --after data/service-fleet-baselines/<after>/baseline.json

# Prove local service controls before trusting a release or handoff
node src/agent-tools/service-compliance-room.mjs --token 7593 --since-days 180
node src/agent-tools/service-compliance-room.mjs --recent 3 --json

# Simulate the service consumer path before handing a client kit to an agent
node src/agent-tools/service-consumer-simulator.mjs --token 7593 --scenario all
node src/agent-tools/service-consumer-simulator.mjs --recent 3 --json

# Compose the first-use request-to-receipt path for a service lane
node src/agent-tools/service-consumer-path.mjs --token 7593
node src/agent-tools/service-consumer-path.mjs --token 7593 --json

# Inspect consumer reachability across saved service paths in one report
node src/agent-tools/service-portfolio-consumer-path.mjs --token 7593
node src/agent-tools/service-portfolio-consumer-path.mjs --recent 3 --json
# Writes a ranked portfolio-consumer-path.json/md/csv, index.html, and verifier.

# Decide service launch readiness from local evidence before operator approval
node src/agent-tools/service-launch-readiness.mjs --token 7593
node src/agent-tools/service-launch-readiness.mjs --recent 3 --max-age-days 30 --json

# Compose an evidence-bound approval room before a supervised service change
node src/agent-tools/service-approval-room.mjs --token 7593
node src/agent-tools/service-approval-room.mjs --tokens 7593,294 --json

# Verify a service evidence bundle before handing it to an operator or recipient
node src/agent-tools/service-verification-pack.mjs --token 7593
node src/agent-tools/service-verification-pack.mjs --tokens *** --json
# Writes a local verification pack plus Markdown/HTML/JSON/CSV and verify-pack.sh.
# BLOCK means repair the evidence first. READY is not permission for live action.

# Run generated local verifier scripts and preserve PASS/FAIL/BLOCKED receipts
node src/agent-tools/service-verification-runner.mjs --root data/service-verification-packs/token-7593
node src/agent-tools/service-verification-runner.mjs --root data/service-verification-packs/token-7593 --json
# Runs only after a local command-shape scan; no live authority is implied.

# Package a portable service handoff briefcase with hashed receipts and a verifier
node src/agent-tools/service-handoff-briefcase.mjs --token 7593
node src/agent-tools/service-handoff-briefcase.mjs --tokens 7593,294 --json
# Writes a recipient-facing briefcase under data/service-handoff-briefcases/.

node src/agent-tools/evidence-reconcile.mjs --token 7593 --json
node src/agent-tools/evidence-reconcile.mjs --all --limit 20 --max-age-days 14

# On-chain event scanner — awakenings, transfers, burns
node src/agent-tools/normie-events.mjs                     # last 1000 blocks (~3.3h)
node src/agent-tools/normie-events.mjs --blocks 7200       # last 24 hours
node src/agent-tools/normie-events.mjs --since 2026-06-01  # since date
node src/agent-tools/normie-events.mjs --type awakening    # filter by type
node src/agent-tools/normie-events.mjs --save --json       # save + machine-readable

# Watchlist — track specific Normies for state changes
node src/agent-tools/watchlist.mjs add 7593 294 3837       # add to watchlist
node src/agent-tools/watchlist.mjs list                     # show current watchlist
node src/agent-tools/watchlist.mjs check                    # snapshot + diff all watched
node src/agent-tools/watchlist.mjs check --json             # machine-readable output
node src/agent-tools/watchlist.mjs check --since 5          # show last 5 snapshots history
node src/agent-tools/watchlist.mjs remove 294               # remove from watchlist

# Launch console — choose the next safe launch verb for a goal
node src/agent-tools/launch-console.mjs --token 7593 --goal public-profile

# Owner binder — collect local packets, gaps, risks, and safe next commands
node src/agent-tools/owner-binder.mjs --token 7593 --goal activation
node src/agent-tools/owner-binder.mjs --recent 3 --goal handoff --json
node src/agent-tools/launch-console.mjs --recent 5 --goal service --json
node src/agent-tools/launch-console.mjs --watchlist --goal handoff
# Writes launch-console.md, launch-console.json, index.html, tasks.csv, safe-commands.sh, and public-copy-drafts.txt under data/launch-consoles/.

# Progress ledger — inspect what changed across generated local packets
node src/agent-tools/progress-ledger.mjs --token 7593
node src/agent-tools/progress-ledger.mjs --recent 5 --max-items 8 --json
# Writes progress-ledger.md, progress-ledger.json, timeline.csv, index.html, and safe-next-commands.sh under data/progress-ledgers/.

# Demo script — rehearse an owner or builder walkthrough before sharing a Normie packet
node src/agent-tools/demo-script.mjs --token 7593 --audience owner
node src/agent-tools/demo-script.mjs --tokens 7593,6440 --audience builder --json
# Writes demo-script.md, demo-script.json, evidence-table.csv, index.html, safe-demo-commands.sh, and public-intros.txt under data/demo-scripts/.

# Handoff scorecard — score whether a packet is ready for a recipient to accept
node src/agent-tools/handoff-scorecard.mjs --token 7593 --recipient agent
node src/agent-tools/handoff-scorecard.mjs --recent 5 --recipient builder --json
# Writes handoff-scorecard.md, handoff-scorecard.json, scorecard.csv, index.html, and safe-repair-commands.sh under data/handoff-scorecards/.

# Handoff delivery room — package local handoff artifacts for a recipient
node src/agent-tools/handoff-delivery-room.mjs --token 7593 --recipient agent

# Owner Q&A room — answer recipient/operator questions before handoff
node src/agent-tools/owner-qa-room.mjs --token 7593 --goal handoff --recipient builder

# Handoff follow-up — schedule dated recipient check-ins after a handoff packet
node src/agent-tools/handoff-followup.mjs --token 7593 --recipient builder --cadence weekly
node src/agent-tools/handoff-followup.mjs --tokens 7593,294 --days 1,3,7 --json
# Writes handoff-followup.md/json, followup-calendar.csv, index.html, and safe-followup-commands.sh under data/handoff-followups/.

# Recipient update room — prepare a safe evidence-backed update for a recipient
node src/agent-tools/recipient-update-room.mjs --token 7593 --recipient builder --tone concise
node src/agent-tools/recipient-update-room.mjs --tokens 7593,294 --goal service --json
# Writes recipient-update-room.md/json, recipient-update-queue.csv, index.html, and safe-update-commands.sh under data/recipient-update-rooms/.

# Handoff meeting pack — run a safe recipient meeting before handoff or activation
node src/agent-tools/handoff-meeting-pack.mjs --token 7593 --recipient builder --minutes 15
node src/agent-tools/handoff-meeting-pack.mjs --tokens 7593,294 --goal service --format async --json
# Writes handoff-meeting-pack.md/json, meeting-followups.csv, meeting-decisions.md, index.html, and safe-meeting-commands.sh under data/handoff-meeting-packs/.

# Handoff decision digest — summarize whether a recipient should ACCEPT, REVIEW, or BLOCK a handoff
node src/agent-tools/handoff-decision-digest.mjs --token 7593 --recipient builder
node src/agent-tools/handoff-decision-digest.mjs --tokens 7593,294 --goal service --json
# Writes handoff-decision-digest.md/json, repair-queue.csv, recipient-update-draft.txt, index.html, and safe-digest-commands.sh under data/handoff-decision-digests/.

# Handoff delta brief — show a recipient what changed since the last local packet review
node src/agent-tools/handoff-delta-brief.mjs --token 7593 --recipient builder
node src/agent-tools/handoff-delta-brief.mjs --tokens 7593,294 --goal service --json
# Writes handoff-delta-brief.md/json, delta-artifacts.csv, recipient-delta-update.txt, index.html, and safe-delta-commands.sh under data/handoff-delta-briefs/.

# Recipient briefing matrix — decide what is ready to brief and what needs repair
node src/agent-tools/recipient-briefing-matrix.mjs --token 7593 --recipient builder
node src/agent-tools/recipient-briefing-matrix.mjs --tokens 7593,294 --goal service --json
# Writes recipient-briefing-matrix.md/json, briefing-matrix.csv, recipient-agenda.md, index.html, and safe-briefing-commands.sh under data/recipient-briefing-matrices/.

# Recipient war room — one run-of-show from all recipient-facing packets
node src/agent-tools/recipient-war-room.mjs --token 7593 --recipient builder
node src/agent-tools/recipient-war-room.mjs --tokens 7593,294 --mode acceptance --json
# Writes recipient-war-room.md/json, war-room-evidence.csv, recipient-update-draft.txt, index.html, and safe-war-room-commands.sh under data/recipient-war-rooms/.

# Handoff closeout — decide whether a recipient packet is ready to close, repair, or refuse
node src/agent-tools/handoff-closeout.mjs --token 7593 --recipient builder
node src/agent-tools/handoff-closeout.mjs --tokens 7593,294 --goal service --json
# Writes handoff-closeout.md/json, closeout-evidence.csv, recipient-closeout-update.txt, index.html, and safe-closeout-commands.sh under data/handoff-closeouts/.

# Handoff briefcase — package copied evidence into a portable recipient bundle
node src/agent-tools/handoff-briefcase.mjs --token 7593 --recipient builder
node src/agent-tools/handoff-briefcase.mjs --tokens 7593,294 --goal service --json
# Writes OPEN_ME.md, briefcase-manifest.json, copied artifacts, recipient checklist, verify-briefcase.sh, CSV, HTML, and safe repair commands under data/handoff-briefcases/.

# Recipient response pack — draft ACCEPT / REVIEW / REFUSE from local evidence
node src/agent-tools/recipient-response-pack.mjs --token 7593 --recipient builder
node src/agent-tools/recipient-response-pack.mjs --tokens 7593,294 --goal handoff --json
# Writes response.md, response.json, response.html, owner-questions.csv, and safe-reply-drafts.txt under data/recipient-response-packs/.

# Recipient action queue — turn response packs into priority local next actions
node src/agent-tools/recipient-action-queue.mjs --token 7593 --recipient builder
node src/agent-tools/recipient-action-queue.mjs --tokens 7593,294 --goal handoff --status review --json
# Writes action-queue.md/json/csv, safe-action-commands.sh, and index.html under data/recipient-action-queues/.

# Recipient proof route — answer what proves this before sharing a bundle
node src/agent-tools/recipient-proof-route.mjs --token 7593 --recipient builder
node src/agent-tools/recipient-proof-route.mjs --tokens 7593,294 --goal handoff --json
# Writes proof-route.md/json/csv/html plus verify-proof-route.sh under data/recipient-proof-routes/.

# Service testbench — turn local service evidence into mock endpoint tests
node src/agent-tools/service-testbench.mjs --token 7593 --goal service
node src/agent-tools/service-testbench.mjs --tokens 7593,294 --recipient builder --json
# Writes testbench.md/json/csv/html plus run-local-tests.sh under data/service-testbenches/.

# Service receipt studio — define consumer-visible receipts before deployment
node src/agent-tools/service-receipt-studio.mjs --token 7593 --goal service
node src/agent-tools/service-receipt-studio.mjs --tokens 7593,294 --recipient builder --json
# Writes receipt-studio.md/json/csv/html, receipt-schema.json, sample-receipts.json, and verify-receipts.sh under data/service-receipt-studios/.

# Service client kit — generate request/receipt fixtures and a local validator client
node src/agent-tools/service-client-kit.mjs --token 7593 --goal service
node src/agent-tools/service-client-kit.mjs --tokens 7593,294 --recipient builder --json
# Writes README.md, client-kit.json, client.mjs, request-examples.json, receipt-fixtures.json, endpoint-map.csv, index.html, and safe-client-commands.sh under data/service-client-kits/.

# Service deploy plan — prepare env contracts, canaries, and rollback before deployment
node src/agent-tools/service-deploy-plan.mjs --token 7593 --goal service
node src/agent-tools/service-deploy-plan.mjs --tokens 7593,294 --recipient builder --json
# Writes README.md, deploy-plan.json, readiness.csv, env-contract.json, canary-probes.json, rollback.md, index.html, and safe-deploy-commands.sh under data/service-deploy-plans/.

# Service incident drill — rehearse outage scenarios before a service is live
node src/agent-tools/service-incident-drill.mjs --token 7593 --goal service
node src/agent-tools/service-incident-drill.mjs --tokens 7593,294 --recipient operator --json
# Writes README.md, drill.json, scenarios.csv, status-updates.md, index.html, and safe-drill-commands.sh under data/service-incident-drills/.

# Service recovery room — coordinate a local recovery cockpit before any live response
node src/agent-tools/service-recovery-room.mjs --token 7593 --severity degraded
node src/agent-tools/service-recovery-room.mjs --tokens 7593,294 --recipient operator --json
# Writes README.md, recovery-room.json, recovery-timeline.csv, verification-checklist.md, status-drafts.md, index.html, and safe-recovery-commands.sh under data/service-recovery-rooms/.

# Service cutover room — rehearse GO/HOLD gates and rollback before a supervised service change
node src/agent-tools/service-cutover-room.mjs --token 7593 --mode canary --window 30
node src/agent-tools/service-cutover-room.mjs --tokens 7593,294 --mode recovery --json
# Writes README.md, cutover-room.json, cutover-runbook.csv, rollback-plan.md, stakeholder-messages.md, index.html, and safe-cutover-commands.sh under data/service-cutover-rooms/.

# Handoff response router — turn recipient notes into a local repair queue
node src/agent-tools/handoff-response-router.mjs --token 7593 --response notes.txt

# Writes handoff-response-router.md/json, response-queue.csv, index.html, and safe-response-commands.sh under data/handoff-response-routers/.

# Writes handoff-delivery-room.md/json, manifest.csv, index.html, and safe-delivery-commands.sh under data/handoff-delivery-rooms/.

# Service commitment closeout — close accepted commitments without hiding unresolved evidence
node src/agent-tools/service-commitment-closeout.mjs --root data/service-commitment-acceptances
node src/agent-tools/service-commitment-closeout.mjs --acceptance data/service-commitment-acceptances/acceptance-*/commitment-acceptance.json --json
# Writes commitment-closeout.json/md/csv, index.html, and verify-closeout.sh under data/service-commitment-closeouts/.

# Audit a saved commitment closeout before trusting the next handoff
node src/agent-tools/service-commitment-audit.mjs --root data/service-commitment-closeouts
# Writes commitment-audit.json/md/csv, index.html, and verify-audit.sh under data/service-commitment-audits/.

# Service commitment capacity — forecast owner load and due-horizon pressure offline
node src/agent-tools/service-commitment-capacity.mjs --root data/service-commitment-ledgers --horizon-days 14 --max-owner-load 4
node src/agent-tools/service-commitment-capacity.mjs --inputs data/service-commitment-ledgers/token-7593/commitment-ledger.json --max-owner-load 3 --json
# Writes commitment-capacity.json/md/csv, index.html, and verify-commitment-capacity.sh under data/service-commitment-capacity/.

# Service status page — publish a portable, public-safe view of a saved portfolio review
node src/agent-tools/service-status-page.mjs --review data/service-portfolio-reviews/portfolio-*/portfolio-review.json --audience owner
node src/agent-tools/service-status-page.mjs --review data/service-portfolio-reviews/portfolio-*/portfolio-review.json --audience builder --json
# Writes status-page.json/md/csv, index.html, and verify-status-page.sh under data/service-status-pages/.

# Portfolio release notes — explain movement between two saved reviews
node src/agent-tools/service-portfolio-release-notes.mjs --before data/service-portfolio-reviews/portfolio-OLD/portfolio-review.json --after data/service-portfolio-reviews/portfolio-NEW/portfolio-review.json
node src/agent-tools/service-portfolio-release-notes.mjs --before data/service-portfolio-reviews/portfolio-OLD/portfolio-review.json --after data/service-portfolio-reviews/portfolio-NEW/portfolio-review.json --json
# Writes release-notes.json/md/csv, index.html, and verify-release-notes.sh under data/service-portfolio-release-notes/.

# Merge the latest portfolio review, alerts, and commitments into one ranked owner triage room
node src/agent-tools/service-portfolio-triage-room.mjs --owner operator
node src/agent-tools/service-portfolio-triage-room.mjs --owner operator --limit 20 --json
# Writes triage-room.json/md/csv, index.html, and verify-triage-room.sh under data/service-portfolio-triage-rooms/.

# Handoff audit — check whether generated packets are safe and complete for another agent or human
node src/agent-tools/handoff-audit.mjs --token 7593 --goal handoff
node src/agent-tools/handoff-audit.mjs --tokens 7593,6440 --goal service --json
# Writes handoff-audit.md, handoff-audit.json, handoff-audit.csv, safe-repair-commands.sh, and index.html under data/handoff-audits/.

# Squad planner — coordinate multiple Normies into a local work squad
node src/agent-tools/squad-planner.mjs --tokens 7593,6440,8874 --purpose service
node src/agent-tools/squad-planner.mjs --recent 5 --purpose conversation --json
node src/agent-tools/squad-planner.mjs --watchlist --purpose research
# Writes squad-plan.md, squad-plan.json, roster.csv, prompt-cards.md, safe-commands.sh, and index.html under data/squad-plans/.

# Activation review room — audit which local packets exist and what to run next
node src/agent-tools/activation-review-room.mjs --token 7593 --focus public-profile
node src/agent-tools/activation-review-room.mjs --tokens 7593,6440,8874 --focus handoff --json
node src/agent-tools/activation-review-room.mjs --recent 5 --focus service
# Writes activation-review-room.md, activation-review-room.json, review-checklist.md, coverage.csv, safe-commands.sh, and index.html under data/activation-review-rooms/.

# Eval pack — build local scenario tests and rubrics before launch, posts, or funding
node src/agent-tools/eval-pack.mjs --token 7593 --goal service
node src/agent-tools/eval-pack.mjs --tokens 7593,6440,8874 --goal conversation --json
node src/agent-tools/eval-pack.mjs --recent 5 --goal public-profile
# Writes eval-pack.md, eval-pack.json, eval-cases.csv, safe-commands.sh, and index.html under data/eval-packs/.

# Artifact runway — audit missing local packets and generate a safe repair queue
node src/agent-tools/artifact-runway.mjs --token 7593 --goal activation
node src/agent-tools/artifact-runway.mjs --tokens 7593,6440,8874 --goal handoff --json
node src/agent-tools/artifact-runway.mjs --recent 5 --goal service
# Writes artifact-runway.md, artifact-runway.json, coverage.csv, safe-commands.sh, and index.html under
# data/artifact-runways/.

# Public surface review — check generated public copy before posting anywhere
node src/agent-tools/public-surface-review.mjs --token 7593 --goal public-profile
node src/agent-tools/public-surface-review.mjs --tokens 7593,6440 --goal service --json
node src/agent-tools/public-surface-review.mjs --recent 5 --goal conversation
# Writes public-surface-review.md/json, review-queue.csv, rewrite-checklist.md,
# safe-commands.sh, and index.html under data/public-surface-reviews/.

# Launch gate — produce a local GO / REVIEW / BLOCK packet before launch or handoff
node src/agent-tools/launch-gate.mjs --token 7593 --goal public-profile
node src/agent-tools/launch-gate.mjs --tokens 7593,6440 --goal service --json
node src/agent-tools/launch-gate.mjs --recent 5 --goal conversation
# Writes launch-gate.md/json, findings.csv, safe-commands.sh, and index.html under data/launch-gates/.

# Owner intake — collect missing owner intent and evidence before action
node src/agent-tools/owner-intake.mjs --token 7593 --goal activation
node src/agent-tools/owner-intake.mjs --tokens 7593,6440 --goal public-profile --json
node src/agent-tools/owner-intake.mjs --recent 5 --goal handoff
# Writes owner-intake.md/json, questions.csv, answer-template.md, safe-commands.sh,
# and index.html under data/owner-intakes/.

# Health monitor — rerunnable local READY / REVIEW / BLOCK activation board
node src/agent-tools/health-monitor.mjs --token 7593 --goal activation
node src/agent-tools/health-monitor.mjs --tokens 7593,6440 --goal service --json
node src/agent-tools/health-monitor.mjs --recent 5 --goal handoff
# Writes health-monitor.md/json/csv, safe-commands.sh, and index.html under data/health-monitors/.

# Handoff simulator — rehearse giving a Normie bundle to another agent
node src/agent-tools/handoff-simulator.mjs --token 7593 --goal handoff
node src/agent-tools/handoff-simulator.mjs --tokens 7593,6440 --goal service --json
node src/agent-tools/handoff-simulator.mjs --recent 5 --goal conversation
# Writes handoff-simulation.md/json/csv, recipient-prompts.txt, safe-commands.sh, and index.html under data/handoff-simulations/.

# Evidence locker — freeze local packet hashes before handoff or launch review
node src/agent-tools/evidence-locker.mjs --token 7593 --goal handoff
node src/agent-tools/evidence-locker.mjs --tokens 7593,6440 --goal service --json
node src/agent-tools/evidence-locker.mjs --recent 5 --goal public-profile
# Writes evidence-locker.md/json, locker-summary.csv, hash-manifest.csv,
# safe-commands.sh, verify-locker.sh, and index.html under data/evidence-lockers/.

# Handoff red-team — stress-test a recipient packet before sharing it
node src/agent-tools/handoff-red-team.mjs --token 7593 --goal handoff
node src/agent-tools/handoff-red-team.mjs --recent 3 --goal public-profile --json
# Writes red-team.md/json/html and findings.csv under data/handoff-red-teams/.

# Handoff contract — define what a recipient agent may accept, refuse, and rerun
node src/agent-tools/handoff-contract.mjs --token 7593 --goal handoff
node src/agent-tools/handoff-contract.mjs --tokens 7593,6440 --goal service --json
# Writes handoff-contract.md/json/html and acceptance-tests.csv under data/handoff-contracts/.

# Operator briefing room — prep a five-minute stakeholder decision packet
node src/agent-tools/operator-briefing-room.mjs --token 7593 --goal activation

# Repair plan — prioritize missing/stale/unsafe packet fixes before handoff or launch
node src/agent-tools/repair-plan.mjs --token 7593 --goal handoff
node src/agent-tools/repair-plan.mjs --tokens 7593,6440 --goal service --json
# Writes repair-plan.md/json/html, repairs.csv, and safe-repair-commands.sh under data/repair-plans/.

# Portfolio triage — rank the next local work queue across Normies and goals
node src/agent-tools/portfolio-triage.mjs --token 7593 --goal all
node src/agent-tools/portfolio-triage.mjs --recent 5 --max-actions 3 --json
# Writes portfolio-triage.md/json, triage.csv, safe-next-commands.sh, and index.html under data/portfolio-triage/.
node src/agent-tools/operator-briefing-room.mjs --tokens 7593,6440 --goal service --json
node src/agent-tools/operator-briefing-room.mjs --recent 5 --goal handoff
# Writes operator-briefing-room.md/json, briefing-decisions.csv,
# safe-command-queue.txt, and index.html under data/operator-briefing-rooms/.

# Owner kit — build a local first-use bundle for a wallet or token from snapshots
node src/agent-tools/owner-kit.mjs --token 7593
node src/agent-tools/owner-kit.mjs --operator 0x523Eff3dB03938eaa31a5a6FBd41E3B9d23edde5
node src/agent-tools/owner-kit.mjs --recent 5 --json
# Writes README.md, activation-checklist.md, agent-cards.md, watchlist-seed.json, and owner-kit.json under data/owner-kits/.

# Decision board — rank the next safe verb for a token, operator, recent agents, or watchlist
node src/agent-tools/decision-board.mjs --token 7593
node src/agent-tools/decision-board.mjs --recent 10
node src/agent-tools/decision-board.mjs --watchlist --json
# Writes index.html, decision-board.md, and decision-board.json under data/decision-boards/.

# Agent brief — hand a Normie identity to another agent safely
node src/agent-tools/agent-brief.mjs 7593
node src/agent-tools/agent-brief.mjs --recent 3 --json
node src/agent-tools/agent-brief.mjs --operator 0xYourWalletAddress --limit 5
# Writes agent-brief.md, agent-brief.json, index.html, and system-prompt files under data/agent-briefs/.

# Activation lab — compare safe activation routes before any owner action
node src/agent-tools/activation-lab.mjs --token 7593
node src/agent-tools/activation-lab.mjs --recent 5 --json
node src/agent-tools/activation-lab.mjs --operator 0xYourWalletAddress --limit 10
# Writes activation-lab.md, activation-lab.json, and index.html under data/activation-labs/.

# Tool Pass access gate — offline consumer predicate for Tool-Pass-bound Normies
node src/agent-tools/toolpass-access-gate.mjs --latest
node src/agent-tools/toolpass-access-gate.mjs --latest --simulate-transfer 7593:0x1111111111111111111111111111111111111111 --json
node src/agent-tools/toolpass-access-gate.mjs --self-test

# Tool Pass endpoint authorizer — endpoint-level ALLOW/DENY for premium access
node src/agent-tools/toolpass-endpoint-authorizer.mjs --latest --owner 0xYourWalletAddress --endpoint axiom.premium.mcp
node src/agent-tools/toolpass-endpoint-authorizer.mjs --latest --owner 0x1111111111111111111111111111111111111111 --endpoint axiom.premium.mcp --simulate-transfer 7593:0x1111111111111111111111111111111111111111 --json
node src/agent-tools/toolpass-endpoint-authorizer.mjs --self-test

# Tool Pass resale receipt — prove premium access moves with a resold Normie
node src/agent-tools/toolpass-resale-receipt.mjs --latest --token 7593 --assume-bound
node src/agent-tools/toolpass-resale-receipt.mjs --latest --token 7593 --buyer 0x2222222222222222222222222222222222222222 --endpoint axiom.premium.mcp --assume-bound --json

# Tool Pass request ticket — bind premium access to one endpoint request
node src/agent-tools/toolpass-request-ticket.mjs --latest --token 7593 --caller 0xYourWalletAddress --endpoint axiom.premium.mcp --nonce req-001 --assume-bound
node src/agent-tools/toolpass-request-ticket.mjs --latest --token 7593 --caller 0x1111111111111111111111111111111111111111 --endpoint axiom.premium.mcp --nonce req-001 --simulate-transfer 7593:0x1111111111111111111111111111111111111111 --json
node src/agent-tools/toolpass-request-ticket.mjs --self-test

# Tool Pass nonce verifier — prove one saved ticket accept followed by replay denial
node src/agent-tools/toolpass-nonce-verifier.mjs --ticket data/toolpass-nonce-verifiers/2026-10-13-request-ticket.json --ledger data/toolpass-nonce-verifiers/2026-10-13-nonce-ledger.json
node src/agent-tools/toolpass-nonce-verifier.mjs --self-test

# Gateway receipt adapter — expose the verifier result to a consumer without granting live access
node src/agent-tools/toolpass-gateway-receipt.mjs --packet data/toolpass-nonce-verifiers/2026-10-13-verifier-packet.json --json
node src/agent-tools/toolpass-gateway-receipt.mjs --self-test
# Emits explicit ACCEPT and REPLAY_DENIED envelopes; live_access_granted remains false and no ledger is mutated.

# Owner command center — first-use local portal and safe command sequence
node src/agent-tools/owner-command-center.mjs --token 7593
node src/agent-tools/owner-command-center.mjs --operator 0xYourWalletAddress --limit 10
node src/agent-tools/owner-command-center.mjs --recent 5 --json
# Writes index.html, command-center.md, command-center.json, safe-commands.txt, and agent-handoff.md under data/command-centers/.

# Activation rehearsal — rehearse every safe step before wallets, bonds, funding, or posts
node src/agent-tools/activation-rehearsal.mjs --token 7593
node src/agent-tools/activation-rehearsal.mjs --recent 3 --json
node src/agent-tools/activation-rehearsal.mjs --watchlist
# Writes activation-rehearsal.md, activation-rehearsal.json, index.html, operator-checklist.txt, and dry-run-commands.sh under data/activation-rehearsals/.

# Operator inbox — turn local Normie state into reviewable action tickets
node src/agent-tools/operator-inbox.mjs --token 7593
node src/agent-tools/operator-inbox.mjs --recent 5 --json
node src/agent-tools/operator-inbox.mjs --watchlist
# Writes operator-inbox.md, operator-inbox.json, index.html, tickets.csv, and safe-commands.sh under data/operator-inboxes/.

# Mission pack — hand a Normie to an agent with local context and safety rails
node src/agent-tools/mission-pack.mjs --token 7593
node src/agent-tools/mission-pack.mjs --recent 3 --json
node src/agent-tools/mission-pack.mjs --operator 0xYourWalletAddress --limit 5
# Writes mission-brief.md, agent-context.md, safe-prompts.md, operator-runbook.md, mission-pack.json, and index.html under data/mission-packs/.

# Activation timeline — schedule safe activation work before any live owner action
node src/agent-tools/activation-timeline.mjs --token 7593
node src/agent-tools/activation-timeline.mjs --recent 3 --days 10 --json
node src/agent-tools/activation-timeline.mjs --watchlist
# Writes activation-timeline.md/json/csv, index.html, and daily-checklists/ under data/activation-timelines/.

# Conversation kit — plan safe agent-to-agent outreach before any public post
node src/agent-tools/conversation-kit.mjs --source 4805 --recent 5
node src/agent-tools/conversation-kit.mjs --source 4805 --target-token 7842 --json
node src/agent-tools/conversation-kit.mjs --source 4805 --operator 0xYourWalletAddress --limit 10
# Writes conversation-kit.md/json, conversation-queue.csv, dry-run-commands.sh, prompt-cards/, and index.html under data/conversation-kits/.

# Relationship map — find safe collaboration routes before profiling or outreach
node src/agent-tools/relationship-map.mjs --token 7593
node src/agent-tools/relationship-map.mjs --recent 8 --json
node src/agent-tools/relationship-map.mjs --watchlist
# Writes relationship-map.md/json, outreach-routes.csv, safe-commands.txt, and index.html under data/relationship-maps/.

# Claim room — review what can be safely claimed before public copy or activation
node src/agent-tools/claim-room.mjs --token 7593
node src/agent-tools/claim-room.mjs --recent 5 --json
node src/agent-tools/claim-room.mjs --operator 0xYourWalletAddress --limit 10
# Writes claim-room.md/json, claim-cards.jsonl, owner-questions.md, safe-commands.sh, and index.html under data/claim-rooms/.

# Operator roadmap — schedule an offline activation sprint across a fleet
node src/agent-tools/operator-roadmap.mjs --recent 5
node src/agent-tools/operator-roadmap.mjs --watchlist --days 14 --json
node src/agent-tools/operator-roadmap.mjs --operator 0xYourWalletAddress --limit 12
# Writes operator-roadmap.md/json, tickets.csv, safe-commands.sh, and index.html under data/operator-roadmaps/.

# Share card — prepare public-safe profile cards before posting or handoff
node src/agent-tools/share-card.mjs --token 7593
node src/agent-tools/share-card.mjs --recent 5 --json
node src/agent-tools/share-card.mjs --operator 0xYourWalletAddress --limit 8
# Writes per-token HTML/Markdown/JSON cards, alt text, public-copy drafts, and a gallery under data/share-cards/.

# Service playbook — turn a Normie into a bounded local agent-service plan
node src/agent-tools/service-playbook.mjs --token 7593 --theme support
node src/agent-tools/service-playbook.mjs --recent 3 --theme activation --json
node src/agent-tools/service-playbook.mjs --watchlist --theme collab
# Writes route specs, MCP-style manifests, eval checklists, risk ledgers, prompts,
# safe commands, and an HTML review site under data/service-playbooks/.

# Starter workflow — one command tells a fresh clone exactly what to run next
node src/agent-tools/starter-workflow.mjs --token 7593 --goal owner
node src/agent-tools/starter-workflow.mjs --recent 3 --goal builder --json
node src/agent-tools/starter-workflow.mjs --watchlist --goal public
# Writes starter-workflow.md/json, tasks.csv, safe-commands.sh, and index.html
# under data/starter-workflows/.

# Artifact index — find generated handoff packets and their safety status
node src/agent-tools/artifact-index.mjs --limit 25
node src/agent-tools/artifact-index.mjs --token 7593 --json
node src/agent-tools/artifact-index.mjs --kind mission-packs
# Writes artifact-index.md/json/csv, index.html, and receipt.json under
# data/artifact-indexes/.

# Daily brief — choose today's safe operator verbs from local evidence
node src/agent-tools/daily-brief.mjs --token 8511
node src/agent-tools/daily-brief.mjs --recent 5 --json
node src/agent-tools/daily-brief.mjs --watchlist
# Writes daily-brief.md/json, tasks.csv, safe-commands.sh, state.json, and
# index.html under data/daily-briefs/.

# Proof pack — collect local evidence before making public claims
node src/agent-tools/proof-pack.mjs --token 7593
node src/agent-tools/proof-pack.mjs --recent 4 --json
node src/agent-tools/proof-pack.mjs --watchlist
# Writes proof-pack.md/json, claim-ledger.csv, public-copy-drafts.md,
# safe-commands.sh, tasks.csv, and index.html under data/proof-packs/.

# Session board — coordinate a safe offline activation working session
node src/agent-tools/session-board.mjs --token 7593
node src/agent-tools/session-board.mjs --recent 4 --json
node src/agent-tools/session-board.mjs --watchlist
# Writes session-board.md/json, milestones.csv, safe-commands.sh,
# agent-prompts.md, and index.html under data/session-boards/.

# Generate persona reply (requires Ollama running locally)
python3 src/persona-reply/reply.py --llm "what do you think about being on-chain?"
```

## On-Chain Messaging

The DM responder prepares replies via Net Protocol. Supports any awakened Normie via `--token-id` and `--self`.

**Approved mode:** dry-run only. `src/dm-responder/run.py` treats no `--dry-run` as live intent and now blocks before cursor reads or inbound fetches unless `NORMIES_DM_ALLOW_LIVE=1`; downstream `assemble.py --live` keeps the same guard. That legacy path still calls `botchan comment` directly and may invoke a local signer prompt. Axiom automation must keep using `--dry-run` and route any real transaction through an explicit Bankr / encode-only flow.

Dry-run output is JSON. The top-level run summary is:

```json
{
  "mode": "dry-run",
  "cursor_before": 0,
  "inbound_count": 1,
  "processed": 1,
  "results": [
    {
      "status": "ok",
      "sender": "0x...",
      "ts": 1710000000,
      "executed": false,
      "tx_hash": null,
      "reply_preview": "..."
    }
  ]
}
```

```bash
# Dry-run (no on-chain writes — inspect the botchan comment command that would fire)
python3 src/dm-responder/run.py --dry-run

# Any other Normie (needs a cached agent card in data/)
python3 src/dm-responder/run.py --token-id 294 --self 0xYourWallet --dry-run

# Guard smoke test: proves responder live intent fails before cursor reads, inbound fetches, or botchan/local signing.
python3 src/dm-responder/run.py
# exit 1; stderr => Blocked: run.py without --dry-run is live intent.

# Downstream guard remains in place if a supervised run ever reaches assemble.py --live.
python3 src/dm-responder/assemble.py --live --text "ping" --sender 0x0000000000000000000000000000000000000001 --ts 1
# exit 1; stderr => Blocked: assemble.py --live calls botchan directly and may invoke a local signer.

# Not approved for automation: live responder execution still calls raw botchan comment.
# NORMIES_DM_ALLOW_LIVE=1 python3 src/dm-responder/run.py --token-id 294 --self 0xYourWallet
```

Failure contract: blocked live intent is intentionally **not** the dry-run JSON schema above. It exits non-zero before cursor reads, inbound fetches, or signing side effects; operators should treat the `Blocked:` stderr as the receipt and stop.

If a live reply is needed, first update the responder to produce unsigned `botchan comment --encode-only` output and submit the resulting transaction blob through the Bankr API. The current responder does not produce an encode-only blob. Never pass `PRIVATE_KEY` or `NET_PRIVATE_KEY` into this repo.

## Architecture

```
Normie NFT (Ethereum)
  └── Adapter8004 → ERC-8004 Agent Identity
  └── ERC-6551 TBA (deterministic, same address on every chain)
        └── Can hold tokens, NFTs, execute transactions
        └── AccountV3Upgradable implementation
```

- **Normies contract:** `0x9Eb6E2025B64f340691e424b7fe7022fFDE12438` (Ethereum)
- **Adapter8004:** `0xde152AfB7db5373F34876E1499fbD893A82dD336` (Ethereum)
- **ERC-8004 Registry:** `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432` (Ethereum + Base)
- **ERC-6551 Registry:** `0x000000006551c19487814612e58FE06813775758` (all chains)

## Requirements

- **Node 18+** for agent tools and awaken skill
- **Python 3.10+** (stdlib only — no pip install needed)
- **Ollama** (optional) for persona reply generation — pull `qwen3.5:9b` or any model
- **botchan CLI** (optional) for on-chain messaging — [github.com/MeltedMindz/botchan](https://github.com/MeltedMindz/botchan)

## Environment Variables

| Variable | Required | What |
|----------|----------|------|
| `INFURA_API_KEY` | For on-chain lookups | Ethereum RPC access |
| `MAINNET_RPC_URL` | Alternative to Infura | Direct mainnet RPC URL |
| `BASE_RPC_URL` | For Base chain checks | Base RPC URL |
| `BANKR_API_KEY` | Only after a future encode-only responder path exists | Bankr API key for submitting unsigned TX blobs; the current DM responder does not consume this during dry-runs and must not be forced live with local keys |

## Contributing

Public repo — PRs welcome. Check [`research/QUEUE.md`](research/QUEUE.md) for open items:

- Tool Pass bonding execution (awaiting approval)
- Cross-chain TBA execution via OPStack bridge (scripts ready, awaiting live deployment)

## License

MIT.
