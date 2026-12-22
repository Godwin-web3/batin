# Freeze record (candidate, unsigned)
- Freeze candidate commit: main be1be5d (PR #14, 2026-12-22); local integration eaf8f73 lineage
- Circuit: JoinSplit(27), 16,006 constraints, 12 public inputs: root, inputNullifier[2], outputCommitment[2], extAmount, fee, publicAssetId, chainId, pool, extDataHash, outputCount
- Rules in-circuit: dummy-only ban, shield-dummy (extAmount>0 => sumIns=0)
- Circuit hash (snarkjs): 75fed195 8f8d4415 57d3b8a4 c76b25ee 9a2c2ace 70412554 f1cb25f8 be4d9014 c0162cd9 bfa20d7f cc2f0d74 55bfad8e 6909b69e 925e7170 58cdbf99 785eb411
- Testnet artifacts (NOT ceremony keys): zkey sha256 150be03d53c9420ad632aaf8bf251d7bfc8f9b68bf6e72329d88ea8660a7faab (10,590,769 B); wasm 7c26260c970cf3f33cfdf66965ce172d0741ac68d779d6d24a8af7df1e387618 (3,203,865 B); vkey 54581e81aa38fc5da768fc68953e5cc14d784205dbce75aeff5f58afd52efc9b; r1cs 41047af8ef0c294be55f3b5ab3e1905b8e4b7320bcfcce49e295c1e4d5d5a880 (8,294,524 B, not committed)
- Tools: circom 2.1.9, snarkjs 0.7.4
- Beta params confirmed 2026-12-22: Base+Robinhood, $2,500 pool/chain, $100/user, $50/tx, min $1, small fixed leaf fee, 90-day sunset, 10-25 invites, $1 exit drill
- OPEN before signing freeze: audit reports in + fixes re-reviewed; reproducible r1cs/wasm rebuild on clean machine w/ circom 2.1.9 (G9); commit r1cs or publish hash+location; remove .b64 from remote main; name coordinator/10 contributors/2 verifiers/beacon round publicly.
- Sign-off lines: GodwinXbt ____ date ____  Auditor ____ date ____
