#!/bin/sh
# Throwaway rehearsal: local ptau + tiny r1cs, 3 sequential contributors, beacon, verify, export, destroy keys.
set -eu; D=$(mktemp -d); cd "$D"; S=${SNARKJS:-snarkjs}
$S powersoftau new bn128 10 pot_0000.ptau -v
printf "dryrun-entropy-1\n" | $S powersoftau contribute pot_0000.ptau pot_0001.ptau --name=dry1 -v
$S powersoftau prepare phase2 pot_0001.ptau pot_final.ptau -v
$S groth16 setup "$1" pot_final.ptau js_0000.zkey
for i in 1 2 3; do printf "dryrun-contributor-$i-%s\n" "$(date +%s%N)" | $S zkey contribute js_000$((i-1)).zkey js_000$i.zkey --name="dry$i" -v; sha256sum js_000$i.zkey; done
$S zkey beacon js_0003.zkey final.zkey 0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20 10 -n="dry-run beacon"
$S zkey verify "$1" pot_final.ptau final.zkey
$S zkey export verificationkey final.zkey vkey.json
$S zkey export solidityverifier final.zkey Verifier.sol
sha256sum final.zkey vkey.json Verifier.sol; cd /; rm -rf "$D"; echo "DRY RUN OK keys destroyed"
