# @batin/solver — cross-chain claim solver

Claim a private USDC payment received on Sei as USDC on another chain —
Base Sepolia first, then other popular testnets. Solver model: the receiver
claims the note privately into the solver's one-time Batin address on Sei,
the solver sees the note land, and pays USDC to the receiver's chosen
address on the destination chain, keeping a small fee. No circuit or
contract change: the solver is the one crossing chains, not the proof.

**Status: testnet only (Sei Atlantic-2 → destination testnets), unaudited,
not for real funds. No live payout has happened yet.** The Sei watcher and
the EVM payout signer are real code; what remains is funding, wiring into
the web app, and an end-to-end testnet run (see "Remaining steps").

## Trust model, stated honestly

- v1: Batin runs the solver, like it already runs the relayer. After the
  receiver claims into the solver's one-time address, they trust the solver
  to pay out on the destination chain. There is no on-chain refund if it
  does not. Mitigations for testnet: small claim limits (1–500 USDC),
  HMAC-signed quotes the receiver can keep as evidence, and an auditable
  ledger (quote → Sei note commitment → destination tx).
- Later: outside solvers with a bond that gets slashed on non-payment, then
  an escrow design. **Do not market v1 as trustless.**
- Privacy: the Sei side stays private and the sender never learns the
  destination. The destination payout is a normal public USDC transfer, so
  amount plus timing can link the two sides. The solver learns the amount,
  destination chain/address, and timing. It does not learn the sender, and
  the claim-link secret never leaves the receiver's device.

## How it works

1. The app asks for a quote: `POST /quotes { chainId, destinationAddress,
   amount }` (amount in USDC base units, 6 decimals). The solver checks the
   chain is enabled and holds inventory, reserves the payout amount, and
   returns a signed quote with the fee, payout amount, expiry (10 min), and
   a **one-time Batin receiving address** generated for this quote only.
2. The receiver claims the note privately into that address (a normal
   private transfer/claim inside the Sei pool). One-time addresses match
   payment to quote unambiguously even when two claims have the same
   amount, and stop all cross-chain claims piling into one visible solver
   balance.
3. The Sei watcher scans the pool, sees the note arrive at the one-time
   address, verifies token (USDC, pool asset id 2) and exact amount, and
   the payout worker sends USDC on the destination chain.
4. The solver keeps the difference as its fee and later unshields or
   rebalances its Sei-side USDC in bulk.

### One-time addresses

The solver holds one 32-byte seed (`SOLVER_SEED_FILE` / `SOLVER_SEED_HEX`).
Each quote's receiving keys come from the SDK's `invoiceKeys(seed, ref)`,
where `ref` is `"xc-"` plus the first 16 hex chars of the quote id (19
chars; invoice refs cap at 24). The ref is stored on the quote, so after a
restart the watcher re-derives exactly the same keys and address. Addresses
are unlinkable to each other and to the solver's main wallet. Losing the
seed loses every note claimed into a one-time address — back it up like a
wallet seed.

### Sei watcher (`src/seiWatcher.ts`)

- Sync: SDK `PoolEventCache` (incremental, persisted to `SEI_CACHE_PATH`,
  public chain data only) + `scanEvents` trial decryption with each open
  quote's view key. A note is accepted only if its recomputed commitment
  matches the on-chain commitment (that check is inside `scanEvents`).
- The scan cursor and every reported note commitment/nullifier are
  persisted in the ledger (`watcher.cursorBlock`, `watcher.seenCommitments`),
  so restarts neither miss nor double-fire a claim. Notes are marked seen
  only after the solver has acted; the quote state machine is the second
  guard against double payment.
- Amount or token mismatch fails the quote and releases the reservation.
  Zero-amount padding notes and outgoing link notes are ignored.
- Sender reclaim / double claim: the note never arrives and the quote
  expires. No payout. A note that arrives after expiry also does not pay;
  it sits in the one-time address for manual handling.
- RPC outages are logged and retried next poll; the watcher never guesses.
  The pool scan carries no tx hash, so `seiClaim.seiTxHash` is null and the
  note commitment is the audit handle.

### Payout (`src/payout.ts`, `src/evmSigner.ts`)

- `PAYOUT_MODE=evm`: viem wallet client, key from `SOLVER_EVM_KEY_FILE` /
  `SOLVER_EVM_PRIVATE_KEY`. Before signing, the adapter checks the RPC
  reports the expected chain id and the wallet holds enough USDC. The tx
  hash is persisted the moment it is broadcast; receipt polling confirms.
- A quote in `paying`/`paid` is never paid again. An ambiguous outcome
  (timeout, crash mid-payment, signer error after send) parks the quote in
  `paying` with `needsReconciliation: true` instead of retrying blindly.
  On restart, `paying` quotes with a tx hash are reconciled against the
  chain; quotes with no hash stay parked for a human.
- `PAYOUT_MODE=mock`: pretend payouts for demo/tests. Demo mode with real
  payouts is refused outright.

### Quotes, fees, inventory, ledger

- Fee is `max(percentage, minimum)` — default 0.5% with a 0.10 USDC
  minimum, because the solver pays destination gas. Claim limits default to
  1–500 USDC. Quote terms are HMAC-signed with `SOLVER_HMAC_SECRET` and
  re-verified before payout, so a tampered ledger entry cannot redirect
  money.
- Inventory is tracked per chain in the ledger: `available`, `reserved`,
  `paidOut` (base-unit strings). Creating a quote reserves the payout
  amount; expiry or a definite payout failure releases it; only a confirmed
  payout moves it to `paidOut`. A chain is only available when it is
  enabled and holds inventory. `INVENTORY_<chainId>` seeds the ledger once;
  changing it later does not top the ledger up.
- The ledger is a JSON file written atomically (temp file + fsync + rename)
  after every state transition. Single-process only; multi-instance would
  need a real database.

## API

| Route | What |
|---|---|
| `GET /health` | Service status, demo/payout/watcher mode, available chains |
| `GET /chains` | `{ chains: [{ chainId, name, asset, usdcAddress, explorerUrl, enabled, available, inventoryAvailable, inventoryReserved, minClaim, maxClaim, feeBps, feeMin }] }` — amounts are base-unit strings |
| `POST /quotes` | Create a signed quote. Body `{ chainId, destinationAddress, amount }`, amount in USDC base units. Rate limited per IP. Returns `201 { quote }`. |
| `GET /quotes/:id` | `{ quote }` — status `quoted → claim_seen → paying → paid / failed / expired` |
| `POST /quotes/:id/confirm-claim` | **Demo only.** Simulates the Sei note arriving. 403 outside demo mode. |

Quote fields include `id`, `status`, `chainId`, `destinationAddress`,
`amount` (base units claimed on Sei), `fee`, `payoutAmount`, `batinAddress`
(the one-time receiving address), `expiresAt`, `createdAt`, `payoutTxHash`
(null until paid), and `explorerUrl` (destination tx link, null until a
payout tx exists). `amountIn` / `batinReceivingAddress` are kept as aliases
from the prototype.

## Chains (testnet)

| Chain | ID | USDC | Default |
|---|---|---|---|
| Base Sepolia | 84532 | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` | enabled |
| Arbitrum Sepolia | 421614 | `0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d` | disabled until inventory set |
| OP Sepolia | 11155420 | `0x5fd84259d66Cd46123540766Be93DFE6D43130D7` | disabled until inventory set |
| Polygon Amoy | 80002 | `0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582` | disabled until inventory set |
| Ethereum Sepolia | 11155111 | `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238` | disabled until inventory set |

USDC only. Batin's pool holds USDC, not USDT; SEI conversion and USDT
payouts are later paths.

## Run it

Prerequisite: the SDK's dependencies must be installed, because the solver
imports SDK source directly (same pattern as the relayer). Node ≥ 22.18.

```sh
cd packages/sdk && npm ci
cd ../solver && npm ci
npm test && npm run typecheck
```

Demo mode (mock payout, mock watcher, pretend inventory, confirm hook):

```sh
DEMO_MODE=1 npm start
# http://127.0.0.1:8787/health
```

Full testnet flow (Atlantic-2 → Base Sepolia). You need: a solver seed
file, a Base Sepolia payout key holding testnet USDC + gas, and inventory
configured to match what the payout wallet actually holds.

```sh
# one-time: generate a seed and keep it somewhere safe, outside the repo
openssl rand -hex 32 > /path/to/solver-seed && chmod 600 /path/to/solver-seed
# payout key file: hex private key for a Base Sepolia wallet funded with
# testnet USDC (0x036CbD53842c5426634e7929541eC2318f3dCF7e) and gas

SOLVER_HMAC_SECRET=<long-random-string> \
SOLVER_SEED_FILE=/path/to/solver-seed \
SOLVER_EVM_KEY_FILE=/path/to/solver-evm-key \
PAYOUT_MODE=evm SEI_WATCHER=sdk \
INVENTORY_84532=100000000 \
npm start
```

Then: create a quote, claim a private USDC note on Atlantic-2 into the
quote's `batinAddress` for exactly `amount`, and poll `GET /quotes/:id`
until `paid`. See `.env.example` for every variable.

## Remaining steps to a live Atlantic-2 → Base Sepolia payout

1. Fund a Base Sepolia solver wallet with testnet USDC + gas; set
   `INVENTORY_84532` to match (ledger seeds once — delete or edit the
   ledger if it was seeded with pretend numbers).
2. Generate and back up the solver seed; set a real `SOLVER_HMAC_SECRET`.
3. SDK helper + web claim UI: network picker, quote request, claim into
   `batinAddress`, status polling, plain-words fee/trust disclosure.
4. End-to-end testnet run on a phone, timed; watch the ledger for
   `needsReconciliation` parking and practise the manual recovery.
5. Operational basics before anyone else uses it: run behind HTTPS, alert
   on `failed`/`needsReconciliation` quotes and low inventory/gas, back up
   the ledger + seed, and decide the Sei-side rebalance routine (bulk
   unshield so unshields do not match individual claims).
6. Audit. This is unaudited testnet code; nothing here should touch
   mainnet or real funds.
