#!/usr/bin/env bash
# Deploy NetBond to Stellar TESTNET and write the public ids into
# web/config/deployment.json. Secret keys stay in the Stellar CLI key store
# (~/.config/stellar). This script never prints them and never talks to mainnet.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# A release wasm build is the heavy step. One job keeps a small machine from
# running out of memory. Override with CARGO_BUILD_JOBS if you have room.
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-1}"
LOG="${TMPDIR:-/tmp}/netbond-deploy.log"
: >"$LOG"

NETWORK_FLAG=(--network testnet)
PASSPHRASE="Test SDF Network ; September 2015"

if [[ "${STELLAR_NETWORK:-testnet}" == *mainnet* ]] || [[ "${STELLAR_RPC_URL:-}" == *mainnet* ]]; then
  echo "Refusing to run: a mainnet network or RPC is set in the environment." >&2
  exit 1
fi
unset STELLAR_NETWORK STELLAR_RPC_URL STELLAR_NETWORK_PASSPHRASE STELLAR_ACCOUNT || true

mkdir -p "$HOME/.config/stellar"
if ! grep -q 'dotenv_parent_resolution' "$HOME/.config/stellar/config.toml" 2>/dev/null; then
  printf '\n[settings]\ndotenv_parent_resolution = false\n' >>"$HOME/.config/stellar/config.toml"
fi

command -v stellar >/dev/null || { echo "stellar CLI is required (30.x)." >&2; exit 1; }
command -v python3 >/dev/null || { echo "python3 is required." >&2; exit 1; }

say() { printf '\n== %s\n' "$*" | tee -a "$LOG" >&2; }

# Run a stellar command. Stdout+stderr go to the log and back to the terminal.
# The contract id or return value is the last matching line.
run() {
  local out
  out="$(mktemp)"
  set +e
  "$@" >"$out" 2>&1
  local code=$?
  set -e
  cat "$out" | tee -a "$LOG" >&2
  if [[ $code -ne 0 ]]; then
    echo "Command failed ($code): $*" >&2
    rm -f "$out"
    exit "$code"
  fi
  cat "$out"
  rm -f "$out"
}

last_contract() {
  grep -oE 'C[A-Z2-7]{55}' | tail -n 1
}

last_hash() {
  grep -oE '[a-f0-9]{64}' | tail -n 1
}

pubkey_hex() {
  python3 - "$1" <<'PY'
import base64, re, sys
match = re.search(r"G[A-Z2-7]{55}", sys.argv[1])
if not match:
    raise SystemExit("no G-address in the identity output")
text = match.group(0)
pad = "=" * ((8 - len(text) % 8) % 8)
raw = base64.b32decode(text + pad)
payload = raw[1:-2]
if len(payload) != 32:
    raise SystemExit(f"expected 32-byte public key, got {len(payload)}")
print(payload.hex())
PY
}

ensure_identity() {
  local name="$1"
  if ! stellar keys public-key "$name" >/dev/null 2>&1; then
    say "Generating burner identity $name and funding it with Friendbot"
    run stellar keys generate "$name" --fund "${NETWORK_FLAG[@]}" >/dev/null
  else
    say "Funding existing identity $name (Friendbot is safe to retry)"
    stellar keys fund "$name" "${NETWORK_FLAG[@]}" >>"$LOG" 2>&1 || true
  fi
  stellar keys public-key "$name"
}

say "Identities"
ADMIN="$(ensure_identity netbond-admin)"
ISP="$(ensure_identity netbond-swiftnet)"
SUB="$(ensure_identity netbond-subscriber)"
MONITOR="$(ensure_identity netbond-monitor)"
MONITOR_HEX="$(pubkey_hex "$MONITOR")"
echo "admin     $ADMIN"
echo "swiftnet  $ISP"
echo "subscriber $SUB"
echo "monitor   $MONITOR"

say "Building contracts"
run stellar contract build --manifest-path "$ROOT/Cargo.toml" >/dev/null
FAUCET_WASM="$(find "$ROOT/target" -name 'netbond_faucet.wasm' -path '*release*' | head -n 1)"
NETBOND_WASM="$(find "$ROOT/target" -name 'netbond.wasm' -path '*release*' ! -path '*deps*' | head -n 1)"
if [[ -z "$FAUCET_WASM" || -z "$NETBOND_WASM" ]]; then
  echo "Could not find the built wasm files." >&2
  exit 1
fi

say "Wrapping nUSDC (test stand-in, issued by the burner admin)"
ASSET_OUT="$(run stellar contract asset deploy --asset "nUSDC:$ADMIN" --source-account netbond-admin "${NETWORK_FLAG[@]}")"
TOKEN="$(printf '%s\n' "$ASSET_OUT" | last_contract)"
if [[ -z "$TOKEN" ]]; then
  TOKEN="$(stellar contract id asset --asset "nUSDC:$ADMIN" "${NETWORK_FLAG[@]}" | last_contract)"
fi
echo "token $TOKEN"

say "Trustlines so the G-accounts can hold nUSDC"
for who in netbond-swiftnet netbond-subscriber; do
  run stellar tx new change-trust --source-account "$who" --line "nUSDC:$ADMIN" "${NETWORK_FLAG[@]}" >/dev/null
done

say "Faucet"
FAUCET_OUT="$(run stellar contract deploy \
  --wasm "$FAUCET_WASM" \
  --source-account netbond-admin \
  "${NETWORK_FLAG[@]}" \
  --alias netbond-faucet \
  -- \
  --token "$TOKEN" \
  --drip_amount 5000000000)"
FAUCET="$(printf '%s\n' "$FAUCET_OUT" | last_contract)"
echo "faucet $FAUCET"

say "Minting play nUSDC"
# 5,000 to Swiftnet, 1,000 to the demo subscriber, 100,000 into the faucet.
run stellar contract invoke --id "$TOKEN" --source-account netbond-admin "${NETWORK_FLAG[@]}" --send=yes \
  -- mint --to "$ISP" --amount 50000000000 >/dev/null
run stellar contract invoke --id "$TOKEN" --source-account netbond-admin "${NETWORK_FLAG[@]}" --send=yes \
  -- mint --to "$SUB" --amount 10000000000 >/dev/null
run stellar contract invoke --id "$TOKEN" --source-account netbond-admin "${NETWORK_FLAG[@]}" --send=yes \
  -- mint --to "$FAUCET" --amount 1000000000000 >/dev/null

say "NetBond"
NET_OUT="$(run stellar contract deploy \
  --wasm "$NETBOND_WASM" \
  --source-account netbond-admin \
  "${NETWORK_FLAG[@]}" \
  --alias netbond \
  -- \
  --admin "$ADMIN" \
  --token "$TOKEN" \
  --monitor_pubkey "$MONITOR_HEX" \
  --dispute_window_secs 86400)"
CONTRACT="$(printf '%s\n' "$NET_OUT" | last_contract)"
echo "contract $CONTRACT"

if [[ -z "$CONTRACT" || -z "$TOKEN" || -z "$FAUCET" ]]; then
  echo "Deploy did not return every contract id." >&2
  exit 1
fi

say "Swiftnet plans and bond"
HOME_OUT="$(run stellar contract invoke --id "$CONTRACT" --source-account netbond-swiftnet "${NETWORK_FLAG[@]}" --send=yes \
  -- create_plan --isp "$ISP" --name "Swiftnet Home 50" --price 300000000 --period_secs 2592000 --uptime_bps 9900)"
DEMO_OUT="$(run stellar contract invoke --id "$CONTRACT" --source-account netbond-swiftnet "${NETWORK_FLAG[@]}" --send=yes \
  -- create_plan --isp "$ISP" --name "Swiftnet Orbit Demo" --price 100000000 --period_secs 600 --uptime_bps 10000)"
BOND_OUT="$(run stellar contract invoke --id "$CONTRACT" --source-account netbond-swiftnet "${NETWORK_FLAG[@]}" --send=yes \
  -- deposit_bond --isp "$ISP" --amount 20000000000)"
HOME_HASH="$(printf '%s\n' "$HOME_OUT" | last_hash)"
DEMO_HASH="$(printf '%s\n' "$DEMO_OUT" | last_hash)"
BOND_HASH="$(printf '%s\n' "$BOND_OUT" | last_hash)"
DEMO_PLAN="$(printf '%s\n' "$DEMO_OUT" | grep -oE '[0-9]+' | tail -n 1)"

python3 - "$ROOT/web/config/deployment.json" <<PY
import json, pathlib, sys
path = pathlib.Path(sys.argv[1])
samples = []
for label, digest, note in [
    ("Swiftnet Home 50 listed", "$HOME_HASH", "30 nUSDC, 30 days, 99% uptime."),
    ("Swiftnet Orbit Demo listed", "$DEMO_HASH", "10 nUSDC, 10 minutes, 100% uptime. This is the walkthrough plan."),
    ("Swiftnet bond posted", "$BOND_HASH", "2,000 nUSDC locked. Credits are paid from this."),
]:
    if len(digest) == 64:
        samples.append({"label": label, "hash": digest, "note": note})
data = {
    "network": "testnet",
    "networkPassphrase": "$PASSPHRASE",
    "rpcUrl": "https://soroban-testnet.stellar.org",
    "horizonUrl": "https://horizon-testnet.stellar.org",
    "contractId": "$CONTRACT",
    "tokenContractId": "$TOKEN",
    "faucetContractId": "$FAUCET",
    "tokenCode": "nUSDC",
    "tokenIssuer": "$ADMIN",
    "tokenDecimals": 7,
    "admin": "$ADMIN",
    "isp": "$ISP",
    "ispName": "Swiftnet",
    "ispCity": "Abuja",
    "monitorPublic": "$MONITOR",
    "disputeWindowSecs": 86400,
    "demoPlanId": int("$DEMO_PLAN" or "2"),
    "sampleTxs": samples,
}
path.write_text(json.dumps(data, indent=2) + "\n")
print(json.dumps({"contractId": data["contractId"], "tokenContractId": data["tokenContractId"], "faucetContractId": data["faucetContractId"]}, indent=2))
PY

say "Done. Public ids are in web/config/deployment.json. Secrets were not written."
echo "Log: $LOG"
