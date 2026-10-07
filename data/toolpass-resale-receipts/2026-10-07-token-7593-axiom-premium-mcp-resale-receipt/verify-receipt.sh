#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
node -e 'const fs=require("fs"); const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if(p.local_only!==true) throw new Error("not local-only"); if(!Array.isArray(p.invariants)||p.invariants.length<5) throw new Error("missing invariants"); if(p.status==="READY"&&p.invariants.some(i=>!i.ok)) throw new Error("READY with failed invariant"); if(JSON.stringify(p).match(/PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|tweet now|post now|deploy now/i)) throw new Error("unsafe live-action language"); console.log("OK toolpass-resale-receipt status="+p.status+" token="+p.normie.tokenId+" passed="+p.summary.passed);' "$DIR/receipt.json"
test -s "$DIR/entitlement-diff.md"
test -s "$DIR/index.html"
