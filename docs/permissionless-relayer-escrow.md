# Permissionless relayer + escrow shield (testnet, 2026-12-18)

Godwin's call: no required operator. Anyone may help for a fee; nobody can
redirect funds; Batin's own relayer/sweeper is optional convenience.

## Escrow shield address (receive from any wallet/exchange)

> **Paused on EVM chains — do not use the deployed factories below.** Every
> escrow derived from them (standing slot 0, fresh, and rotated slots alike)
> carries the vulnerable sweep/refund fee-drain code
> (docs/escrow-drain-audit-fix.md): part of a payment can be drained as
> sweeper fees before it becomes private. The app no longer publishes,
> copies, or shares old EVM shield addresses, and nobody should send to a
> saved/shared old address. Rotating to another old slot does not help.
> The sweep/refund behaviour described in this section is the **fixed**
> design on branch `fix/escrow-drain-audit`; it is **not deployed** on the
> factories in the table. Those addresses are kept only so the retired
> factories can be identified. Rotation that counts: once fixed factories
> are deployed and the SDK/app/solver are updated, re-derive and share the
> new addresses and tell old payers to stop using the old ones. Until then
> use the backup address (app open), a payment request, or a `batin1`
> address. Stellar has no CREATE2 escrow and is unaffected.

- Per receiver and slot, a CREATE2 escrow contract
  (`packages/contracts/src/EscrowShield.sol`). The address is derived
  client-side from `(factory, pool, usdc, poseidon5, ownerPub, slot)` —
  zero server calls, works offline, funds can arrive before deployment.
  Slot 0 is the standing address; higher slots are rotating/fresh.
- Anyone can call `sweep(proof, args, ext, blinding, fee)` (payable:
  `msg.value` is the pool leaf fee, forwarded). The escrow checks on-chain
  that output commitment 0 equals
  `Poseidon(TAG_COMMITMENT, 2, netAmount, ownerPub, blinding)`, so the
  shielded note can only ever belong to the receiver. The sweeper's `fee`
  (capped on-chain at 2% of gross and 1 USDC) is reserved in the escrow
  and claimable via `claimFee(depositId)` only after the pool approves
  the deposit — paying it at sweep time allowed a sweep/refund drain
  (docs/escrow-drain-audit-fix.md).
- `refund(depositId)` is permissionless after a 7-day timelock: if the ASP
  never approves, funds return gross to the escrow (fee forfeited) for a
  re-sweep. This is also the receiver recovery path; there is no EVM
  payout address bound to an escrow.
- Limits: USDC/MockUSDC only; wrong-token sends are not rescuable in v1;
  the pool ASP poster must still approve pending deposits (delay-only,
  cannot steal; plural ASP + ragequit is the mainnet step). Stellar has no
  CREATE2 escrow yet — its shield address remains operator-swept testnet.

Retired factories — vulnerable code, do not derive, share, or send to
addresses from them (Poseidon5 = circomlib generated contract):

| Chain | EscrowShieldFactory | Poseidon5 |
|---|---|---|
| Sei Atlantic-2 | `0x5fd3ef1d3ba08ead04c2b1b8ed330d0d4cc740fb` | `0xd87c6a7530d172f84053fd8e78be031523c3749b` |
| Base Sepolia | `0x7831446973ee1b2cac98350aa84a0fd3f9e0d912` | `0xd35e3ca3766cf55c67e1324868d4408d1ed706c0` |
| Elysium testnet | `0xac9307943e9a873cc76a963f3fea8c1185c73e5d` | `0x7a19d4b82bd07d778dccffbecdd2ebb7106f955b` |
| BNB testnet | `0xd6fcd7ecd8b59039746d7c2c2e8168ba07577f0f` | `0x2ef273470de68ca8642112b82c61e61dbf8eccf4` |
| Celo Sepolia | `0xfa9fb7bc847068e5edf177152a6c7c51c1c1ed5a` | `0xbca5205e087f3e7187a13e9c38ae8cf9faafa47f` |

Historical proof (Base Sepolia, fresh non-Batin sweeper/relayer key;
pre-dates the drain fix, do not reuse that escrow):
client-derived escrow matched factory view; plain transfer in; sweeper
deployed escrow `0x823557e5…`, swept `0xef5c6e02…` earning the capped fee,
receiver private balance verified by scan, then the same fresh key relayed
the unshield `0x063b8054…` for a proof-bound fee. Script:
`packages/e2e/scripts/escrow-shield-proof.ts`; deploy:
`packages/e2e/scripts/deploy-escrow-shield.ts`.

## Permissionless relayer (send / withdraw / claim)

- The pool already binds `fee` as a public signal and `recipient` +
  `relayer` in `extDataHash`; the contract requires `msg.sender == relayer`
  and pays the fee to that relayer in the unshielded asset. A relayer can
  only submit or refuse — never redirect, never change amount/fee.
- Anyone can run a relayer: `packages/relayer` is the open implementation
  (policy checks, rate limits, simulation before submit). Bootstrap is
  Batin's relayer; wallets/merchants can run their own; the fee premium
  makes third-party relaying profitable as volume grows.
- Exact-amount toggle (Privacy Pools style, SDK `unshieldAmounts` + app
  review screen): "exact" = recipient receives the typed amount, fee on top
  from balance; "deducted" = typed amount leaves in total, recipient
  receives amount − fee. Shown exactly before confirm.
- Self-submit fallback always exists (user pays gas from a public address;
  that links the address, so the app warns). Sponsor lane (Batin pays gas,
  fee 0) remains testnet onboarding convenience on Base/Elysium/BNB/Celo,
  capped, never required for funds safety.
- Private transfers currently carry `fee = 0` in-pool (sponsored or
  self-submit); a fee-note for private transfers needs the next circuit
  version. Unshield/withdraw fees are fully permissionless today.

## What still has an operator (honest)

ASP approval of pending deposits, Stellar shield sweeping, cross-chain
solver inventory lanes, and the event archive mirror. Each is delay/
convenience trust, not custody of shielded notes; migration order is in
the trustless architecture note. Testnet only, unaudited, not for real
funds.
