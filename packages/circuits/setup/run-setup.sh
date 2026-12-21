#!/usr/bin/env bash
# HACKATHON / TESTNET-ONLY trusted setup for the join-split circuit. NOT FOR PRODUCTION.
# Single party: whoever runs this could keep the toxic waste and forge proofs.
# Mainnet needs the public multi-party ceremony in Spec v2.1 section 11.
set -euo pipefail
cd "$(dirname "$0")/.."
S=./node_modules/.bin/snarkjs
W=setup/work
mkdir -p "$W" build
circom circuits/main_joinsplit.circom --r1cs --wasm --sym -l node_modules -o build
# Phase 1 (local, 2^15). Entropy from /dev/urandom, never written to disk or printed.
# Phase 1 is circuit-independent (universal), so an existing verified
# pot15_final.ptau is reused; delete setup/work/ to force a fresh phase 1.
# Reuse does not make this production-safe: phase 2 below is still single-party.
if [ -f $W/pot15_final.ptau ]; then
  echo "reusing existing phase-1 ptau (verifying)"
  $S powersoftau verify $W/pot15_final.ptau
else
  $S powersoftau new bn128 15 $W/pot15_0000.ptau
  $S powersoftau contribute $W/pot15_0000.ptau $W/pot15_0001.ptau \
    --name="batin hackathon-testnet ptau #1 (single party, NOT FOR PRODUCTION)" -e="$(head -c 64 /dev/urandom | base64)"
  $S powersoftau beacon $W/pot15_0001.ptau $W/pot15_beacon.ptau \
    0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f 10 -n="batin ptau beacon (testnet only)"
  $S powersoftau prepare phase2 $W/pot15_beacon.ptau $W/pot15_final.ptau
  $S powersoftau verify $W/pot15_final.ptau
fi
# Phase 2 (single contribution + public beacon)
$S groth16 setup build/main_joinsplit.r1cs $W/pot15_final.ptau $W/js_0000.zkey
$S zkey contribute $W/js_0000.zkey $W/js_0001.zkey \
  --name="batin hackathon-testnet phase2 #1 (single party, NOT FOR PRODUCTION)" -e="$(head -c 64 /dev/urandom | base64)"
$S zkey beacon $W/js_0001.zkey build/joinsplit_final.zkey \
  0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f 10 -n="batin phase2 beacon (testnet only)"
$S zkey verify build/main_joinsplit.r1cs $W/pot15_final.ptau build/joinsplit_final.zkey
$S zkey export verificationkey build/joinsplit_final.zkey build/verification_key.json
$S zkey export solidityverifier build/joinsplit_final.zkey ../contracts/src/JoinSplitVerifier.sol
# Mark the generated verifier NOT FOR PRODUCTION (comment only; keeps the 0KIMS GPL-3.0 header first).
python3 - <<'PY'
p = "../contracts/src/JoinSplitVerifier.sol"
s = open(p).read()
m = ("// NOT FOR PRODUCTION. Batin join-split verifier from a SINGLE-PARTY hackathon/testnet trusted\n"
     "// setup (packages/circuits/setup/TRANSCRIPT.md). The operator of that setup could forge proofs.\n"
     "// Mainnet requires the public multi-party ceremony in Spec v2.1 section 11.\n")
first, rest = s.split("\n", 1)
if "NOT FOR PRODUCTION" not in s:
    open(p, "w").write(first + "\n" + m + rest)
PY
