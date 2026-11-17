// SPDX-License-Identifier: GPL-3.0-only  (provisional: includes circomlib, see Spec v2.1 section 14)
pragma circom 2.1.9;
include "lib.circom";

// Computes the root of a depth-`levels` Poseidon Merkle path (Spec v2.1 section 3.4).
// pathBits[i] = bit i of leafIndex; 0 = running node is the LEFT child at level i.
// Callers must constrain pathBits to be boolean (Num2Bits does).
template MerkleRoot(levels) {
    signal input leaf;
    signal input pathElements[levels];
    signal input pathBits[levels];
    signal output root;

    component h[levels];
    signal cur[levels + 1];
    signal left[levels];
    signal right[levels];
    cur[0] <== leaf;
    for (var i = 0; i < levels; i++) {
        // left = bit ? sibling : cur ; right = bit ? cur : sibling
        left[i]  <== cur[i] + pathBits[i] * (pathElements[i] - cur[i]);
        right[i] <== pathElements[i] + cur[i] - left[i];
        h[i] = Poseidon(2);
        h[i].inputs[0] <== left[i];
        h[i].inputs[1] <== right[i];
        cur[i + 1] <== h[i].out;
    }
    root <== cur[levels];
}
