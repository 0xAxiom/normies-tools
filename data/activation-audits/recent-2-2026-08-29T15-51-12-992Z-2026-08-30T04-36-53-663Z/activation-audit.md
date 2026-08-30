# Normies Activation Audit

Generated: 2026-08-30T04:36:54.396Z
Status: **BLOCK**
Targets: 1
Files scanned: 5
Blocks: 1
Warnings: 3
Next verb: fix blocked command or copy hazards before handoff

## Safety boundary

This audit is local-only. It performs no RPC calls, no API calls, no signing, no broadcasts, and no token movement.

## data/operator-roadmaps/recent-2-2026-08-29T15-51-12-992Z

Kind: operator-roadmaps
Status: BLOCK
Files: 5
JSON receipt: data/operator-roadmaps/recent-2-2026-08-29T15-51-12-992Z/operator-roadmap.json
Token evidence: 8511, 4501

| Severity | Rule | Location | Message |
|---|---|---|---|
| block | private-key | operator-roadmap.md | Secret or signer material is referenced. |
| warn | unsafe-funding-verb | operator-roadmap.md | Funding or irreversible action language needs explicit dry-run framing. |
| warn | unsafe-funding-verb | safe-commands.sh | Funding or irreversible action language needs explicit dry-run framing. |
| warn | unsafe-funding-verb | tickets.csv | Funding or irreversible action language needs explicit dry-run framing. |

