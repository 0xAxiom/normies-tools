# Entitlement diff

| phase | owner | premium | reason |
|---|---:|---:|---|
| seller before resale | 0x95D5...70e8 | ALLOW | Caller currently owns the Tool-Pass-bound Normie |
| buyer before resale | 0x2222...2222 | DENY | Caller does not currently own the Tool-Pass-bound Normie |
| seller after resale | 0x95D5...70e8 | DENY | Caller does not currently own the Tool-Pass-bound Normie |
| buyer after resale | 0x2222...2222 | ALLOW | Caller currently owns the Tool-Pass-bound Normie |

## Buyer premium headers after resale

X-Axiom-ToolPass-Access: premium
X-Axiom-ToolPass-Endpoint: axiom.premium.mcp
X-Axiom-ToolPass-Normie: 7593
X-Axiom-ToolPass-TBA: 0x69EddaB7CD9531EC47093A01c08CdcbEbFdD7b4D
X-Axiom-ToolPass-Receipt: normie-resale-invariant
