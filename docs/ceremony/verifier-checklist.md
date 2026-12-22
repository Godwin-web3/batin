# Verifier generation + independent verification checklist
[ ] Final zkey verify vs r1cs+prepared ptau passes; contribution hashes match transcript in order
[ ] Beacon input = pre-committed drand round output, 2^10 iterations, applied last
[ ] Export: snarkjs zkey export verificationkey / solidityverifier; diff vs published byte-for-byte (header only)
[ ] Verifier uint[12] inputs; constants match vkey; GPL header kept; no hand edits
[ ] Proof with final zkey verifies off-chain + local verifier; old testnet-key proof FAILS; new proof fails on old pool
[ ] Rebuild circuit from freeze commit, r1cs/wasm hashes match; ptau blake2b vs published list
[ ] Manifest signed coordinator + >=1 verifier; app/SDK hash pins updated in reviewed PR
[ ] Deploy verifier unmodified Base+Robinhood; source verify explorer/Sourcify; record addresses/txs
[ ] Live path: instant shield->send->claim->unshield->emergency exit->escrow sweep; $1 exit drill; caps/sunset constructor args read back on-chain
[ ] Stellar scoped out of beta unless parity proven; MockUSDG never presented as Paxos USDG
