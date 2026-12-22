// SPDX-License-Identifier: GPL-3.0-only  (provisional: includes circomlib, see Spec v2.1 section 14)
pragma circom 2.1.9;
include "lib.circom";
include "merkle.circom";

// Batin join-split, Spec v2.1 sections 4-6. Two inputs, two outputs, one PRIVATE asset.
//
// Public inputs, in this exact declaration order (= snarkjs publicSignals order, = Solidity uint[12]):
//   0 root, 1-2 inputNullifier[2], 3-4 outputCommitment[2], 5 extAmount (field-encoded),
//   6 fee, 7 publicAssetId, 8 chainId, 9 pool, 10 extDataHash, 11 outputCount
// outputCount (0, 1 or 2) is how many output commitments the pool inserts as
// leaves. Outputs past the count must be zero-amount, so the pool can safely
// skip inserting them (variable insertion: no dummy leaves). Inserted outputs
// MAY be zero (padding), so a private transfer can still choose the uniform
// two-leaf shape. outputCount = 0 forces both outputs zero; with conservation
// that only balances as an unshield-shaped exit (extAmount < 0), which is the
// emergency-exit path: withdraw inserting no leaves, even from a full tree.
// See docs/emergency-exit-variable-insertion.md. Deployed depth-20 pools use
// the legacy 11-input circuit (packages/circuits/legacy-depth20/); this
// 12-input circuit is for new pools only, like depth 27 itself.
// aspRoot was removed: admission is gated insertion, and the second membership path was ~10k constraints.
// Mainnet-candidate depth is 27 (main_joinsplit.circom): 67,108,864 two-output
// transactions per pool. Deployed testnet pools are depth 20 with their own
// artifacts (packages/circuits/legacy-depth20/); depth is a pool property.
template JoinSplit(levels) {
    // Domain tags = keccak256(label) mod r (Spec v2.1 section 3.3); checked against the SDK in tests.
    var TAG_OWNER      = 21318659001023873240846882023460882554361702498788135311902177173775272127572;
    var TAG_COMMITMENT = 5828338051676485194335882106871177805107109072375542993668939730901418077212;
    var TAG_NULLIFIER  = 6498850698721708758098463140908872372940835843418945870230325974474374810343;
    var AMOUNT_BITS = 96;

    // ---- public ----
    signal input root;
    signal input inputNullifier[2];
    signal input outputCommitment[2];
    signal input extAmount;
    signal input fee;
    signal input publicAssetId;
    signal input chainId;
    signal input pool;
    signal input extDataHash;
    signal input outputCount;

    // ---- private ----
    signal input tokenId;
    signal input inAmount[2];
    signal input inSpendKey[2];
    signal input inBlinding[2];
    signal input inLeafIndex[2];
    signal input inPathElements[2][levels];
    signal input outAmount[2];
    signal input outOwnerPub[2];
    signal input outBlinding[2];

    component inOwner[2];
    component inCm[2];
    component inNf[2];
    component inRange[2];
    component inIdxBits[2];
    component inTree[2];
    component inRootOk[2];
    var sumIns = 0;

    for (var i = 0; i < 2; i++) {
        inRange[i] = Num2Bits(AMOUNT_BITS);
        inRange[i].in <== inAmount[i];

        inOwner[i] = Poseidon(2);
        inOwner[i].inputs[0] <== TAG_OWNER;
        inOwner[i].inputs[1] <== inSpendKey[i];

        inCm[i] = Poseidon(5);
        inCm[i].inputs[0] <== TAG_COMMITMENT;
        inCm[i].inputs[1] <== tokenId;
        inCm[i].inputs[2] <== inAmount[i];
        inCm[i].inputs[3] <== inOwner[i].out;
        inCm[i].inputs[4] <== inBlinding[i];

        inNf[i] = Poseidon(4);
        inNf[i].inputs[0] <== TAG_NULLIFIER;
        inNf[i].inputs[1] <== inCm[i].out;
        inNf[i].inputs[2] <== inLeafIndex[i];
        inNf[i].inputs[3] <== inSpendKey[i];
        inNf[i].out === inputNullifier[i];

        // Main tree membership; leafIndex < 2^levels and its bits drive the path.
        inIdxBits[i] = Num2Bits(levels);
        inIdxBits[i].in <== inLeafIndex[i];
        inTree[i] = MerkleRoot(levels);
        inTree[i].leaf <== inCm[i].out;
        for (var j = 0; j < levels; j++) {
            inTree[i].pathElements[j] <== inPathElements[i][j];
            inTree[i].pathBits[j] <== inIdxBits[i].out[j];
        }
        // Enforced only for non-zero inputs: dummy (amount 0) inputs need not exist in the tree.
        inRootOk[i] = ForceEqualIfEnabled();
        inRootOk[i].in[0] <== root;
        inRootOk[i].in[1] <== inTree[i].root;
        inRootOk[i].enabled <== inAmount[i];

        sumIns += inAmount[i];
    }

    // Nullifiers must differ (no spending one note twice in one proof).
    component sameNf = IsEqual();
    sameNf.in[0] <== inputNullifier[0];
    sameNf.in[1] <== inputNullifier[1];
    sameNf.out === 0;

    component outCm[2];
    component outRange[2];
    var sumOuts = 0;
    for (var i = 0; i < 2; i++) {
        outRange[i] = Num2Bits(AMOUNT_BITS);
        outRange[i].in <== outAmount[i];

        outCm[i] = Poseidon(5);
        outCm[i].inputs[0] <== TAG_COMMITMENT;
        outCm[i].inputs[1] <== tokenId;
        outCm[i].inputs[2] <== outAmount[i];
        outCm[i].inputs[3] <== outOwnerPub[i];
        outCm[i].inputs[4] <== outBlinding[i];
        outCm[i].out === outputCommitment[i];

        sumOuts += outAmount[i];
    }

    // fee in [0, 2^96)
    component feeRange = Num2Bits(AMOUNT_BITS);
    feeRange.in <== fee;
    // extAmount in [-2^96, 2^96): extAmount + 2^96 in [0, 2^97)
    component extRange = Num2Bits(AMOUNT_BITS + 1);
    extRange.in <== extAmount + (1 << AMOUNT_BITS);

    // Conservation (single private asset): ins + extAmount = outs + fee
    sumIns + extAmount === sumOuts + fee;

    // Public asset rule (Spec v2.1 section 5, rule 3)
    component isNone = IsZero();
    isNone.in <== publicAssetId;
    isNone.out * extAmount === 0;
    isNone.out * fee === 0;
    (1 - isNone.out) * (tokenId - publicAssetId) === 0;

    // Anti-spam: a private transfer/claim (publicAssetId = 0) must spend real
    // value. Without this, two dummy (amount 0) inputs prove fine and insert
    // two leaves per transaction for gas only, so a stranger with no deposit
    // can fill the tree and lock every note. Shield keeps dummy inputs (real
    // money enters via extAmount > 0, enforced by the pool contract); unshield
    // already needs real inputs by conservation + amount ranges. This ban
    // alone does not stop dust recycling (spending one tiny note to yourself
    // forever); that is priced by the pool's per-transact leaf fee. See
    // docs/depth27-antispam.md.
    component sumInsZero = IsZero();
    sumInsZero.in <== sumIns;
    isNone.out * sumInsZero.out === 0;

    // Shield is dummy-only: extAmount > 0 => sumIns = 0. Without this a
    // shield proof can also burn a real note (ins + extAmount = outs), but
    // the shield callers only account for extAmount: the pool credits
    // backing and pulls exactly extAmount, EscrowShield.sweep checks only
    // outputCommitment[0] against the swept net, and the CCTP wrapper's
    // refund path returns only extAmount. The burned note's value would
    // land in an unchecked second output (or vanish on a refund) instead
    // of being a plain deposit. A shield must be a pure deposit; combining
    // a deposit with a spend takes two transactions.
    // Sign from the range check above: extAmount + 2^96 in [0, 2^97), so
    // bit 96 is 1 exactly for extAmount in [0, 2^96) and 0 for the
    // field-encoded negatives (r - x) used by unshield/exit. Excluding
    // extAmount = 0 (private transfer, real inputs required above) leaves
    // extPositive = 1 iff extAmount > 0.
    component extZero = IsZero();
    extZero.in <== extAmount;
    signal extPositive <== extRange.out[AMOUNT_BITS] * (1 - extZero.out);
    extPositive * sumIns === 0;

    // Variable insertion + emergency exit: outputCount in {0,1,2}, and every
    // output past the count is zero-amount, so the pool inserts exactly the
    // first outputCount commitments and value cannot hide in a skipped leaf.
    //   count = 0: (0-1)(0-2)=2 forces outAmount[0]=0; (2-0)=2 forces outAmount[1]=0.
    //   count = 1: first factor is 0 (out0 free); (2-1)=1 forces outAmount[1]=0.
    //   count = 2: both factors 0, both outputs free (zero padding allowed).
    // Count 0 + conservation + the dummy-only ban leave only the exit shape:
    // real inputs, publicAssetId != 0, extAmount = -(sumIns - fee) < 0.
    signal ocProd <== outputCount * (outputCount - 1);
    ocProd * (outputCount - 2) === 0;
    signal ocSkip0 <== (outputCount - 1) * (outputCount - 2);
    ocSkip0 * outAmount[0] === 0;
    (2 - outputCount) * outAmount[1] === 0;

    // Bind context public inputs so they cannot be dropped by the optimiser.
    signal chainIdSq <== chainId * chainId;
    signal poolSq <== pool * pool;
    signal extDataHashSq <== extDataHash * extDataHash;
}
