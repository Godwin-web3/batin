# @batin/solver — cross-chain claim solver

Claim a private USDC payment received on Sei as USDC on another chain —
Base Sepolia first, then other popular testnets. Solver model: the receiver
claims the note privately into the solver's one-time Batin address on Sei,
the solver sees the note land, and pays USDC to the receiver's chosen
address on the destination chain, keeping a small fee. No circuit or
contract change: the solver is the one crossing chains, not the proof.

**Status: testnet only (Sei Atlantic-2 → destination testnets), unaudited,
not for real funds.** Public payout mode is live-proven on testnet, and so is
private Base claiming via CCTP and private Stellar claiming (below; proof txs in
`deployments/base-sepolia.json` and `deployments/stellar-testnet.json`).
Web/SDK wiring is live on preview; production batin.online runs public payout
+ passkey backup only until private claiming is approved for production.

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

### Private Base claiming via CCTP (`src/cctp.ts`, mode `"private-base"`)

`POST /quotes { chainId: 84532, amount, mode: "private-base", batinAddress }`
quotes a claim into a **private Batin balance on Base Sepolia** — the receiver
needs no Base wallet and there is no public payout address. The fee is the
actual Circle Forwarding Service cost from a signed-quote request (Circle
simulates the wrapper shield to price it; ~0.057 USDC observed), capped by
`CCTP_FEE_CAP_USDC` (default 0.50). No percentage fee, no inventory reserved:
the payout comes from the claim itself.

After the Sei claim lands, the solver unshields the one-time note to its EVM
address (solver-signed, so it needs a SEI gas float; if SEI is low it falls
back to the Batin relayer, whose 0.05 USDC minimum unshield fee must be
covered by a solver USDC top-up), proves a Base-pool shield to the receiver's
batin1 address (SDK `planShieldTo`, snarkjs over the hash-pinned circuit
files), and burns on Sei via `depositForBurnWithHookAndFees` paying the
forwarding fee upfront in USDC. `mintRecipient` and `destinationCaller` are
the `CctpShieldWrapper` contract; the hook data is a `cctp-forward` frame plus
a `batin-shield` frame carrying the shield proof. Circle forwards
`wrapper.execute(message, attestation)`, which mints and shields atomically;
the solver then ASP-approves the pending deposit. Quote `cctp` state persists
every stage/tx hash, so restarts resume without re-burning.

Recovery: if forwarding fails or times out after attestation, the solver
self-relays `wrapper.execute` itself (mint+shield stays atomic; it only pays
Base gas and never holds the funds). If the shield is skipped/fails inside
the wrapper, funds sit in the wrapper for owner rescue + manual re-issue and
the quote parks for reconciliation. Trust is unchanged from v1 for the Sei
leg: the solver is trusted to unshield and burn correctly. Enable with
`PRIVATE_BASE=1` (needs `SEI_WATCHER=sdk`, `PAYOUT_MODE=evm`, SEI gas on the
solver wallet for the unshield + burn — the burn alone used ~1.15M gas on
Atlantic-2 — and Base ETH for ASP approval/self-relay).

Phase 3 (web/SDK): the SDK client speaks private-base quotes
(`createPrivateBaseQuote`, CCTP stage parsing, `claimLinkPrivateBaseViaSolver`)
and the web claim screen offers Sei / private Base / public address. The
wallet syncs the Base pool with the same seed (200-block log chunks) and shows
a private Base balance. Base is a full origin pool: sending from it needs no
Base ETH. `GET /base-relay/info` + `POST /base-relay/transact` sponsor
submission of a fee-0 USDC proof naming the solver as relayer — private sends
(`extAmount == 0`: transfer / claim-link creation / claim, zero-address
recipient) and unshields (`extAmount < 0`, non-zero recipient), simulated
first and rate limited; recipient and amount are bound in the proof. Shields
(`extAmount > 0`) are never sponsored. `POST /base-relay/approve
{id, commitments}` ASP-approves a pending Base deposit (idempotent:
already-approved returns `{hash: null, alreadyApproved: true}`); `/health`
reports `baseSendAvailable` when the relay is on. Self-submit with your own
Base ETH is the future trustless path.

The same relay class serves the Elysium testnet pool (chain 99801, pool
`0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca`, ASP poster = solver wallet)
under `/elysium-relay/info|transact|approve`, only when `ELYSIUM_RELAY=1`
(optional `ELYSIUM_RPC_URL`, default
`https://testnet-rpc.elysium.kinetiq.xyz`); otherwise those routes answer
503 and nothing else changes. The same relay class also serves the BNB
Chain testnet pool (chain 97, same pool address as Elysium, different
chain) under `/bnb-relay/info|transact|approve|gas`, only when
`BNB_RELAY=1` (optional `BNB_RPC_URL`, default publicnode — official
dataseed rejects wide `eth_getLogs`). `PRIVATE_BNB=1` enables
`private-bnb` quotes: a Sei USDC link claimed privately on BNB from
solver MockUSDC inventory, fee 0, trust disclosed (CCTP does not serve
BNB Chain; no on-chain refund).

The same relay class also serves the Robinhood Chain testnet pool (chain
46630, gen-3 pool `0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca`, instant
shield, no ASP poster) under `/robinhood-relay/info|transact|approve|gas`,
only when `ROBINHOOD_RELAY=1` (optional `ROBINHOOD_RPC_URL`, default
`https://rpc.testnet.chain.robinhood.com`); otherwise 503. Its dollar
asset is MockUSDG (asset id 3,
`0x6A57A748771f2d499E4B499B51075feB382218A2`), so `info` advertises
`publicAssetId: 3`, the gas drip gates on MockUSDG balance, and `approve`
answers `{instantShield: true, aspRequired: false}` instead of approving.
The shield-address watcher sweeps the Robinhood MockUSDG escrow
(`robinhood:3`) through the generic per-asset escrow registry.

Gas floats (checked 2026-12-15): one private claim burns ~0.10 SEI of solver
gas in total (unshield ~0.035, approve, burn ~1.146M gas). The Batin sponsor
drip tops the solver to ~0.064 SEI once a day when it holds >= 0.5 USDC, so
keep a solver Sei USDC float >= 0.05 (relayer-unshield fallback) and a
pre-approved TokenMessengerWithFees allowance; the burn then fits the drip.
Base ETH float covers ASP approval, self-relay and withdrawal sponsorship.

Live-proven end to end on testnet 2026-12-15 (Circle forwarding, not
self-relay): burn `0x8834b4331f6619315f8ea8d4614c0afb48ad7cbe704322b8f7317d29d9c81e1a`
on Sei, forward+shield `0x4cc789d57e6cfed43397e6cdc36705cfe03f40be4b23a4fe1ba4c344dbd8134a`
on Base Sepolia ~15 s later, ASP approval, receiver private balance verified
by scan and 0.5 USDC withdrawn. Full tx chain in
`deployments/base-sepolia.json`; script `packages/e2e/scripts/private-base-claim.ts`.

### Private Stellar claiming via CCTP (`src/privateStellar.ts`, mode `"private-stellar"`)

`POST /quotes { amount, mode: "private-stellar", batinAddress }` (chainId 0)
quotes a claim into a **private Batin balance on Stellar testnet** — the
receiver needs no Stellar wallet or XLM and there is no public payout
address. The fee is the live Iris CCTP fee (Sei domain 16 -> Stellar domain
27, `minimumFee` bps at finality 1000, ceil) plus `STELLAR_SERVICE_FEE_USDC`
(default 0), capped by `CCTP_FEE_CAP_USDC` (default 0.50). No percentage
fee, no inventory reserved: the payout comes from the claim itself.
`payoutAmount` is 6-decimal USDC; `payoutAmount7 = payoutAmount * 10` is the
exact 7-decimal Stellar pool amount. Limits default to 0.1–100 USDC (100 =
pool max deposit). Quotes are HMAC-signed (stellar terms included),
`Idempotency-Key` replay returns the same quote (different parameters =
409), and every quote carries the plain-words `trustDisclosure` the UI must
show before confirming. `GET /health` and `GET /chains` report
`privateStellarAvailable` + a `stellar` descriptor (pool, relayer, ASP
poster, limits, disclosure). **Off by default: `PRIVATE_STELLAR=1`.**

Claim intake is watcher-driven, exactly like private-Base: the receiver
claims the Sei link into the quote's one-time solver address, the Sei
watcher fires `claim_seen`, and the executor runs unshield (Sei) -> burn
(`depositForBurnWithHook`, mintRecipient = destinationCaller =
CctpForwarder, hook = relayer strkey + commitment0, `maxFee` = quoted CCTP
fee exactly) -> Iris attestation -> message verification against the signed
quote (domains, forwarder pins, amount, maxFee, hook recipient +
commitment, mint >= payout) -> `mint_and_forward` to the relayer ->
`cctp_shield` (PENDING deposit, note encrypted to the receiver, self-checked)
-> ASP approve. The note (commitment0/1) is fixed at quote time and
commitment0 rides in the CCTP hook, so the attested message binds the burn
to that exact note. Note blindings derive deterministically from the solver
seed + quote id, so the ledger (written 0600) holds no secrets.

Trust, honestly: **not trustless.** Between mint and shield the USDC sits in
the relayer's Stellar account and the pool does not verify the Circle
attestation on-chain (`cctp_shield` is relayer-gated, no proof). There is no
on-chain refund if the relayer stalls; mitigations are the signed quote,
small limits, stage-persisted ledger, and reconciliation parking instead of
blind retries. Circle + relayer see amount and timing; the shielded note
hides the receiver. The relayer and ASP poster are **separate Stellar
keys/accounts** (`STELLAR_RELAYER_*` vs `STELLAR_ASP_*`, env value or 0600
key file outside the repo; same account for both refuses to start, as do
group/world-readable key files). Enablement also needs `SEI_WATCHER=sdk` +
`PAYOUT_MODE=evm`, SEI gas for unshield + burn, and XLM on both Stellar
accounts (the relayer's USDC trustline is created on first mint if missing).

Recovery: `quote.stellar` persists stage/txs/intent before and after every
external tx. Attestation timeout parks resumable and `recover()` resumes
without re-burning. A crash with an intent marker but no tx hash at
burn/mint/shield stays parked in `needsReconciliation` for a human (a blind
`cctp_shield` retry could double-deposit); ASP approval is idempotent via
`deposit_state`. Proven live on testnet by the phase-2 spike route (0.5
USDC, fee 0: burn `0xe435429e…`, mint `c5ddea53…`, shield `16072435…`,
approve `18db3567…`, receiver note exact) — that proof used one test
account for relayer+ASP; the separate-key wiring here is unit-tested with
mock adapters and still needs a live run with split keys before preview.

### Payout (`src/payout.ts`, `src/evmSigner.ts`)

- `PAYOUT_MODE=evm`: viem wallet client, key from `SOLVER_PAYOUT_KEY_FILE` (legacy `SOLVER_EVM_*` fallback during migration; see `docs/solver-key-separation.md`). Before signing, the adapter checks the RPC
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
| `POST /quotes` | Create a signed quote. Body `{ chainId, destinationAddress, amount }`, amount in USDC base units; private modes `{ mode: "private-base" \| "private-stellar", batinAddress, amount }` (Stellar: chainId 0). `Idempotency-Key` header supported. Rate limited per IP. Returns `201 { quote }`. |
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
SOLVER_PAYOUT_KEY_FILE=/path/to/payout.key \
SOLVER_SWEEPER_KEY_FILE=/path/to/sweeper.key \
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

## ASP approval for solver-posted pools (`src/aspApprove.ts`)

Phase 1 of private Base claiming deployed a Batin pool on Base Sepolia
(`deployments/base-sepolia.json`); its ASP poster is the solver wallet. On Sei,
approval is triggered over HTTP (`POST /api/asp/v1/approve` in the web app,
which checks the pending deposit and calls `BatinPool.approve`). For Base (and
Elysium, when enabled) the solver process exposes the same flow itself:
`POST /base-relay/approve` / `POST /elysium-relay/approve` with
`{id: "<numeric string>", commitments: ["0x<64 hex>", "0x<64 hex>"]}`,
returning `{hash, alreadyApproved, id}` (`hash: null, alreadyApproved: true`
on retry of an approved deposit). Underneath, `approveDeposits({pool,
privateKey, items, chain, chainId})` generalizes the original
`approveBaseSepoliaDeposits({ pool, privateKey, items })` (still exported,
pinned to 84532, used by the CCTP executor). It refuses RPCs reporting any
other chain, verifies the signer is the pool's ASP poster, and applies the
same gate as the web route (deposit PENDING + commitments hash match) before
sending one `approve` tx; the contract re-checks everything. The key is
passed in by the caller and never logged or committed. Proven live by
`packages/e2e/scripts/base-sepolia-smoke.ts`
(shield → approve → scan → unshield, all mined txs).
