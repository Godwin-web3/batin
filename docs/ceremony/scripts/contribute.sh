#!/bin/sh
# Usage: contribute.sh <prev.zkey> <next.zkey> <handle> <expected-prev-sha256>
set -eu
[ "$(sha256sum "$1" | cut -d" " -f1)" = "$4" ] || { echo "HASH MISMATCH STOP"; exit 1; }
snarkjs zkey verify main_joinsplit.r1cs pot15_prepared.ptau "$1"
snarkjs zkey contribute "$1" "$2" --name="$3"
sha256sum "$2"; echo "DM next file + hashes + attestation; delete local copies after coordinator confirms."
