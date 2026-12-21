// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {console, Vm} from "forge-std/Test.sol";
import {PoolBase} from "./PoolBase.sol";
import {BatinPool, IJoinSplitVerifier} from "../src/BatinPool.sol";
import {IncrementalMerkleTree} from "../src/IncrementalMerkleTree.sol";
import {RejectingReceiver, ReentrantReceiver} from "./mocks/Mocks.sol";

/// @notice Gate 4: BatinPool with the REAL Gate 3 verifier and real Groth16 proofs.
contract BatinPoolTest is PoolBase {
    // ============================================================ happy path, with gas
    function test_fullFlow_realProofs_andGas() public {
        (uint256 id0, uint256 gShieldSei) = _shield("shieldSei", alice);
        (uint256 id1, uint256 gShieldUsdc) = _shield("shieldUsdc", alice);
        assertEq(id0, 0);
        assertEq(id1, 1);
        assertEq(TEST_POOL.balance, 1 ether);
        assertEq(usdc.balanceOf(TEST_POOL), 10e6);
        assertEq(pool.pendingTotal(1), 1 ether);
        assertEq(pool.pendingTotal(2), 10e6);
        assertEq(pool.backingTotal(1), 1 ether);
        assertEq(pool.backingTotal(2), 10e6);
        assertEq(uint256(pool.depositState(id0)), 1, "pending");
        assertEq(uint256(pool.depositState(999)), 0, "none");
        assertEq(pool.nextIndex(), 0, "nothing in the tree before approval");

        uint256 gApprove = _approve01();
        assertEq(pool.nextIndex(), 2, "variable insertion: one leaf per shield");
        assertEq(pool.pendingTotal(1), 0);
        assertEq(pool.backingTotal(1), 1 ether, "approval keeps backing");
        assertEq(uint256(pool.depositState(id0)), 2, "approved");
        assertEq(pool.currentRoot(), _step("transferUsdc").args.root, "on-chain root == TS model root");

        uint256 gTransferUsdc = _transact("transferUsdc", alice);
        uint256 gTransferSei = _transact("transferSei", alice);
        // R5: claim is proven against root R2, which is no longer current.
        bytes32 claimRoot = _step("claim").args.root;
        assertTrue(pool.currentRoot() != claimRoot);
        uint256 gClaim = _transact("claim", mallory); // anyone can submit a relayer-less claim
        assertEq(pool.currentRoot(), _step("unshieldUsdc").args.root);

        // Exact unshields insert nothing: emergency-exit path, root unchanged.
        bytes32 rootBeforeExits = pool.currentRoot();
        uint256 gUnshieldUsdc = _exit("unshieldUsdc", RELAYER);
        assertEq(usdc.balanceOf(RECIPIENT), 3_500_000);
        assertEq(usdc.balanceOf(RELAYER), 500_000);
        uint256 gUnshieldSei = _exit("unshieldSei", mallory);
        assertEq(RECIPIENT.balance, 0.3 ether);
        assertEq(pool.currentRoot(), rootBeforeExits, "exits insert no leaves");
        assertEq(pool.nextIndex(), 7);

        // Partial unshield of alice's change inserts exactly its change leaf.
        uint256 gPartial = _transact("unshieldPartialUsdc", alice);
        assertEq(usdc.balanceOf(RECIPIENT), 3_500_000 + 2_000_000);
        assertEq(pool.nextIndex(), 8);

        // Remaining: alice's 0.7 SEI change + 4 USDC change.
        assertEq(TEST_POOL.balance, 0.7 ether);
        assertEq(usdc.balanceOf(TEST_POOL), 4e6);
        assertEq(pool.backingTotal(1), 0.7 ether);
        assertEq(pool.backingTotal(2), 4e6);

        console.log("gas shield SEI          ", gShieldSei);
        console.log("gas shield USDC         ", gShieldUsdc);
        console.log("gas approve (2 deposits)", gApprove);
        console.log("gas transfer USDC       ", gTransferUsdc);
        console.log("gas transfer SEI        ", gTransferSei);
        console.log("gas claim               ", gClaim);
        console.log("gas exit USDC+fee       ", gUnshieldUsdc);
        console.log("gas exit SEI            ", gUnshieldSei);
        console.log("gas unshield partial    ", gPartial);
    }

    function test_leafFee_chargedExactlyAndLocked() public {
        // Redeploy the same pool address with a leaf fee; proofs bind pool+chain, not fee.
        deployCodeTo(
            "BatinPool.sol:BatinPool",
            abi.encode(IJoinSplitVerifier(address(verifier)), USDC, asp, uint256(27), _caps(), uint256(1000), uint256(0)),
            TEST_POOL
        );
        pool = BatinPool(payable(TEST_POOL));
        assertEq(pool.levels(), 27);
        assertEq(pool.leafFeeWei(), 1000);
        // Shield charges the leaf fee too (approval inserts leaves): exact
        // msg.value is amount+fee for SEI, fee only for USDC.
        Step memory shSei = _step("shieldSei");
        vm.prank(alice);
        vm.expectRevert(BatinPool.BadLeafFee.selector);
        pool.shield{value: 1 ether}(shSei.proof, shSei.args, shSei.ext); // amount, no fee
        Step memory shUsdc = _step("shieldUsdc");
        vm.prank(alice);
        vm.expectRevert(BatinPool.BadLeafFee.selector);
        pool.shield(shUsdc.proof, shUsdc.args, shUsdc.ext); // no fee
        vm.prank(alice);
        vm.expectRevert(BatinPool.BadLeafFee.selector);
        pool.shield{value: 1001}(shUsdc.proof, shUsdc.args, shUsdc.ext); // overpaid
        _shield("shieldSei", alice);
        _shield("shieldUsdc", alice);
        assertEq(TEST_POOL.balance, 1 ether + 2000, "both shield leaf fees locked");
        assertEq(pool.backingTotal(1), 1 ether, "leaf fees are not backing");
        _approve01();
        Step memory s = _step("transferUsdc");
        vm.prank(alice);
        vm.expectRevert(BatinPool.BadLeafFee.selector);
        pool.transact(s.proof, s.args, s.ext); // no fee
        vm.prank(alice);
        vm.expectRevert(BatinPool.BadLeafFee.selector);
        pool.transact{value: 999}(s.proof, s.args, s.ext); // underpaid
        uint256 before = TEST_POOL.balance;
        vm.deal(mallory, 1 ether);
        vm.prank(mallory); // sponsor/relayer can pay for the user
        pool.transact{value: 1000}(s.proof, s.args, s.ext);
        assertEq(TEST_POOL.balance, before + 1000, "fee locked in pool, never paid out");
    }

    function test_batchApproveWritesOneRoot() public {
        _shield("shieldSei", alice);
        _shield("shieldUsdc", alice);
        bytes32 before = pool.currentRoot();
        vm.recordLogs();
        _approve01();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 rootEvents;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == IncrementalMerkleTree.RootAdded.selector) ++rootEvents;
        }
        assertEq(rootEvents, 1, "one root per batch approval");
        assertTrue(pool.isKnownRoot(before), "old roots stay valid");
        assertTrue(pool.isKnownRoot(pool.currentRoot()));
    }

    // ============================================================ ASP approval / ragequit
    function test_onlyAspPosterApproves() public {
        _shield("shieldSei", alice);
        _shield("shieldUsdc", alice);
        uint256[] memory ids = new uint256[](1);
        bytes32[2][] memory cms = new bytes32[2][](1);
        cms[0] = _pair("shieldSei");
        uint256[] memory counts = new uint256[](1);
        counts[0] = 1;
        vm.prank(alice);
        vm.expectRevert(BatinPool.NotAspPoster.selector);
        pool.approve(ids, cms, counts);
    }

    function test_approveRejectsWrongCommitments() public {
        _shield("shieldSei", alice);
        uint256[] memory ids = new uint256[](1);
        bytes32[2][] memory cms = new bytes32[2][](1);
        cms[0] = _pair("shieldUsdc");
        uint256[] memory counts = new uint256[](1);
        counts[0] = 1;
        vm.prank(asp);
        vm.expectRevert(BatinPool.CommitmentsMismatch.selector);
        pool.approve(ids, cms, counts);
        // Right commitments, wrong count: the count is bound into the hash.
        cms[0] = _pair("shieldSei");
        counts[0] = 2;
        vm.prank(asp);
        vm.expectRevert(BatinPool.CommitmentsMismatch.selector);
        pool.approve(ids, cms, counts);
        counts[0] = 1;
        vm.prank(asp);
        vm.expectRevert(BatinPool.LengthMismatch.selector);
        pool.approve(new uint256[](2), cms, counts);
    }

    function test_refund_depositorOnly_terminal() public {
        (uint256 id,) = _shield("shieldUsdcRefund", alice);
        uint256 balBefore = usdc.balanceOf(alice);
        vm.prank(mallory);
        vm.expectRevert(BatinPool.NotDepositor.selector);
        pool.refund(id);
        vm.prank(asp);
        vm.expectRevert(BatinPool.NotDepositor.selector);
        pool.refund(id);

        vm.prank(alice);
        uint256 g = gasleft();
        pool.refund(id);
        console.log("gas refund USDC         ", g - gasleft());
        assertEq(usdc.balanceOf(alice), balBefore + 2e6);
        assertEq(usdc.balanceOf(TEST_POOL), 0);
        assertEq(pool.pendingTotal(2), 0);
        assertEq(pool.backingTotal(2), 0);
        assertEq(uint256(pool.depositState(id)), 3, "refunded");

        vm.prank(alice);
        vm.expectRevert(BatinPool.NotPending.selector);
        pool.refund(id);
        uint256[] memory ids = new uint256[](1);
        ids[0] = id;
        bytes32[2][] memory cms = new bytes32[2][](1);
        cms[0] = _pair("shieldUsdcRefund");
        uint256[] memory counts = new uint256[](1);
        counts[0] = 1;
        vm.prank(asp);
        vm.expectRevert(BatinPool.NotPending.selector);
        pool.approve(ids, cms, counts);
    }

    function test_refundSei() public {
        (uint256 id,) = _shield("shieldSei", alice);
        uint256 b = alice.balance;
        vm.prank(alice);
        pool.refund(id);
        assertEq(alice.balance, b + 1 ether);
        assertEq(TEST_POOL.balance, 0);
    }

    function test_noRefundAfterApproval_noDoubleApproval() public {
        _shield("shieldSei", alice);
        _shield("shieldUsdc", alice);
        _approve01();
        vm.prank(alice);
        vm.expectRevert(BatinPool.NotPending.selector);
        pool.refund(0);
        vm.expectRevert(BatinPool.NotPending.selector);
        _approve01();
    }

    function test_shieldNullifiersAreSpent_replayRejected() public {
        _shield("shieldSei", alice);
        Step memory s = _step("shieldSei");
        vm.prank(alice);
        vm.expectRevert(BatinPool.NullifierSpent.selector);
        pool.shield{value: 1 ether}(s.proof, s.args, s.ext);
    }

    // ============================================================ race cases (Spec v2.1 R1-R5)
    function test_R1_reclaimBeatsClaim() public {
        _toR2();
        _transact("reclaim", alice);
        Step memory s = _step("claim");
        vm.prank(mallory);
        vm.expectRevert(BatinPool.NullifierSpent.selector);
        pool.transact(s.proof, s.args, s.ext);
    }

    function test_R1_claimBeatsReclaim() public {
        _toR2();
        _transact("claim", mallory);
        Step memory s = _step("reclaim");
        vm.prank(alice);
        vm.expectRevert(BatinPool.NullifierSpent.selector);
        pool.transact(s.proof, s.args, s.ext);
    }

    function test_R2_doubleClaim() public {
        _toR2();
        _transact("claim", alice);
        Step memory s = _step("claim");
        vm.expectRevert(BatinPool.NullifierSpent.selector);
        pool.transact(s.proof, s.args, s.ext);
    }

    function test_R3_copiedProofCannotRedirect() public {
        _toR2();
        _transact("transferSei", alice);
        _transact("claim", alice);
        Step memory s = _step("unshieldUsdc");
        // Copy as-is from a non-relayer: rejected.
        vm.prank(mallory);
        vm.expectRevert(BatinPool.RelayerMismatch.selector);
        pool.emergencyExit(s.proof, s.args, s.ext);
        // Copy with relayer swapped to self: extDataHash changes, proof fails.
        BatinPool.ExtData memory e = _step("unshieldUsdc").ext;
        e.relayer = mallory;
        vm.prank(mallory);
        vm.expectRevert(BatinPool.InvalidProof.selector);
        pool.emergencyExit(s.proof, s.args, e);
        // Copy with recipient swapped.
        e = _step("unshieldUsdc").ext;
        e.recipient = mallory;
        vm.prank(RELAYER);
        vm.expectRevert(BatinPool.InvalidProof.selector);
        pool.emergencyExit(s.proof, s.args, e);
        // Real relayer still succeeds afterwards.
        _exit("unshieldUsdc", RELAYER);
    }

    function test_R4_frontRunClaimOnlyHelpsTheClaimer() public {
        _toR2();
        _transact("transferSei", alice);
        // Mallory copies bob's pending claim and lands it first, same block, identical calldata.
        _transact("claim", mallory);
        Step memory s = _step("claim");
        vm.expectRevert(BatinPool.NullifierSpent.selector);
        pool.transact(s.proof, s.args, s.ext);
        // The outputs are bob's notes regardless of who submitted: bob can still unshield them.
        _exit("unshieldUsdc", RELAYER);
        assertEq(usdc.balanceOf(RECIPIENT), 3_500_000);
        assertEq(usdc.balanceOf(mallory), 0);
    }

    function test_R5_oldRootsStayValid() public {
        _toR2();
        bytes32 r2 = pool.currentRoot();
        _transact("transferSei", alice);
        assertTrue(pool.isKnownRoot(r2));
        _transact("claim", alice); // proven against r2
    }

    // ============================================================ validation
    function test_shieldValidation() public {
        Step memory s = _step("shieldSei");
        vm.startPrank(alice);
        vm.expectRevert(BatinPool.BadLeafFee.selector);
        pool.shield{value: 0.5 ether}(s.proof, s.args, s.ext);
        vm.expectRevert(BatinPool.BadKind.selector);
        pool.transact(s.proof, s.args, s.ext); // a shield proof can't go through transact
        Step memory t = _step("shieldUsdc");
        vm.expectRevert(BatinPool.BadLeafFee.selector);
        pool.shield{value: 1}(t.proof, t.args, t.ext); // leafFeeWei is 0 here
        Step memory x = _step("transferUsdc");
        vm.expectRevert(BatinPool.BadAsset.selector);
        pool.shield(x.proof, x.args, x.ext);
        vm.stopPrank();
    }

    function test_proofBindingChecks() public {
        Step memory s = _step("shieldSei");
        vm.startPrank(alice);
        BatinPool.TxArgs memory a = _step("shieldSei").args;
        a.root = keccak256("nope");
        vm.expectRevert(BatinPool.UnknownRoot.selector);
        pool.shield{value: 1 ether}(s.proof, a, s.ext);
        a = _step("shieldSei").args; // fresh copy (memory structs alias)
        a.nullifiers[1] = a.nullifiers[0];
        vm.expectRevert(BatinPool.DuplicateNullifier.selector);
        pool.shield{value: 1 ether}(s.proof, a, s.ext);
        a = _step("shieldSei").args; // fresh copy (memory structs alias)
        a.nullifiers[0] = bytes32(uint256(a.nullifiers[0]) + R);
        vm.expectRevert(BatinPool.NotCanonical.selector);
        pool.shield{value: 1 ether}(s.proof, a, s.ext);
        a = _step("shieldSei").args; // fresh copy (memory structs alias)
        a.extAmount = 2 ether;
        vm.expectRevert(BatinPool.InvalidProof.selector);
        pool.shield{value: 2 ether}(s.proof, a, s.ext);
        BatinPool.ExtData memory e = _step("shieldSei").ext;
        e.encryptedOutput0 = bytes.concat(e.encryptedOutput0, hex"00");
        vm.expectRevert(BatinPool.BadCiphertext.selector);
        pool.shield{value: 1 ether}(s.proof, s.args, e);
        // Wrong chain: chainId is a public input taken from block.chainid.
        vm.chainId(1329);
        vm.expectRevert(BatinPool.InvalidProof.selector);
        pool.shield{value: 1 ether}(s.proof, s.args, s.ext);
        vm.stopPrank();
    }

    function test_feeWithoutRelayerRejected() public {
        _toR2();
        _transact("transferSei", alice);
        _transact("claim", alice);
        Step memory s = _step("unshieldUsdc");
        s.ext.relayer = address(0);
        vm.expectRevert(BatinPool.RelayerMismatch.selector);
        pool.emergencyExit(s.proof, s.args, s.ext);
    }

    function test_perDepositCap() public {
        _deployPool([uint256(0.5 ether), 500e6, 10_000 ether, 25_000e6]);
        Step memory s = _step("shieldSei");
        vm.prank(alice);
        vm.expectRevert(BatinPool.CapExceeded.selector);
        pool.shield{value: 1 ether}(s.proof, s.args, s.ext);
    }

    function test_poolCap() public {
        _deployPool([uint256(100 ether), 500e6, 10_000 ether, 5e6]);
        Step memory s = _step("shieldUsdc");
        vm.prank(alice);
        vm.expectRevert(BatinPool.CapExceeded.selector);
        pool.shield(s.proof, s.args, s.ext);
    }

    /// Caps measure internal backing, not raw balance: donations (and locked
    /// leaf fees) must not consume cap headroom or block shields.
    function test_poolCap_ignoresDonationsAndLeafFees() public {
        // Caps exactly fit the two shields below; leaf fee on.
        deployCodeTo(
            "BatinPool.sol:BatinPool",
            abi.encode(
                IJoinSplitVerifier(address(verifier)),
                USDC,
                asp,
                uint256(27),
                [uint256(100 ether), 500e6, 1 ether, 10e6],
                uint256(1000),
                uint256(0)
            ),
            TEST_POOL
        );
        pool = BatinPool(payable(TEST_POOL));
        // Donate far beyond both caps: USDC transfer + forced native.
        usdc.mint(mallory, 100e6);
        vm.prank(mallory);
        usdc.transfer(TEST_POOL, 100e6);
        vm.deal(TEST_POOL, 50 ether);
        // Both shields still land; backing hits the caps exactly while raw
        // balances are far above them (donations + leaf fees included).
        _shield("shieldSei", alice);
        _shield("shieldUsdc", alice);
        assertEq(pool.backingTotal(1), 1 ether);
        assertEq(pool.backingTotal(2), 10e6);
        assertEq(TEST_POOL.balance, 51 ether + 2000);
        assertEq(usdc.balanceOf(TEST_POOL), 110e6);
        // But real backing over the cap is still rejected.
        Step memory s = _step("shieldUsdcRefund");
        vm.prank(alice);
        vm.expectRevert(BatinPool.CapExceeded.selector);
        pool.shield{value: 1000}(s.proof, s.args, s.ext);
        // Refund frees backing headroom again (donations untouched).
        vm.prank(alice);
        pool.refund(1);
        assertEq(pool.backingTotal(2), 0);
        assertEq(usdc.balanceOf(TEST_POOL), 100e6, "only the donation remains");
    }

    // ============================================================ transfers out
    function test_failedNativeSendRevertsWholeTx() public {
        _toR2();
        _transact("transferSei", alice);
        _transact("claim", alice);
        _exit("unshieldUsdc", RELAYER);
        vm.etch(RECIPIENT, type(RejectingReceiver).runtimeCode);
        Step memory s = _step("unshieldSei");
        vm.expectRevert(BatinPool.TransferFailed.selector);
        pool.emergencyExit(s.proof, s.args, s.ext);
        assertFalse(pool.nullifierSpent(s.args.nullifiers[0]), "nothing spent on failure");
    }

    function test_reentrancyBlocked() public {
        _toR2();
        _transact("transferSei", alice);
        _transact("claim", alice);
        _exit("unshieldUsdc", RELAYER);
        _shield("shieldUsdcRefund", alice); // id 2 pending
        vm.etch(RECIPIENT, type(ReentrantReceiver).runtimeCode);
        _exit("unshieldSei", alice);
        ReentrantReceiver rr = ReentrantReceiver(payable(RECIPIENT));
        assertFalse(rr.reentered());
        assertEq(rr.lastError(), BatinPool.Reentrancy.selector);
        assertEq(uint256(pool.pendingTotal(2)), 2e6, "pending deposit untouched");
    }

    function test_usdcBalanceDeltaCheck() public {
        // Same storage layout, so balances/allowances survive the code swap.
        deployCodeTo("Mocks.sol:FeeOnTransferUSDC", USDC);
        Step memory s = _step("shieldUsdc");
        vm.prank(alice);
        vm.expectRevert(BatinPool.TransferFailed.selector);
        pool.shield(s.proof, s.args, s.ext);
    }

    function test_noOwnerSurface() public view {
        // The only privileged address is the ASP poster; tokens, verifier and caps are immutable.
        assertEq(pool.aspPoster(), asp);
        assertEq(address(pool.verifier()), address(verifier));
        assertEq(pool.usdc(), USDC);
        assertEq(pool.levels(), 27);
    }
}
