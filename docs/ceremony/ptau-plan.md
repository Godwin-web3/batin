# Phase 1 Powers of Tau plan
- Reuse Perpetual Powers of Tau (Hermez), power 15 (2^15=32,768 > 16,006). Never testnet single-party ptau.
- Download final ptau (power 15) from 2+ independent mirrors (Hermez S3 + community mirror); record URLs, filename, size.
- Verify blake2b against published PPOT hash list (github.com/iden3/snarkjs README / Hermez ceremony repo) AND sha256 both copies identical. Mismatch = stop.
- `snarkjs powersoftau verify pot15_final.ptau` then `snarkjs powersoftau prepare phase2 pot15_final.ptau pot15_prepared.ptau`; record hashes + verify output in transcript.
- Script: scripts/ptau-fetch-verify.sh <url1> <url2> <expected-blake2b> (refuses without expected hash).
