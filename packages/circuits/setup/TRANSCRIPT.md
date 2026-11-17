# Join-split trusted setup transcript: HACKATHON / TESTNET-ONLY

**NOT FOR PRODUCTION.** One party (the build agent on Godwin's box) ran both phases on 17 Nov 2026 (WAT). Whoever ran it could, in principle, have kept the toxic waste and could forge proofs. Mainnet requires the public multi-party ceremony in Spec v2.1 section 11.

| Step | Detail |
|---|---|
| Tools | circom 2.1.9, snarkjs 0.7.4 (pinned in package.json) |
| Circuit | `circuits/main_joinsplit.circom`, `JoinSplit(20)`, 22,292 constraints, 12 public inputs |
| Phase 1 | Local `powersoftau new bn128 15`, 1 contribution (entropy from /dev/urandom, never stored), then a fixed public beacon `0102…1e1f` with 2^10 iterations, then `prepare phase2`. `powersoftau verify` passed (`work/ptau-verify.log`). |
| Phase 2 | `groth16 setup`, 1 contribution (urandom entropy), then a fixed public beacon `0102…1e1f` with 2^10 iterations. `zkey verify` passed (`work/zkey-verify.log`). |
| Reproduce | `bash setup/run-setup.sh`. This produces *different* keys, so the verifier must be regenerated with them. |

Artifacts committed (sha256):

| File | sha256 |
|---|---|
| `build/joinsplit_final.zkey` | `6138886f088c97ed2c8475799a64462f877446d412a2ae2587eaef88984c0409` |
| `build/verification_key.json` | `fe5ea5a8b60e33421caa42f50e4688f4d7d183abf0f4a7517eca4a44874ca0a4` |
| `build/main_joinsplit_js/main_joinsplit.wasm` | `841ccf89f1fb6c11ba32cef35ab14208a98a9470a0904be13dcbacd6ccf27fe3` |
| `build/main_joinsplit.r1cs` (not committed; `npm run compile` regenerates it byte-identically, checked) | `03c5e9d594f6f5f6e006c3b1ce238a7454f44db76d2a5a9aee6131a84cf26415` |

Phase-2 contribution hash (from `work/zkey-contrib.log`):
`17c3c1db 08ae96d5 d3e73a9c c913745e ccd663fb f79387d3 7e2df41c 651a43b4 0666d914 43a4f4fe a69c1d6d 91fc6fbe 13a6ff72 0c523851 5819d14a adef5a77`

The ptau files and intermediate zkeys are kept on the build box (`setup/work/`, gitignored), not in git.
