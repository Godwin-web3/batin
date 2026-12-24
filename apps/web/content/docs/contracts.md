---
title: Contracts and addresses
group: Build
order: 42
description: Live Atlantic-2 addresses, verification status, and the pool's interface.
---

> Sei Atlantic-2 testnet, chain id 1328. Unaudited. Not for production.

| Contract | Address | Verification |
|---|---|---|
| BatinPool | [`0x5c21f349Ce0C2e3156aAc55a094B84789d46F673`](https://testnet.seiscan.io/address/0x5c21f349Ce0C2e3156aAc55a094B84789d46F673) | source in the repo; not yet on Sourcify |
| Groth16Verifier | [`0xabe9158801C1FD7C4D4e550c2A44DB324EBb92Cb`](https://testnet.seiscan.io/address/0xabe9158801C1FD7C4D4e550c2A44DB324EBb92Cb) | source in the repo; not yet on Sourcify |
| PoseidonT3 | [`0x7E2364aF14A317EdCc107ECbC64C6BeD10A62614`](https://testnet.seiscan.io/address/0x7E2364aF14A317EdCc107ECbC64C6BeD10A62614) | Sourcify exact match |
| USDC (Circle, testnet) | [`0x4fCF1784B31630811181f670Aea7A7bEF803eaED`](https://testnet.seiscan.io/address/0x4fCF1784B31630811181f670Aea7A7bEF803eaED) | — |
| BatinNames (legacy Sei, not canonical) | [`0x31d63959a43a2F9d823DCA1DA1B52457a4b1AECF`](https://testnet.seiscan.io/address/0x31d63959a43a2F9d823DCA1DA1B52457a4b1AECF) | source in the repo; not yet on Sourcify |

- Redeployed 24 Dec 2026. Deploy block (start event scans here): 291722173. Pool deploy tx: [`0x1584…7458`](https://testnet.seiscan.io/tx/0x158480566e23119436330460be85ea58ce543ca529445657b95d2b3544a37458).
- Depth-27 multi-asset pool, instant shield, no ASP poster. Assets: native SEI (id 1, gas only in the app) and USDC (id 2). Caps: 100 SEI or 500 USDC per deposit; 10,000 SEI and 25,000 USDC in the pool.
- USDC escrow factory (shield addresses): `0x3a80A5ed68f886A32f1ead4F00D8a80Af4150A9B`.
- The previous depth-20 pool `0xc0a0d2E64cB30aFD4128748A34C767fd5CF1598D` (deploy block 286080094) is exit-only: notes there did not move, it is a separate frozen anonymity set, and the app exits it via Settings → Emergency exit → "Old pool".

## Other depth-27 pools (no ASP)

- Base Sepolia (84532) pool `0xCbdDF68bb92B75e094533de26b0e287b9fB435BF`, redeployed 21 Dec 2026: depth-27 multi-asset pool, deposits shield instantly with no approval service. Assets: USDC and MockUSDG (`0xE7fC362c1389BfbA9c799E312f31F2F746a53361`, a test token); ETH is gas only. The old depth-20 pool `0x8C60C3469BBE0Ef30f8cD4bE892b41fD4aeecB27` is rescue only.
- Robinhood Chain testnet (46630) pool `0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca`, deployed 21 Dec 2026: depth-27 multi-asset pool, instant shield, no ASP. Asset shown in the app: MockUSDG (`0x6A57A748771f2d499E4B499B51075feB382218A2`, a test token — real Paxos USDG is a mainnet gate); ETH is gas only.
- Elysium testnet (99801) pool `0x2E8E84011E50933a7e27dc34d36a3F6353dBE04e`, redeployed 24 Dec 2026 (block 38018803): MockUSDC escrow factory `0xC24E1B0963979b309faaA05F3B28E238E86cab47`. Old depth-20 pool exit-only.
- BNB Chain testnet (97) pool `0xd8048a234ad66586c70Fd71dCAe04049217e2330`, redeployed 24 Dec 2026 (block 150343371): MockUSDC escrow factory `0x8b3fF82D02C976FD1929e91249cF88419BA2120A`. Old depth-20 pool exit-only.
- Celo Sepolia (11142220) pool `0xcDDFf1160357Ae8980364844A2a90bD7e875843c`, redeployed 24 Dec 2026 (block 44837592): depth-27 multi-asset pool, instant shield, no ASP. Assets: native CELO (id 1, gas only in the app; caps 1 / 10 CELO) and real testnet USDC (id 2, `0x01C5C0122039549AD1493B8220cABEdD739BC44E`; caps 500 / 25,000 USDC). Verifier `0xC28D17C4Eb14358E6c3fE7a2e4141d92BB1D8c71`; USDC escrow factory `0xC06160e86f8a48893ae69a298Ad492E5103e8662`. Old depth-20 pool `0x4451f9364AC7CF3f4a1791b6C613F471A969AB45` (block 44304227) is exit-only.
- Stellar remains depth 20 with ASP-approved deposits.
- A superseded first pool, `0x4C10…c24A`, holds 0.15 SEI and 1 USDC of smoke-test change and isn't used.

## Retired pool (until 27 Nov 2026)

The pool before this one, [`0x5cCd205EED235d74f31A3c350Ece94AF11E07E72`](https://testnet.seiscan.io/address/0x5cCd205EED235d74f31A3c350Ece94AF11E07E72) (verifier `0x7dd09F80AF704A475caaDB45cB723C1F944B44F1`, deploy block 284163530), used the 12-input circuit with `aspRoot`. It still exists and still holds whatever was in it. Nothing moved: notes, links and requests made there stay there, and the app no longer shows them.

- **Private balance in the old pool:** withdraw it with `batin-sdk@0.2.0`, which still targets that pool. The site keeps serving its proving files at the old URLs (`/circuit/joinsplit-841ccf89f1fb.wasm`, `/circuit/joinsplit-6138886f088c.zkey`). The relayer only serves the new pool, so you pay that withdrawal's gas yourself.
- **A deposit still waiting for approval there:** the depositor can take it back with `refund(id)` on the old pool, from the same Sei account. No proof is needed.

## Names

BatinNames is a separate contract and the canonical registry is on **Base** (Base Sepolia testnet): [`0xb0b9a375564402ee8e231d87c8c5b0ccec65a96e`](https://sepolia.basescan.org/address/0xb0b9a375564402ee8e231d87c8c5b0ccec65a96e), deploy tx [`0x1085…da89f`](https://sepolia.basescan.org/tx/0x1085123efb9349c4d21ec562e85713e9133af9279b135d08d28653eee7eda89f), block 75730474. One registry for every chain: a name resolves to the same Batin identity whichever chain you pay from, and claiming never needs SEI or registry-chain gas.

A name is 3–16 characters, a letter then letters or digits, and points at one Batin receive address (`ownerPub`, viewing key), bound to a dedicated auth key that alone can move it. The names desk submits claims on Base with its own small-float key; the claim signature binds label, chain id, registry, node, nonce and owner keys, so the desk cannot redirect a name. **First basic name is free in beta.** Short/premium, extra and business names are a paid class, but final pricing is not set yet and private-payment watching is not wired, so paid claims fail closed and no payment is taken. Reserved official names were not seeded on this testnet deployment, so they cannot be claimed and do not resolve. The contract has no owner and no expiry. Live proof: `basedesk1224` claimed on Base Sepolia (tx `0x58d35eb770bc0f813fa28918e5af1d49763a68ae5915d0201ae5069c8cb7b0b9`, 1,190,724 gas) and resolves to the claiming address.

The old Sei registry (`0x31d63959a43a2F9d823DCA1DA1B52457a4b1AECF`) is legacy and is not read for resolution. A tag link is the alternative that is not written on-chain. If the same name is claimed in the Base registry, the registry wins, and the send review shows the resolved address fingerprint before paying.

Records: `deployments/base-sepolia.json` and `deployments/atlantic-2.json`.

## Interface

```solidity
function shield(Proof proof, TxArgs args, ExtData ext) external payable;  // depositor → pending
function approve(uint256[] ids, bytes32[2][] commitments) external;      // ASP poster only
function refund(uint256 id) external;                                      // depositor only, while pending
function transact(Proof proof, TxArgs args, ExtData ext) external;        // transfer, claim, withdrawal
function isKnownRoot(bytes32 root) external view returns (bool);
function nullifierSpent(bytes32) external view returns (bool);
function deposits(uint256) external view returns (bytes32 commitmentsHash, address depositor, uint256 assetId, uint8 state, uint256 amount);
```

Events: `DepositPending`, `DepositApproved`, `DepositRefunded`, `NewCommitment(commitment, leafIndex, encryptedOutput)`, `NewNullifier`, `Unshield`.

Errors include `UnknownRoot`, `NullifierSpent`, `DuplicateNullifier`, `RelayerMismatch`, `InvalidProof`, `NotPending`, `CommitmentsMismatch`, `CapExceeded`, `BadCiphertext`.

## Measured gas (Atlantic-2, 55 gwei)

| Action | Gas | About |
|---|---|---|
| Deposit (`shield`) | ~728k | 0.040 SEI |
| USDC `approve` | ~107k | 0.006 SEI |
| ASP `approve` (one deposit) | ~833k | 0.046 SEI |
| Transfer or claim | ~1.26M | 0.069 SEI |
| Withdrawal | ~1.29M | 0.071 SEI |

Most of the cost is on-chain Poseidon hashing for the tree. Those figures are the **live 12-input pool**. A local rebuild dropped the second membership proof. In Foundry that changes `verifyProof` by about 14k gas and does not change the tree. Inlining the hasher was tried and reverted: the pool would have been 26,878 bytes, over the 24,576 limit. The live numbers above stand until a new pool is deployed.

## Circuit artifacts served by this site

These are the **17 Nov 2026** keys, matching the pool above. The 27 Nov rebuild (11 public inputs, hashes in `packages/circuits/setup/TRANSCRIPT.md`) is **not** served and will not verify against this pool.

| File | SHA-256 |
|---|---|
| `joinsplit.wasm` (3,229,474 B) | `841ccf89f1fb6c11ba32cef35ab14208a98a9470a0904be13dcbacd6ccf27fe3` |
| `joinsplit_final.zkey` (14,763,311 B) | `6138886f088c97ed2c8475799a64462f877446d412a2ae2587eaef88984c0409` |
