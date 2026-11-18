#!/usr/bin/env bash
# Publishes the source of the three Atlantic-2 contracts on Sourcify (shown by Seiscan/Seitrace).
# No account or API key needed. NOT RUN YET: this makes BatinPool, the tree, PoseidonT3 and the
# GPL-3.0 verifier source PUBLIC while the repo is private, so it waits for Godwin's go-ahead.
set -euo pipefail
cd "$(dirname "$0")/.."
forge verify-contract --verifier sourcify --chain-id 1328 \
  0x7E2364aF14A317EdCc107ECbC64C6BeD10A62614 src/vendor/PoseidonT3.sol:PoseidonT3
forge verify-contract --verifier sourcify --chain-id 1328 \
  0x7dd09F80AF704A475caaDB45cB723C1F944B44F1 src/JoinSplitVerifier.sol:Groth16Verifier
forge verify-contract --verifier sourcify --chain-id 1328 \
  --libraries src/vendor/PoseidonT3.sol:PoseidonT3:0x7E2364aF14A317EdCc107ECbC64C6BeD10A62614 \
  --constructor-args 0x0000000000000000000000007dd09f80af704a475caadb45cb723c1f944b44f10000000000000000000000004fcf1784b31630811181f670aea7a7bef803eaed0000000000000000000000000d95c73fb35c8a42b4a812f7e9cc142cb9436d6c00000000000000000000000000000000000000000000000000000000000000140000000000000000000000000000000000000000000000056bc75e2d63100000000000000000000000000000000000000000000000000000000000001dcd650000000000000000000000000000000000000000000000021e19e0c9bab240000000000000000000000000000000000000000000000000054b40b1f852bda00000 \
  0x5cCd205EED235d74f31A3c350Ece94AF11E07E72 src/BatinPool.sol:BatinPool
