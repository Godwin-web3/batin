// SPDX-License-Identifier: GPL-3.0-only  (provisional: includes circomlib, see Spec v2.1 section 14)
pragma circom 2.1.9;
// Single seam for third-party templates. PROVISIONAL (Spec v2.1 section 14):
// these come from circomlib 2.0.5 (GPL-3.0), which makes the circuits GPL-3.0 while they are included.
// To swap to non-GPL templates, replace only these includes; nothing else includes circomlib.
include "circomlib/circuits/poseidon.circom";     // Poseidon(n)
include "circomlib/circuits/bitify.circom";       // Num2Bits(n)
include "circomlib/circuits/comparators.circom";  // IsZero, IsEqual, ForceEqualIfEnabled
