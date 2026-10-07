# Tool Pass resale receipt — Normie #7593

Premium axiom.premium.mcp access moves with Normie #7593 from 0x95D5...70e8 to 0x2222...2222 because the Tool Pass stays in 0x69Ed...7b4D.

- Status: READY
- Endpoint: axiom.premium.mcp
- Snapshot: data/watchlist/snapshots/2026-10-07T16-33-53.json
- Local-only: true
- Assumed bound fixture: true
- Receipt SHA-256: 2856d3b29cb9fc2f98d154d19857b63a28845838d04cee20507d4a774bee0a27

## Invariants

- PASS `toolpass-remains-in-tba` — Tool Pass balance is modeled as staying with the Normie TBA across resale.
- PASS `seller-authorized-before-sale` — Current owner can use premium endpoint before resale.
- PASS `buyer-not-authorized-before-sale` — Future buyer has no premium access before owning the Normie.
- PASS `seller-revoked-after-sale` — Previous owner loses endpoint access after Normie ownership changes.
- PASS `buyer-authorized-after-sale` — Buyer gains premium endpoint access from the same TBA-held Tool Pass.

## Boundary

No RPC, no API calls, no signing, no transfer, no payment, no deployment, and no broadcast occurred. This is an offline consumer-path receipt for the proposed Tool-Pass-bound Normie pattern.
