# Batin architecture, trust, and privacy limits

Testnet only, unaudited, single-party trusted setup. This page is the honest
version; marketing copy must not contradict it.

## Shape

- One shielded pool per chain (Sei, Base, Stellar, Elysium, BNB, Celo, Robinhood testnets). Each pool
  is a separate anonymity set; notes do not move between pools, value does.
- Join-split notes, Poseidon Merkle tree (depth 27 on all six EVM testnet pools;
  Stellar remains depth 20; see docs/depth27-antispam.md), Groth16 proofs generated
  on the user's device. Same seed/keys/`batin1…` address across EVM and Stellar.
- Claim links are bearer cash: secret in the URL fragment, payload binds chain,
  pool, token, amount. Anyone with the link can claim until a claim proof lands;
  sender reclaim and double-claim races resolve by nullifier, first included wins.
- EVM deposits shield instantly with no ASP. On Stellar and old exit-only pools,
  the ASP approves deposits before they become spendable; pending deposits can
  ragequit-refund. Relayer/sponsor pays gas for private ops.
- Shield address: per-user receiving address per chain (permissionless
  CREATE2 escrow on the EVM chains, operator account on Stellar testnet;
  see docs/permissionless-relayer-escrow.md). **EVM shield addresses are
  paused**: the deployed escrows are vulnerable to a sweep/refund fee drain,
  so the app does not publish old standing/fresh/rotated addresses and they
  must not be reused; rotating within the old factories does not help. The
  fixed escrow is not deployed yet. Stellar's operator-swept address still
  works. Fallback public deposit address shields while the app is open and
  is the EVM plain-send path meanwhile, alongside payment requests.
- Payment requests: QR/link (amount/purpose/reference/expiry, no secret, no
  money). Payer pays privately from Batin, or connects an injected wallet and
  pays public USDC against a Batin-proven receiver note (proof binds
  chain/token/amount/receiver; payer approves and submits), or plain-sends
  to the backup address (shield addresses live on Base/Stellar/Robinhood, paused on Sei/Elysium/BNB/Celo pending new pools; Stellar shield address
  still works). WalletConnect deferred.
- Address validation: strict per-chain format + checksum (EIP-55, Stellar
  StrKey), exact length, zero-address and cross-format rejection, QR/paste
  URI parsing, blocked before proving/sending with a plain error.
- Activity: encrypted cross-device sync (ciphertext only); chain deposits
  backfilled into the feed on every sync, deduped by deposit marker,
  including shield-address sweeps credited while the receiver was away.
  Stellar deposits are not chain-backfilled yet.
- Stellar event archive: bounded-window `getEvents` fetchers page cursor
  TOID to the tip (archive and wallet); archive rebuilt with root integrity
  checks, daily extend cron refreshes it ahead of ~7-day RPC retention.
- Cross-chain routes:
  - Public payout (solver inventory): Sei note → solver one-time address →
    public USDC on destination. Fee max(0.5%, 0.10 USDC).
  - Private claiming (CCTP): unshield → CCTP burn with hook → mint+shield into
    destination pool via `CctpShieldWrapper` (Base) or `cctp_shield` (Stellar).
    Near-zero fee (Circle forwarding ~$0.05 into Base; Sei→Stellar fee 0 observed).

## Trust, stated plainly

- **Solver/relayer/ASP are Batin-operated in v1.** After a receiver claims into
  a solver one-time address, they trust the solver to complete the destination
  leg. Signed quotes are evidence, not a guarantee. No on-chain refund exists
  yet. Do not call v1 trustless.
- **Trusted setup is single-party.** The setup operator could forge proofs.
  Testnet only until a ceremony + audit.
- **Stellar pool roles are immutable** (`asp_poster = cctp_relayer = operator`);
  true key separation needs a pool redeploy.
- **Wrapper owner** (solver wallet) can rescue stuck mints to itself; it cannot
  change the source-domain allowlist (fixed at construction, no setter).
- **Passkey backup server** stores only a PRF-sealed blob it cannot read; write
  auth is PRF-derived. Passkeys are hostname-bound: a backup made on one
  hostname restores only there.
- **Solver hosting today** is a VM behind a rotating tunnel (~35–50 min, 1–2 min
  safe "couldn't be reached" gaps; links are never silently spent). Stable
  hosting is a private-beta gate.

## Privacy limits

- Shield/unshield amounts and timing are public on each chain; commitments hide
  the receiver, not the amount moving. Cross-chain amount+timing can link sides.
- Solver/Circle see amount, destination chain/address, timing — not the sender,
  not the claim-link secret (it never leaves the receiver's device).
- Anonymity sets are tiny on testnet. Privacy claims scale with real usage.
- QR cash (in progress) is a bearer instrument: first claim wins, treat printed
  notes like cash, small denominations + expiry + reclaim mitigate loss.

## Mainnet gates

Audit, trusted-setup ceremony, stable solver hosting, ASP/relayer separation,
Stellar rent keeper + durable event archive, inventory/ledger reconciliation,
legal/compliance review, local-currency off-ramp partners (KYC at cash-out).
The binary gate list, migration triggers, leaf-fee/sponsor limits, incident
rules and open decisions are in docs/mainnet-freeze-checklist.md (status:
NO-GO; no audit or ceremony has started), with docs/threat-model.md,
docs/trusted-setup-ceremony-plan.md and docs/audit-scope.md.
Stablecoin-agnostic: one pool per (chain, asset), USDC default, USDG/cNGN possible (docs/stablecoin-agnostic.md). Relay does not support Sei; CCTP covers Sei routes, Relay is a later
option for pool-to-pool routes on Relay-supported chains, delivering into shield
wrappers so value lands private.
