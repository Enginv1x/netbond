# NetBond

Swiftnet, an ISP in Abuja, posts a bond in testnet USDC for every plan it sells. A subscriber prepays that plan. If Swiftnet misses the uptime it promised, a monitor signs an outage report, the Soroban contract checks the signature, and the subscriber is credited from the bond. The subscriber can cancel and take the unused part of the prepayment back.

The customer pays for uptime. The bond is what makes the promise collect itself.

This is a Stellar testnet hackathon entry for Stellar Hacks: Full Orbit (DoraHacks). Project owner: Victor Ogundele. The product in the app and the demo data is Swiftnet.

Nothing in this repository talks to Stellar mainnet.

## Problem

A prepaid internet plan is a promise: the line will be up for the days the customer already paid for. When it is not, the customer opens a ticket and waits. The ISP holds both the money and the clock. NetBond moves that promise into a contract both sides can read.

- The subscriber’s prepayment sits in escrow.
- Swiftnet locks a matching amount of its own tokens as a bond.
- Downtime past the promised allowance is paid out of the bond, automatically, when a signed report arrives.
- Unused time is refunded if the subscriber cancels.
- If the monitor goes silent, either side can open one dispute window. Funds stay put until both sides agree, or until the window ends and the original rules resume. A silent monitor is not treated as proof of an outage.

## How the money works

Amounts in the contract are token base units. nUSDC uses 7 decimals, so 10 nUSDC is `100_000_000`.

The walkthrough plan, **Swiftnet Orbit Demo**, is 10 nUSDC for 600 seconds at 100% promised uptime. Any reported downtime is owed back:

```text
credit = price × downtime ÷ period
       = 100_000_000 × 30 ÷ 600
       = 5_000_000
       = 0.50 nUSDC
```

A realistic plan, **Swiftnet Home 50**, is 30 nUSDC for 30 days at 99%. The ISP is allowed 25,920 seconds of downtime. One hour past that allowance credits `416_666` stroops (about 0.04 nUSDC). The unit tests pin both numbers.

On cancel, unused time is refunded from the escrow. The ISP receives the rest, including any rounding dust, so the escrow is emptied and nothing gets stuck. Credits already paid from the bond stay with the subscriber.

## How a report is checked

The monitor signs 104 bytes. The contract rebuilds those same bytes and checks the ed25519 signature. The layout is identical in `contracts/netbond/src/message.rs` and `monitor/src/message.ts`:

| Bytes | Contents |
| --- | --- |
| 0–16 | ASCII `NETBONDOUTAGE_V1` |
| 16–72 | This contract’s `C...` id, so a signature cannot be replayed onto another deployment |
| 72–80 | Subscription id |
| 80–88 | Nonce. Each subscription starts at 1 and only accepts the next one |
| 88–96 | Outage start, unix seconds |
| 96–104 | Outage end, unix seconds |

A forged signature traps inside `ed25519_verify` and the transaction never lands. A reused nonce returns `Replay`. An overlapping window returns `Overlap`. The credit cannot exceed the bond reserved for that subscription, or the tokens actually in the pool.

## Architecture

```mermaid
flowchart LR
  subgraph people [People]
    sub[Subscriber wallet]
    isp[Swiftnet]
  end
  mon[Monitor]
  contract[NetBond contract]
  token[nUSDC SAC]
  faucet[Faucet]
  sub -->|prepay plan| contract
  isp -->|post matching bond| contract
  faucet -->|one test drip| sub
  mon -->|ed25519 outage report| contract
  contract -->|credit from the bond| sub
  contract -->|unused prepayment| sub
  contract --- token
```

The website reads the contract through a small testnet proxy so the browser is not blocked by CORS. It never holds a secret. The monitor holds the monitor secret outside the repo, in the Stellar CLI key store or in `MONITOR_SECRET_KEY`.

## Contracts on testnet

Network: Stellar testnet (`Test SDF Network ; September 2015`).

nUSDC is a test token issued by this project’s burner admin so a judge can mint and drip without Circle’s faucet. The contract does not care which SAC it was constructed with. To point a deployment at Circle’s testnet USDC instead, pass that asset’s contract id as `--token`:

- Issuer: `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`
- SAC: `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`

`scripts/deploy-testnet.sh` writes the same public ids to `web/config/deployment.json`. This is the deployment the website reads:

| What | Id |
| --- | --- |
| NetBond | [`CAHOMIJ7O7PUWLDBDVOBEC5YFLSYM252J2IJDRG6EL4X4WZ7O5Q7EW6U`](https://stellar.expert/explorer/testnet/contract/CAHOMIJ7O7PUWLDBDVOBEC5YFLSYM252J2IJDRG6EL4X4WZ7O5Q7EW6U) |
| nUSDC | [`CB4ETQ3BHKTG4QLO22IX6RDIF56FURBDYWNPEVP2UNTVUMKCP4GZNWPH`](https://stellar.expert/explorer/testnet/contract/CB4ETQ3BHKTG4QLO22IX6RDIF56FURBDYWNPEVP2UNTVUMKCP4GZNWPH) |
| Faucet | [`CBSKL52ERRGPUZAZ227FUWNGKWAK2YXJYUBJU2ZDRLGX72NIGWJXZNWJ`](https://stellar.expert/explorer/testnet/contract/CBSKL52ERRGPUZAZ227FUWNGKWAK2YXJYUBJU2ZDRLGX72NIGWJXZNWJ) |
| Swiftnet (bond poster) | [`GA5OSZFCVD7BBKSCYI4FN6OFSTMHV3BWY3B6Y3GBJ2C2EYKSK2CVVFBR`](https://stellar.expert/explorer/testnet/account/GA5OSZFCVD7BBKSCYI4FN6OFSTMHV3BWY3B6Y3GBJ2C2EYKSK2CVVFBR) |
| Monitor public key | `GDKXDSROMGI7CILUELNSLN67Q5SG5XMP2CLFTAPUJHZ6GDO3OPAVPWUV` |

Sample transactions from that deploy:

- [Swiftnet Home 50 listed](https://stellar.expert/explorer/testnet/tx/950a33c73490c6c776415e058266c4848a34e78de7b3d621758cb1e0e0205f65) — 30 nUSDC, 30 days, 99% uptime
- [Swiftnet Orbit Demo listed](https://stellar.expert/explorer/testnet/tx/9f28735c722807055176015e2a0704e31b5d34cd4a553318f9855260d64e4909) — 10 nUSDC, 10 minutes, 100% uptime
- [NetBond deployed](https://stellar.expert/explorer/testnet/tx/19ec69da44248888144c5fd8651ffcf8c9f58a3acadb82620369737abd62f8bd)
- [Bond posted](https://stellar.expert/explorer/testnet/tx/013bbcc790c5b7a3ba5b11713b71ddee43da71ba0c89f8bd4bba7c7f32e9ea8a) — 2,000 nUSDC locked

Every hash the website shows uses the same stellar.expert testnet link. A walkthrough already run against this deployment:

- [Subscribe to Orbit Demo](https://stellar.expert/explorer/testnet/tx/bb5c515cebecd75b20853fa5292668d300bf0a3c2a3e32c4d81d7f1d524ffc80) — 10 nUSDC escrowed, matching bond reserved
- [30 second outage credited](https://stellar.expert/explorer/testnet/tx/8592072e8e136ac0cdc8e933a42a7e40bb49a1ef6f622b66fab4c984def76fba) — exactly 0.50 nUSDC (`5_000_000`) from the bond
- [Prorated cancel](https://stellar.expert/explorer/testnet/tx/da6b8276eb3abaf8816a3a1e88da468132cf956dad12a9058f9d7c803d6e81b6) — `75_833_333` back to the subscriber and `24_166_667` to Swiftnet, which sum to the 10 nUSDC escrow. The 0.50 credit stayed paid.

The forged report and the replay never got a hash. Simulation rejected them before submission:

- Forged signature: `HostError: Error(Crypto, InvalidInput)`
- Replayed report: `HostError: Error(Contract, #13)` (`Replay`)

## Security notes

These are the issues the contract and the tests were written against.

- **Forged reports.** `ed25519_verify` checks the monitor’s 32-byte public key. A different key, a flipped byte in the message, or a signature made for another contract id does not pay. The tests cover all three. The host traps on a bad signature, so the books do not move.
- **Replay.** Each subscription has `next_nonce`, starting at 1. A nonce that was already used returns `Replay`. A nonce that skips ahead returns `BadNonce`. The monitor’s `--replay` path submits the saved report again.
- **Double-claiming one window.** `covered_until` only moves forward. A second report that overlaps a paid window returns `Overlap`.
- **Future or empty windows.** The outage must already have ended on the ledger, must sit inside the subscription period, and must have a positive length.
- **Taking more than the bond.** `payable` caps the credit at the formula, the reserve for that subscription, and the pool balance. A full-period outage on a 100% plan spends the matching bond and leaves the subscriber’s escrow untouched. A later withdrawal of the spent bond fails.
- **Wrong caller.** Cancel requires the subscriber. Withdrawing a bond moves only the signer’s own balance. Rotating the monitor and changing the dispute window require the admin. There is no function that lets the admin sweep escrow or the bond.
- **Reentrancy.** State is updated before the token transfer. A lock is set before the token call. A token callback that re-enters gets `Reentered`. A failed call rolls the whole transaction back, including the lock.
- **Overflow and dust.** Multiply-and-divide is checked. Cancel pays the rounding remainder to the ISP so `refund + isp == escrow`. The release profile keeps overflow checks on.
- **Dispute griefing.** A subscription can be disputed once. While it is disputed, cancel and settle wait. Either party can propose a split; only the other party can accept it. After the deadline, anyone can close the dispute and the line goes back to active. Nothing is slashed automatically.
- **Storage.** Plans, subscriptions, and index lists have hard caps. Writes extend TTL. Reads do not, so a view stays a simulation. `keepalive` is the public way to bump a quiet subscription.
- **Oracle trust.** The monitor can award credits up to the matching bond and no further. The prepayment still follows cancel and settle. That bound is the point of the bond: a bad monitor cannot take more than Swiftnet locked for that line.
- **Keys.** Burner secrets live in `~/.config/stellar`. `.env` is gitignored. The web app’s deployment file contains only public ids.

## Run it

You need Rust stable (1.91 or newer; the SDK asks for this), Node 22, and [stellar-cli 30](https://github.com/stellar/stellar-cli) only if you deploy. Contract tests do not need the CLI or a network.

```bash
git clone <this-repo>
cd <this-repo>
cargo test --workspace
npm install
npm test -w monitor
npm run dev -w web
```

Open http://localhost:3000. The pages read the testnet deployment in `web/config/deployment.json`.

Wallet path, in a desktop browser with [Freighter](https://www.freighter.app/) set to **Testnet**:

1. Connect Freighter. The button opens Stellar Wallets Kit. Freighter’s current name in that list is Varial. The app refuses to sign if the wallet is not on testnet.
2. Get test XLM (Friendbot, through this app).
3. Trust nUSDC.
4. Get test nUSDC from the faucet. Each address can drip once.
5. Subscribe to a plan. The transaction link opens on stellar.expert.
6. Leave the line open, run the monitor (below), and refresh. The credit is paid from the bond.
7. Cancel. The unused prepayment comes back. Credits already paid stay with you.

The Swiftnet desk at `/isp` lists plans, posts or withdraws free bond, and shows subscribers and claims. Creating a plan signs as the connected wallet, so that wallet becomes the ISP for the new plan. The published Swiftnet account is the one in `deployment.json`.

`/verify` reads any subscription id. It does not need the monitor secret.

## Deploy your own testnet copy

This creates four burner identities (`netbond-admin`, `netbond-swiftnet`, `netbond-subscriber`, `netbond-monitor`), funds them with Friendbot, deploys nUSDC, the faucet, and NetBond, then lists two Swiftnet plans and posts a 2,000 nUSDC bond. Secrets stay in the Stellar CLI key store.

```bash
# once, if the wasm target is missing
rustup target add wasm32v1-none
bash scripts/deploy-testnet.sh
```

The script aborts if `STELLAR_NETWORK` or `STELLAR_RPC_URL` mentions mainnet. It always passes `--network testnet`.

Then run the scripted walkthrough. It uses the subscriber identity from the key store, so it does not need Freighter:

```bash
bash scripts/demo-testnet.sh
```

What that script does, in order:

1. Subscribes to **Swiftnet Orbit Demo** (10 nUSDC, 10 minutes, 100% uptime).
2. Waits until 30 seconds of that plan are actually in the past. A report cannot describe the future.
3. Submits a forged report. The contract rejects it.
4. Submits a real 30-second report. The subscriber is credited 0.50 nUSDC from the bond.
5. Submits the same report again. The contract rejects the replay.
6. Cancels. The unused prepayment is refunded. The 0.50 credit stays with the subscriber.

You can do the same steps by hand:

```bash
# one real outage, after the subscription has been open for at least 30 seconds
node --experimental-strip-types monitor/src/cli.ts outage --subscription 1 --seconds 30

# this must fail
node --experimental-strip-types monitor/src/cli.ts outage --subscription 1 --seconds 30 --forge --expect-reject

# this must fail too. It resubmits monitor/.last-report.json
node --experimental-strip-types monitor/src/cli.ts outage --replay --expect-reject
```

`MONITOR_SECRET_KEY` overrides the key store. Leave it unset unless you are pointing the monitor at a deployment you control. Do not commit it.

### A real link later

`monitor/src/probe.ts` is the slot for that. `SimProbe` plays a script of up and down samples. `PingProbe` sends one ICMP echo. `OutageDetector` turns “down, then up again” into a window and only then asks for a signature. An SNMP poll of a Swiftnet access node would implement the same `LinkProbe` interface. Signing and submission do not change.

```bash
node --experimental-strip-types monitor/src/cli.ts watch --probe sim --script up,down,down,up --subscription 1
node --experimental-strip-types monitor/src/cli.ts watch --probe ping --host 192.0.2.10 --subscription 1
```

## Tests

`cargo test --workspace` is the proof that does not need a funded account:

- happy path: a credit is paid from the bond, and the escrow is untouched
- forged key, tampered message, and a signature for a different contract
- replay, skipped nonce, and overlapping windows
- future, empty, and out-of-period reports
- refund math, including dust that must not get stuck
- a full outage that exhausts the matching bond
- auth: cancel, withdraw, monitor rotation, dispute window, and a call with no signature
- the 0.50 nUSDC demo figure

`npm test -w monitor` checks that the TypeScript encoder builds the same 104 bytes.

## Project layout

```text
contracts/netbond     Soroban contract: plans, bond, subscriptions, claims, disputes
contracts/faucet      One-time testnet drip so a reviewer can subscribe
monitor               Signs and submits outage reports. Probes are swappable
web                   Next.js subscriber portal, Swiftnet desk, and public verify page
scripts               Testnet deploy and the judge walkthrough
```

The contract is written to be read top to bottom. `math.rs` is the money. `message.rs` is the signed bytes. `lib.rs` is the ledger. Comments in those files are the explanation, not a second spec.

## License

NetBond is released under the MIT license. Copyright (c) 2026 Victor Ogundele. See `LICENSE`.

## What is deliberately out of this version

Passkey login is not wired. The public verify page is in (`/verify`) and reads the contract; it does not try to re-check a signature in the browser. A production monitor would replace `SimProbe` with SNMP or a router poll and would run on a machine Swiftnet controls. Mainnet is not a setting.
