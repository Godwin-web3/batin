// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {Test} from "forge-std/Test.sol";
import {EscrowShield, EscrowShieldFactory, IBatinPoolShield, IPoseidon5} from "../src/EscrowShield.sol";
import {Poseidon5Fixture} from "./Poseidon5Fixture.sol";
import {BabyJubJub} from "../src/BabyJubJub.sol";
import {MockToken, MockPool} from "./EscrowShield.t.sol";
/// Regression: old sweep/refund drain needed a pending state + refund.
/// Instant shield has neither: one sweep, fee capped, money in pool.
contract EscrowShieldSecurityTest is Test {
    function test_noRefundLoopSurface() public {
        MockToken token = new MockToken(); IPoseidon5 poseidon = IPoseidon5(Poseidon5Fixture.deploy());
        MockPool pool = new MockPool(token);
        EscrowShieldFactory factory = new EscrowShieldFactory(address(pool), 2, address(token), 1_000_000, address(poseidon));
        (uint256 bx, uint256 by) = BabyJubJub.base();
        (uint256 vx, uint256 vy) = BabyJubJub.mul(bx, by, 7);
        address escrow = factory.deploy(777, vx, vy, 0);
        token.mint(escrow, 100_000_000);
        IBatinPoolShield.TxArgs memory args;
        uint256[5] memory input = [factory.tagCommitment(), 2, 99_000_000, 777, 999];
        args.commitments[0] = bytes32(poseidon.poseidon(input));
        args.extAmount = 99_000_000; args.publicAssetId = 2; args.outputCount = 1;
        IBatinPoolShield.Proof memory proof; IBatinPoolShield.ExtData memory ext;
        address attacker = address(0xBAD);
        vm.prank(attacker);
        EscrowShield(escrow).sweep(proof, args, ext, 999, 1_000_000);
        assertEq(token.balanceOf(address(pool)), 99_000_000);
        assertEq(token.balanceOf(attacker), 1_000_000); // capped fee once, no loop
        assertEq(token.balanceOf(escrow), 0);
    }
}
