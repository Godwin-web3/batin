#!/bin/sh
# Usage: ptau-fetch-verify.sh <url1> <url2> <expected-blake2b>
set -eu; [ $# -eq 3 ] || { echo "need 2 urls + expected blake2b"; exit 1; }
curl -L "$1" -o pot15_a.ptau; curl -L "$2" -o pot15_b.ptau
cmp pot15_a.ptau pot15_b.ptau
echo "$3  pot15_a.ptau" | b2sum -c -
sha256sum pot15_a.ptau
snarkjs powersoftau verify pot15_a.ptau
snarkjs powersoftau prepare phase2 pot15_a.ptau pot15_prepared.ptau
sha256sum pot15_prepared.ptau
