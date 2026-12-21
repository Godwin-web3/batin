# @batin/relayer (testnet only)

A minimal relayer/sponsor for Batin on Sei Atlantic-2. **TESTNET ONLY. NOT FOR PRODUCTION.**

## What it does

| Request | Who pays gas | Rule |
|---|---|---|
| Private transfer or claim (`publicAssetId = 0`) | The sponsor (us). Free for the user. | `fee = 0`, `extAmount = 0`, `recipient = 0`, and `ext.relayer` must be this relayer |
| Unshield (`publicAssetId` 1 or 2) | Paid by the user through `fee`, in the unshielded asset | `fee ≥ minUnshieldFee` (0.01 SEI or 0.05 USDC), `ext.relayer` must be this relayer |
| Shield | Never relayed | The depositor submits shields themselves (they own the ragequit) |

Binding `ext.relayer` to our address means a copied proof can only be submitted by us, and changing it breaks the proof (`extDataHash`). That's race case R3.

## Abuse limits (Spec §5, "sponsor abuse")

Anyone can prove a valid zero-value transfer from two dummy inputs. The circuit doesn't forbid this; the extra `in0+in1>0` constraint was deliberately not added at Gate 3. A sponsor that pays for every valid proof can therefore be drained. The relayer limits this off-chain, in this order:

1. **Policy:** checks the kind, chain, pool, relayer binding, ciphertext lengths and duplicate nullifiers. Costs nothing.
2. **Rate limits:**
   - Sponsored transfers: a per-client token bucket (default **5 per hour**, burst 5), plus a **global cap of 200 per day** and a **20 testnet SEI daily gas budget**.
   - Paid unshields: 30 per hour per client.
3. **Chain reads:** both nullifiers must be unspent and the root must be known. This is how double claims (R1/R2/R4) are refused before any gas is spent.
4. **In-flight dedupe:** the same nullifier can't be submitted twice concurrently.
5. **`eth_call` simulation** before sending, so a revert never costs the sponsor gas.

The client key is the TCP peer address. Behind a reverse proxy that must become an authenticated token. IP limits are weak against botnets; that's acceptable for testnet only.

**Before mainnet:** per-account quotas (passkey-attested) and a single authoritative sponsor budget are still required (docs/mainnet-freeze-checklist.md §5). The `in0+in1>0` circuit constraint is built in the depth-27 candidate (preview only, new setup/verifier/pool); deployed depth-20 pools still allow dummy-only spends, so these limits remain load-bearing on testnet.

## What the relayer learns

The relayer sees the IP, timing, the nullifiers and commitments, and (for unshields) the recipient. It can't redirect funds or change outputs. It can censor or delay. Clients can always self-submit instead.

## Testnet ASP poster

`approvePending()` approves every pending deposit (Spec §7.2, "on testnet an approval script approves everything"). Set `ASP=1` to run it every 30 s. The key must be the pool's ASP poster, which on testnet is the deployer.

## Run

```sh
RELAYER_KEY_FILE=/path/to/testnet.key PORT=8787 ASP=1 npm start   # binds 127.0.0.1 only
npm test
```

The key is read from the file and never logged.
