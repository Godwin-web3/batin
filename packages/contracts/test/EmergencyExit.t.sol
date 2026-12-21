// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {PoolBase} from "./PoolBase.sol";
import {BatinPool, IJoinSplitVerifier} from "../src/BatinPool.sol";
import {IncrementalMerkleTree} from "../src/IncrementalMerkleTree.sol";
import {MerkleZeros} from "../src/MerkleZeros.sol";
import {MockUSDC, AcceptAllVerifier} from "./mocks/Mocks.sol";
import {TreeBatchHarness} from "./TreeHarness.sol";

/// @notice Emergency exit (outputCount = 0, inserts no leaves) and variable
///         insertion (outputCount 1) against real proofs, plus a full-tree
///         simulation with an accept-all verifier on a tiny tree. The tiny
///         tree cannot use real proofs (the circuit is depth 27 and binds the
///         root), so it proves the pool/tree mechanics only; proof binding is
///         covered here with real proofs and in the circuit tests.
contract EmergencyExitTest is PoolBase {
    function _toClaimed() internal {
        _toR2();
        _transact("transferSei", alice);
        _transact("claim", alice);
    }

    function test_exit_realProof_paysRecipientAndRelayer_insertsNothing() public {
        _toClaimed();
        uint256 idx = pool.nextIndex();
        bytes32 root = pool.currentRoot();
        _exit("unshieldUsdc", RELAYER);
        assertEq(usdc.balanceOf(RECIPIENT), 3_500_000);
        assertEq(usdc.balanceOf(RELAYER), 500_000, "relayer fee paid from the note");
        assertEq(pool.nextIndex(), idx, "no leaves inserted");
        assertEq(pool.currentRoot(), root, "root unchanged");
    }

    function test_doubleExit_revertsNullifierSpent() public {
        _toClaimed();
        _exit("unshieldUsdc", RELAYER);
        Step memory s = _step("unshieldUsdc");
        vm.prank(RELAYER);
        vm.expectRevert(BatinPool.NullifierSpent.selector);
        pool.emergencyExit(s.proof, s.args, s.ext);
    }

    function test_exit_wrongRecipientAmountAssetCount_rejected() public {
        _toClaimed();
        Step memory s = _step("unshieldUsdc");
        // Wrong recipient (extDataHash binding).
        BatinPool.ExtData memory e = _step("unshieldUsdc").ext;
        e.recipient = mallory;
        vm.prank(RELAYER);
        vm.expectRevert(BatinPool.InvalidProof.selector);
        pool.emergencyExit(s.proof, s.args, e);
        // Wrong amount.
        BatinPool.TxArgs memory a = _step("unshieldUsdc").args;
        a.extAmount = -3_400_000;
        vm.prank(RELAYER);
        vm.expectRevert(BatinPool.InvalidProof.selector);
        pool.emergencyExit(s.proof, a, s.ext);
        // Wrong asset (USDC proof labelled SEI).
        a = _step("unshieldUsdc").args;
        a.publicAssetId = 1;
        vm.prank(RELAYER);
        vm.expectRevert(BatinPool.InvalidProof.selector);
        pool.emergencyExit(s.proof, a, s.ext);
        // Wrong fee.
        a = _step("unshieldUsdc").args;
        a.fee = 400_000;
        vm.prank(RELAYER);
        vm.expectRevert(BatinPool.InvalidProof.selector);
        pool.emergencyExit(s.proof, a, s.ext);
        // Count tampered to 1: proof binds outputCount, and exit requires 0.
        a = _step("unshieldUsdc").args;
        a.outputCount = 1;
        vm.prank(RELAYER);
        vm.expectRevert(BatinPool.BadKind.selector);
        pool.emergencyExit(s.proof, a, s.ext);
        // The untouched exit still lands.
        _exit("unshieldUsdc", RELAYER);
        assertEq(usdc.balanceOf(RECIPIENT), 3_500_000);
    }

    function test_exitShapeRejectedByTransact_andViceVersa() public {
        _toClaimed();
        Step memory s = _step("unshieldUsdc"); // outputCount 0
        vm.prank(RELAYER);
        vm.expectRevert(BatinPool.BadKind.selector);
        pool.transact(s.proof, s.args, s.ext);
        Step memory t = _step("transferUsdc"); // outputCount 2, private
        vm.expectRevert(BatinPool.BadAsset.selector);
        pool.emergencyExit(t.proof, t.args, t.ext);
    }

    function test_exit_noLeafFee_evenOnLeafFeePool_andMsgValueRejected() public {
        deployCodeTo(
            "BatinPool.sol:BatinPool",
            abi.encode(IJoinSplitVerifier(address(verifier)), USDC, asp, uint256(27), _caps(), uint256(1000), uint256(0)),
            TEST_POOL
        );
        pool = BatinPool(payable(TEST_POOL));
        _shield("shieldSei", alice);
        _shield("shieldUsdc", alice);
        _approve01();
        // transact pays the leaf fee (sponsored by mallory here).
        Step memory t = _step("transferUsdc");
        vm.deal(mallory, 1 ether);
        vm.prank(mallory);
        pool.transact{value: 1000}(t.proof, t.args, t.ext);
        _transactWithFee("transferSei", alice);
        _transactWithFee("claim", alice);
        // Exit pays no leaf fee: msg.value must be exactly 0.
        Step memory s = _step("unshieldUsdc");
        vm.deal(RELAYER, 1 ether);
        vm.prank(RELAYER);
        vm.expectRevert(BatinPool.BadMsgValue.selector);
        pool.emergencyExit{value: 1000}(s.proof, s.args, s.ext);
        uint256 before = TEST_POOL.balance;
        _exit("unshieldUsdc", RELAYER);
        assertEq(TEST_POOL.balance, before, "no leaf fee taken on exit");
        assertEq(usdc.balanceOf(RECIPIENT), 3_500_000);
    }

    function _transactWithFee(string memory name, address sender) internal {
        Step memory s = _step(name);
        vm.deal(sender, 1 ether);
        vm.prank(sender);
        pool.transact{value: 1000}(s.proof, s.args, s.ext);
    }

    // ------------------------------------------------------------ full tree (mock verifier)
    uint256 internal salt;

    function _mockArgs(BatinPool p, uint256 asset, int256 ext, uint256 fee, uint256 count)
        internal
        returns (BatinPool.TxArgs memory a)
    {
        a.root = p.currentRoot();
        a.nullifiers = [
            bytes32(uint256(keccak256(abi.encode(++salt, "nf0"))) % R),
            bytes32(uint256(keccak256(abi.encode(++salt, "nf1"))) % R)
        ];
        a.commitments = [
            bytes32(uint256(keccak256(abi.encode(++salt, "cm0"))) % R),
            bytes32(uint256(keccak256(abi.encode(++salt, "cm1"))) % R)
        ];
        a.extAmount = ext;
        a.fee = fee;
        a.publicAssetId = asset;
        a.outputCount = count;
    }

    function _mockExt(address recipient, address relayer) internal pure returns (BatinPool.ExtData memory) {
        bytes memory ct = new bytes(113);
        ct[0] = 0x01;
        return BatinPool.ExtData(recipient, relayer, ct, ct);
    }

    function _fullPool() internal returns (BatinPool p, MockUSDC u) {
        u = new MockUSDC();
        // Depth 2: capacity 4 leaves. Leaf fee on, to prove exit ignores it.
        p = new BatinPool(
            IJoinSplitVerifier(address(new AcceptAllVerifier())),
            address(u),
            asp,
            2,
            [uint256(100 ether), 500e6, 10_000 ether, 25_000e6],
            1000,
            0
        );
        u.mint(alice, 1_000e6);
        vm.prank(alice);
        u.approve(address(p), type(uint256).max);
        vm.deal(alice, 1 ether);
        BatinPool.Proof memory proof;
        // Two shields (count 1 each) + one count-2 transfer fill the tree.
        uint256[] memory ids = new uint256[](2);
        bytes32[2][] memory cms = new bytes32[2][](2);
        uint256[] memory counts = new uint256[](2);
        for (uint256 i; i < 2; ++i) {
            BatinPool.TxArgs memory a = _mockArgs(p, 2, 10e6, 0, 1);
            vm.prank(alice);
            ids[i] = p.shield{value: 1000}(proof, a, _mockExt(address(0), address(0))); // shield leaf fee
            cms[i] = a.commitments;
            counts[i] = 1;
        }
        vm.prank(asp);
        p.approve(ids, cms, counts);
        assertEq(p.nextIndex(), 2);
        BatinPool.TxArgs memory t = _mockArgs(p, 0, 0, 0, 2);
        vm.prank(alice);
        p.transact{value: 1000}(proof, t, _mockExt(address(0), address(0)));
        assertEq(p.nextIndex(), 4, "tree full");
    }

    function test_fullTree_transactRevertsTreeFull_exitStillPays() public {
        (BatinPool p, MockUSDC u) = _fullPool();
        BatinPool.Proof memory proof;
        // Any further insertion reverts, private or unshield-shaped.
        BatinPool.TxArgs memory t2 = _mockArgs(p, 0, 0, 0, 1);
        vm.prank(alice);
        vm.expectRevert(IncrementalMerkleTree.TreeFull.selector);
        p.transact{value: 1000}(proof, t2, _mockExt(address(0), address(0)));
        BatinPool.TxArgs memory t3 = _mockArgs(p, 2, -1e6, 0, 1);
        vm.prank(alice);
        vm.expectRevert(IncrementalMerkleTree.TreeFull.selector);
        p.transact{value: 1000}(proof, t3, _mockExt(RECIPIENT, address(0)));
        _fullTreePendingRefund(p);
        _fullTreeExits(p, u);
    }

    function _fullTreePendingRefund(BatinPool p) internal {
        BatinPool.Proof memory proof;
        // Shield approval also cannot insert into a full tree...
        BatinPool.TxArgs memory sh = _mockArgs(p, 2, 1e6, 0, 1);
        vm.prank(alice);
        uint256 pendingId = p.shield{value: 1000}(proof, sh, _mockExt(address(0), address(0)));
        uint256[] memory ids1 = new uint256[](1);
        ids1[0] = pendingId;
        bytes32[2][] memory cms1 = new bytes32[2][](1);
        cms1[0] = sh.commitments;
        uint256[] memory counts1 = new uint256[](1);
        counts1[0] = 1;
        vm.prank(asp);
        vm.expectRevert(IncrementalMerkleTree.TreeFull.selector);
        p.approve(ids1, cms1, counts1);
        // ...but that pending deposit can still ragequit-refund.
        vm.prank(alice);
        p.refund(pendingId);
    }

    function _fullTreeExits(BatinPool p, MockUSDC u) internal {
        BatinPool.Proof memory proof;
        // Emergency exit from the full tree: pays out, inserts nothing, no leaf fee.
        BatinPool.TxArgs memory x = _mockArgs(p, 2, -9e6, 1e6, 0);
        vm.prank(RELAYER);
        p.emergencyExit(proof, x, _mockExt(RECIPIENT, RELAYER));
        assertEq(u.balanceOf(RECIPIENT), 9e6);
        assertEq(u.balanceOf(RELAYER), 1e6);
        assertEq(p.nextIndex(), 4, "still full, nothing inserted");
        // Double exit with the same nullifiers reverts.
        vm.prank(RELAYER);
        vm.expectRevert(BatinPool.NullifierSpent.selector);
        p.emergencyExit(proof, x, _mockExt(RECIPIENT, RELAYER));
        // A second, different note exits too: full tree never locks funds in.
        BatinPool.TxArgs memory x2 = _mockArgs(p, 2, -10e6, 0, 0);
        p.emergencyExit(proof, x2, _mockExt(RECIPIENT, address(0)));
        assertEq(u.balanceOf(RECIPIENT), 19e6);
    }

    function test_variableInsertion_paritySequence() public {
        MockUSDC u = new MockUSDC();
        BatinPool p = new BatinPool(
            IJoinSplitVerifier(address(new AcceptAllVerifier())),
            address(u),
            asp,
            6,
            [uint256(100 ether), 500e6, 10_000 ether, 25_000e6],
            0,
            0
        );
        BatinPool.Proof memory proof;
        uint256[6] memory seq = [uint256(1), 2, 1, 2, 2, 1];
        uint256 expect;
        for (uint256 i; i < seq.length; ++i) {
            BatinPool.TxArgs memory a = _mockArgs(p, 0, 0, 0, seq[i]);
            p.transact(proof, a, _mockExt(address(0), address(0)));
            expect += seq[i];
            assertEq(p.nextIndex(), expect);
            assertTrue(p.isKnownRoot(p.currentRoot()));
        }
    }
}

/// @notice _insertLeaves vs sequential single inserts and vs a naive full-tree
///         root, over random chunkings (1..3 leaves per batch, odd starts incl.).
contract VariableInsertionTreeTest is PoolBase {
    function _naiveRoot(TreeBatchHarness h, bytes32[] memory leaves, uint256 levels) internal view returns (bytes32) {
        uint256 n = uint256(1) << levels;
        bytes32[] memory cur = new bytes32[](n);
        for (uint256 i; i < n; ++i) {
            cur[i] = i < leaves.length ? leaves[i] : MerkleZeros.zeros(0);
        }
        for (uint256 level; level < levels; ++level) {
            uint256 m = n >> (level + 1);
            for (uint256 i; i < m; ++i) {
                cur[i] = h.hashLeftRight(cur[2 * i], cur[2 * i + 1]);
            }
        }
        return cur[0];
    }

    function testFuzz_insertLeavesMatchesSequentialAndNaive(uint256 seed) public {
        uint256 levels = 5;
        uint256 total = 1 + (seed % 32);
        TreeBatchHarness a = new TreeBatchHarness(levels);
        TreeBatchHarness b = new TreeBatchHarness(levels);
        bytes32[] memory all = new bytes32[](total);
        uint256 done;
        uint256 chunkSeed = seed;
        while (done < total) {
            chunkSeed = uint256(keccak256(abi.encode(chunkSeed, done)));
            uint256 chunk = 1 + (chunkSeed % 3);
            if (done + chunk > total) chunk = total - done;
            bytes32[] memory batch = new bytes32[](chunk);
            for (uint256 i; i < chunk; ++i) {
                bytes32 leaf = bytes32(uint256(keccak256(abi.encode(seed, done + i))) % R);
                batch[i] = leaf;
                all[done + i] = leaf;
                a.insert(leaf);
            }
            uint256 first = b.insertLeaves(batch);
            assertEq(first, done);
            assertEq(b.nextIndex(), a.nextIndex());
            assertEq(b.currentRoot(), a.currentRoot(), "batch root == sequential root");
            done += chunk;
        }
        assertEq(b.currentRoot(), _naiveRoot(b, all, levels), "root == naive full-tree root");
    }

    function test_insertLeaves_emptyIsNoop_andFullReverts() public {
        TreeBatchHarness h = new TreeBatchHarness(2);
        bytes32 root0 = h.currentRoot();
        assertEq(h.insertLeaves(new bytes32[](0)), 0);
        assertEq(h.currentRoot(), root0);
        bytes32[] memory four = new bytes32[](4);
        for (uint256 i; i < 4; ++i) four[i] = bytes32(i + 1);
        h.insertLeaves(four);
        assertEq(h.nextIndex(), 4);
        bytes32[] memory one = new bytes32[](1);
        one[0] = bytes32(uint256(9));
        vm.expectRevert(IncrementalMerkleTree.TreeFull.selector);
        h.insertLeaves(one);
    }
}
