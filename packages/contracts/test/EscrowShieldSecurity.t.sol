// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test, console} from "forge-std/Test.sol";
import {EscrowShield, EscrowShieldFactory, IBatinPoolShield} from "../src/EscrowShield.sol";
import {MockToken, MockPoseidon5, MockPool} from "./EscrowShield.t.sol";

/// @notice Regression test for the sweep/refund fee drain.
/// @dev Pre-fix PoC (run against main 302c2df, fee paid at sweep time +
///      permissionless immediate refund): escrow funded 100 USDC, attacker
///      looped sweep(net = gross - 1 USDC cap fee) -> refund() 50 times.
///      Result: attacker 50_000_000, escrow 50_000_000, pool 0 — half the
///      receiver's money extracted, note never approved, loop continues
///      at 2%/round below 50 USDC until dust.
///      Post-fix the same loop extracts nothing: the fee is reserved until
///      pool approval, immediate refund is timelocked, and the eventual
///      refund restores the gross amount (fee forfeited).
contract EscrowShieldSecurityTest is Test {
    uint256 constant TAG = 12345;
    uint256 constant OWNER = 777;
    uint256 constant BLINDING = 999;
    MockToken token;
    MockPoseidon5 poseidon;
    MockPool pool;
    EscrowShieldFactory factory;
    address attacker = address(0xBAD);

    function setUp() public {
        token = new MockToken();
        poseidon = new MockPoseidon5();
        pool = new MockPool(token);
        factory = new EscrowShieldFactory(address(pool), address(token), address(poseidon), TAG);
    }

    function _args(uint256 net) internal view returns (IBatinPoolShield.TxArgs memory args) {
        uint256[5] memory input = [TAG, 2, net, OWNER, BLINDING];
        args.commitments[0] = bytes32(poseidon.poseidon(input));
        args.extAmount = int256(net);
        args.publicAssetId = 2;
    }

    function test_sweepRefundLoopExtractsNothing() public {
        address escrow = factory.deploy(OWNER, 0);
        token.mint(escrow, 100_000_000); // receiver is owed 100 USDC
        IBatinPoolShield.Proof memory proof;
        IBatinPoolShield.ExtData memory ext;
        IBatinPoolShield.TxArgs memory args = _args(99_000_000);

        for (uint256 i; i < 50; ++i) {
            // Same shape as the PoC: gross 100, fee at the 1 USDC cap.
            vm.prank(attacker);
            uint256 id = EscrowShield(escrow).sweep(proof, args, ext, BLINDING, 1_000_000);
            assertEq(token.balanceOf(attacker), 0, "no fee while pending");
            // The loop's second half is blocked both ways while pending:
            vm.prank(attacker);
            vm.expectRevert(); // RefundTooEarly
            EscrowShield(escrow).refund(id);
            vm.prank(attacker);
            vm.expectRevert(EscrowShield.NotApproved.selector);
            EscrowShield(escrow).claimFee(id);
            // Even waiting out the timelock only restores the gross amount.
            vm.warp(block.timestamp + 7 days);
            vm.prank(attacker);
            EscrowShield(escrow).refund(id);
            assertEq(token.balanceOf(escrow), 100_000_000, "gross restored every round");
            assertEq(token.balanceOf(attacker), 0, "fee forfeited on refund");
        }

        console.log("attacker USDC (6dp):", token.balanceOf(attacker));
        console.log("escrow   USDC (6dp):", token.balanceOf(escrow));
        console.log("pool     USDC (6dp):", token.balanceOf(address(pool)));
        assertEq(token.balanceOf(attacker), 0);
        assertEq(token.balanceOf(escrow), 100_000_000);
        assertEq(token.balanceOf(address(pool)), 0);
        assertEq(EscrowShield(escrow).reservedFees(), 0);
    }
}
