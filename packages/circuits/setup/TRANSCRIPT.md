# Join-split trusted setup transcript: HACKATHON / TESTNET-ONLY

**NOT FOR PRODUCTION.** One party ran both phases. Whoever ran it could, in principle, have kept the toxic waste and could forge proofs. Mainnet requires the public multi-party ceremony in Spec v2.1 section 11.

There are two setups. The **live Atlantic-2 pool still verifies the 17 Nov 2026 keys** (12 public inputs). The **27 Nov 2026 rebuild** is the circuit with `aspRoot` removed (11 public inputs). It is not deployed, and the web app does not serve it. A proof from the new key fails on the live pool.

## 21 Dec 2026 — depth-27 candidate with shield-dummy-only rule (Dave finding 4)

Branch `fix/dave-circuit-shield-dummy`. Not deployed; the web app does not
serve these artifacts to the wallet (bench page only). Supersedes the
outputCount setup below: `extAmount > 0 ⇒ sumIns = 0` in-circuit, so a
shield cannot also burn a real note.

| Step | Detail |
|---|---|
| Tools | circom 2.1.9, snarkjs 0.7.4 (pinned in package.json) |
| Circuit | `circuits/main_joinsplit.circom`, `JoinSplit(27)`, 16,006 constraints (+4), 12 public inputs (incl. `outputCount`) |
| Circuit hash | `75fed195 8f8d4415 57d3b8a4 c76b25ee 9a2c2ace 70412554 f1cb25f8 be4d9014 c0162cd9 bfa20d7f cc2f0d74 55bfad8e 6909b69e 925e7170 58cdbf99 785eb411` |
| Phase 1 | Reused the depth-27 setup's verified `pot15_final.ptau` (sha256 `91630efc116e376fe4f10345b0fe9051f99fd1f8c8fc3af78b1b4645d7108564`; phase 1 is circuit-independent; single-party testnet ptau, see depth-27 phase). No ptau is committed to git; it lives in the depth-27 worktree's `setup/work/`. |
| Phase 2 | `groth16 setup`, 1 contribution (urandom entropy), then the fixed public beacon `0102…1e1f` with 2^10 iterations. `zkey verify` passed 21 Dec 2026 (`ZKey Ok`). |
| Reproduce | `bash setup/run-setup.sh` with circom 2.1.9 on PATH (reuses an existing verified `setup/work/pot15_final.ptau` if present). This produces *different* keys, so the verifier must be regenerated with them. The wasm/zkey are committed as real binaries in `build/`; legacy depth-20 binaries live in `legacy-depth20/`. |

Artifacts (sha256):

| File | bytes | sha256 |
|---|---|---|
| `build/joinsplit_final.zkey` | 10,590,769 | `150be03d53c9420ad632aaf8bf251d7bfc8f9b68bf6e72329d88ea8660a7faab` |
| `build/verification_key.json` | 4,939 | `54581e81aa38fc5da768fc68953e5cc14d784205dbce75aeff5f58afd52efc9b` |
| `build/main_joinsplit_js/main_joinsplit.wasm` | 3,203,865 | `7c26260c970cf3f33cfdf66965ce172d0741ac68d779d6d24a8af7df1e387618` |
| `build/main_joinsplit.r1cs` (not committed) | 8,294,524 | `41047af8ef0c294be55f3b5ab3e1905b8e4b7320bcfcce49e295c1e4d5d5a880` |

Phase-2 contribution #1 (single party, NOT FOR PRODUCTION):
`0e1c04d3 b5027ab3 ae5339a1 18856e9c b001ae1e 75d4b162 ad422893 c0f6ed73 3d700998 0d0a0cc8 1eaab35b e386f4fa 56472d12 fcdbf58c 60c2964b 224a6a7f`

Phase-2 contribution #2, beacon `0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f`, 2^10 iterations, name `batin phase2 beacon (testnet only)`:
`42aae24b 067f763e 4abaa3da f707c011 86b8a56d 98e4254d 0340a271 f0d932f3 6227890b d828eb88 0f44b7dc 9920a44f 78b0b5ee a9475ec2 9fba2bc2 ba739a83`

`packages/contracts/src/JoinSplitVerifier.sol` was exported from this zkey (`nPublic` 12).

## 21 Dec 2026 — depth-27 candidate with outputCount (emergency exit + variable insertion)

Preview branch `feat/emergency-exit-variable-insertion`. Not deployed; the
web app does not serve these artifacts to the wallet (bench page only).

| Step | Detail |
|---|---|
| Tools | circom 2.1.9, snarkjs 0.7.4 (pinned in package.json) |
| Circuit | `circuits/main_joinsplit.circom`, `JoinSplit(27)`, 16,002 constraints, 12 public inputs (incl. `outputCount`) |
| Circuit hash | `37849649 8c4db6af 5ec9389a 0dbee91a 1188f737 12584c08 48bc2337 bd11e5bb 156488c6 4c5936b2 33c9a39e 3d6542c4 e2fe76e4 eb4252fd ba093d4f 87bbed1e` |
| Phase 1 | Reused the depth-27 setup's verified `pot15_final.ptau` (phase 1 is circuit-independent; single-party testnet ptau, see depth-27 phase). `run-setup.sh` now reuses an existing verified ptau and says so. |
| Phase 2 | `groth16 setup`, 1 contribution (urandom entropy), then the fixed public beacon `0102…1e1f` with 2^10 iterations. `zkey verify` passed 21 Dec 2026 (`ZKey Ok`). |
| Reproduce | `bash setup/run-setup.sh`. This produces *different* keys, so the verifier must be regenerated with them. |

Artifacts (sha256):

| File | bytes | sha256 |
|---|---|---|
| `build/joinsplit_final.zkey` | 10,585,101 | `e6067420773740849226882e576b3fcd3af6435f8225c1e0cd7bb7b5b99ca647` |
| `build/verification_key.json` | 4,936 | `aa638d289861eca5c8be7f79e86197f83c16e5dc65ac79dd3caba076c2ec462a` |
| `build/main_joinsplit_js/main_joinsplit.wasm` | 3,203,587 | `02029451a15785ad26600e5d46a7be96d28c519c774893b2849844966bd0210e` |
| `build/main_joinsplit.r1cs` | 8,290,492 | `44b94787bc631e5495b2a4ba545a08cf2435c49c07f96c3d89c267999711759c` |

Phase-2 contribution #1 (single party, NOT FOR PRODUCTION):
`dcbc1af1 2955a78b afa63e6e 540e6acf e8b78969 7a427cb0 3d08c4bb 59ab9d0e e1c07808 9b9f1edf fd73a60f 439a7542 2a9ecafa ee696273 6c1759d0 d808afae`

Phase-2 contribution #2, beacon `0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f`, 2^10 iterations, name `batin phase2 beacon (testnet only)`:
`abea4d78 c04d0ef8 03d4c096 8927e2d9 48bc393b 3d9a9302 f44a5231 0b26bb41 7fd5eee5 eaacf65a 76549a01 ae0ae074 a2bed406 610dfee4 053435c2 432d6d3d`

`packages/contracts/src/JoinSplitVerifier.sol` was exported from this zkey (`nPublic` 12).

## 27 Nov 2026 — current local artifacts (`aspRoot` dropped)

| Step | Detail |
|---|---|
| Tools | circom 2.1.9, snarkjs 0.7.4 (pinned in package.json) |
| Circuit | `circuits/main_joinsplit.circom`, `JoinSplit(20)`, 12,606 constraints, 11 public inputs |
| Circuit hash | `866d69fd 76e37e1c a69585da aa6e60ed 9a7f4dce 902855a5 98490f98 44d162ba f456ee83 d2faf64a 1ecccb2d eee12c32 a28e5d2b 1292055e 836743c2 41321383` |
| Phase 1 | Local `powersoftau new bn128 15`, 1 contribution (entropy from /dev/urandom, never stored), then a fixed public beacon `0102…1e1f` with 2^10 iterations, then `prepare phase2`. |
| Phase 2 | `groth16 setup`, 1 contribution (urandom entropy), then the same beacon with 2^10 iterations. `zkey verify` passed 27 Nov 2026 (`ZKey Ok`). |
| Reproduce | `bash setup/run-setup.sh`. This produces *different* keys, so the verifier must be regenerated with them. |

Artifacts (sha256), not what the site serves:

| File | bytes | sha256 |
|---|---|---|
| `build/joinsplit_final.zkey` | 8,896,725 | `a1a6e0bc0bea479075095c831d6eb08c01f0f7477ca14a2e0df55c1448f74d4a` |
| `build/verification_key.json` | 4,759 | `90baed00289af0969c8db73fab6f2e0ccd82e0bbc2ddc6da83889aca2df53724` |
| `build/main_joinsplit_js/main_joinsplit.wasm` | 3,189,296 | `e6b020ae70bc3a12c5ec70653ef1f08f43b9d441d263fd39203d75d3c8770ee4` |
| `build/main_joinsplit.r1cs` | 6,680,640 | `735118dad92c72350971e1cda5b597d50f7fd7282ad98f7e93ff2e7c3c832d96` |

Phase-2 contribution #1 (single party, NOT FOR PRODUCTION):
`d2377f59 e5f62c27 68bab78f b2c48b90 02227c5d bd7dd55f 0f864841 11ef07a4 d4fae9f7 2e7d3617 8f0d1b80 30548cd8 762bd2a8 e6638090 38fd3864 b47ec168`

Phase-2 contribution #2, beacon `0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f`, 2^10 iterations, name `batin phase2 beacon (testnet only)`:
`25942b81 f393f828 a2b6621a 9d3511b8 0ccdf7ee e939b62f f144b36f 36581ed7 a600debe 1c881182 c4aeb706 6c777a07 3db35202 49733b60 e8784a8e 8bbaca7c`

`packages/contracts/src/JoinSplitVerifier.sol` was exported from this zkey (`nPublic` 11). The ptau files and intermediate zkeys stay in `setup/work/` (gitignored).

## 17 Nov 2026 — keys the live pool still uses

22,292 constraints, 12 public inputs. Still the artifacts at `apps/web/public/circuit/` and in [contracts.md](../../../apps/web/content/docs/contracts.md). Do not replace them until a new pool is deployed.

| File | sha256 |
|---|---|
| `joinsplit_final.zkey` (14,763,311 B) | `6138886f088c97ed2c8475799a64462f877446d412a2ae2587eaef88984c0409` |
| `verification_key.json` | `fe5ea5a8b60e33421caa42f50e4688f4d7d183abf0f4a7517eca4a44874ca0a4` |
| `main_joinsplit.wasm` (3,229,474 B) | `841ccf89f1fb6c11ba32cef35ab14208a98a9470a0904be13dcbacd6ccf27fe3` |
| `main_joinsplit.r1cs` | `03c5e9d594f6f5f6e006c3b1ce238a7454f44db76d2a5a9aee6131a84cf26415` |

That phase-2 contribution hash was
`17c3c1db 08ae96d5 d3e73a9c c913745e ccd663fb f79387d3 7e2df41c 651a43b4 0666d914 43a4f4fe a69c1d6d 91fc6fbe 13a6ff72 0c523851 5819d14a adef5a77`.
The zkey was overwritten by the rebuild above, so this hash cannot be re-checked from `build/`.
