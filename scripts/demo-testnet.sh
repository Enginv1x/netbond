#!/usr/bin/env bash
# Walk the judge path against the deployment in web/config/deployment.json.
# Subscribe, reject a forged report, pay a real outage, reject the replay,
# then cancel for the prorated refund. Testnet only.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ "${STELLAR_NETWORK:-testnet}" == *mainnet* || "${STELLAR_RPC_URL:-}" == *mainnet* ]]; then
  echo "Refusing to run: mainnet is set in the environment." >&2
  exit 1
fi
unset STELLAR_NETWORK STELLAR_RPC_URL STELLAR_NETWORK_PASSPHRASE STELLAR_ACCOUNT || true

command -v node >/dev/null || { echo "Node 22+ is required." >&2; exit 1; }
test -d "$ROOT/node_modules" || { echo "Run npm install first." >&2; exit 1; }

eval "$(python3 - <<'PY'
import json
from pathlib import Path
data = json.loads(Path("web/config/deployment.json").read_text())
required = ["contractId", "isp", "network"]
for key in required:
    if not data.get(key):
        raise SystemExit(f"deployment.json is missing {key}. Run scripts/deploy-testnet.sh")
if data["network"] != "testnet":
    raise SystemExit("deployment network is not testnet")
# The walkthrough plan is the second one created by the deploy script.
print(f'CONTRACT={data["contractId"]!r}')
print(f'PLAN={int(data.get("demoPlanId") or 2)}')
PY
)"

say() { printf '\n== %s\n' "$*"; }

invoke() {
  stellar contract invoke --id "$CONTRACT" --network testnet --send=yes "$@"
}

say "Subscribe the demo subscriber to Swiftnet Orbit Demo"
SUB_ID="$(invoke --source-account netbond-subscriber -- subscribe --subscriber "$(stellar keys public-key netbond-subscriber)" --plan_id "$PLAN" | tail -n 1 | tr -d '"')"
echo "subscription $SUB_ID"

ledger_now() {
  stellar contract invoke --id "$CONTRACT" --source-account netbond-subscriber --network testnet --send=no -- ledger_now \
    | tail -n 1 | tr -d '"'
}

say "Wait until 35 seconds of ledger time have passed since subscribe"
# A report cannot describe time that has not happened yet. The subscription
# started on the ledger that included the subscribe transaction, which is at
# or just before this reading.
OPENED="$(ledger_now)"
while true; do
  NOW="$(ledger_now)"
  if [[ "$NOW" -ge $((OPENED + 35)) ]]; then
    break
  fi
  sleep 5
done

say "A forged report must be rejected"
node --experimental-strip-types monitor/src/cli.ts outage --subscription "$SUB_ID" --seconds 30 --forge --expect-reject

say "A real 30 second outage pays 0.50 nUSDC from the bond"
node --experimental-strip-types monitor/src/cli.ts outage --subscription "$SUB_ID" --seconds 30

say "Replaying that report must be rejected"
node --experimental-strip-types monitor/src/cli.ts outage --replay --expect-reject

say "Cancel and take the unused prepayment back"
invoke --source-account netbond-subscriber -- cancel --caller "$(stellar keys public-key netbond-subscriber)" --sub_id "$SUB_ID" >/tmp/netbond-cancel.txt
echo "Cancelled subscription $SUB_ID. The credit from the outage stays with the subscriber."
echo "Inspect the line on the Verify page, or:"
echo "  stellar contract invoke --id $CONTRACT --source-account netbond-subscriber --network testnet --send=no -- subscription --id $SUB_ID"
