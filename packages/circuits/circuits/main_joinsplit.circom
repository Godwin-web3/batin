// SPDX-License-Identifier: GPL-3.0-only  (provisional: includes circomlib, see Spec v2.1 section 14)
pragma circom 2.1.9;
include "joinsplit.circom";

component main {public [root, aspRoot, inputNullifier, outputCommitment, extAmount, fee, publicAssetId, chainId, pool, extDataHash]} = JoinSplit(20);
