// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {BabyJubJub} from "../src/BabyJubJub.sol";
import {BatinNames} from "../src/BatinNames.sol";

/// @notice Differential tests for the extended-coordinate BabyJubJub
///         arithmetic against the previous affine formulas (two modexp
///         inversions per addition), kept here as the reference.
contract BabyJubJubTest is Test {
    uint256 internal constant Q = BabyJubJub.Q;
    uint256 internal constant A = BabyJubJub.A;
    uint256 internal constant D = BabyJubJub.D;

    function _inv(uint256 a) private view returns (uint256) {
        bytes memory data = abi.encode(32, 32, 32, a, Q - 2, Q);
        (bool ok, bytes memory out) = address(0x05).staticcall(data);
        require(ok, "modexp");
        return abi.decode(out, (uint256));
    }

    function _sub(uint256 a, uint256 b) private pure returns (uint256) {
        return addmod(a, Q - (b % Q), Q);
    }

    function _addRef(uint256 x1, uint256 y1, uint256 x2, uint256 y2)
        private
        view
        returns (uint256 x3, uint256 y3)
    {
        uint256 x1x2 = mulmod(x1, x2, Q);
        uint256 y1y2 = mulmod(y1, y2, Q);
        uint256 dxy = mulmod(D, mulmod(x1x2, y1y2, Q), Q);
        x3 = mulmod(addmod(mulmod(x1, y2, Q), mulmod(y1, x2, Q), Q), _inv(addmod(1, dxy, Q)), Q);
        y3 = mulmod(_sub(y1y2, mulmod(A, x1x2, Q)), _inv(_sub(1, dxy)), Q);
    }

    function _mulRef(uint256 x, uint256 y, uint256 s) private view returns (uint256 rx, uint256 ry) {
        rx = 0;
        ry = 1;
        uint256 bx = x;
        uint256 by = y;
        while (s != 0) {
            if ((s & 1) == 1) (rx, ry) = _addRef(rx, ry, bx, by);
            (bx, by) = _addRef(bx, by, bx, by);
            s >>= 1;
        }
    }

    function testFuzz_mul_matches_affine_reference(uint64 s) public view {
        (uint256 gx, uint256 gy) = BabyJubJub.base();
        (uint256 x, uint256 y) = BabyJubJub.mul(gx, gy, s);
        (uint256 rx, uint256 ry) = _mulRef(gx, gy, s);
        assertEq(x, rx);
        assertEq(y, ry);
        assertTrue(BabyJubJub.onCurve(x, y));
    }

    function testFuzz_add_matches_affine_reference(uint32 a, uint32 b) public view {
        (uint256 gx, uint256 gy) = BabyJubJub.base();
        (uint256 x1, uint256 y1) = BabyJubJub.mul(gx, gy, a);
        (uint256 x2, uint256 y2) = BabyJubJub.mul(gx, gy, b);
        (uint256 x, uint256 y) = BabyJubJub.add(x1, y1, x2, y2);
        (uint256 rx, uint256 ry) = _addRef(x1, y1, x2, y2);
        assertEq(x, rx);
        assertEq(y, ry);
        // Commutativity and identity.
        (uint256 cx, uint256 cy) = BabyJubJub.add(x2, y2, x1, y1);
        assertEq(x, cx);
        assertEq(y, cy);
        (uint256 ix, uint256 iy) = BabyJubJub.add(x1, y1, 0, 1);
        assertEq(ix, x1);
        assertEq(iy, y1);
    }

    function testFuzz_full_scalar_stays_on_curve_and_in_subgroup(uint256 s) public view {
        s = bound(s, 1, BabyJubJub.L - 1);
        (uint256 gx, uint256 gy) = BabyJubJub.base();
        (uint256 x, uint256 y) = BabyJubJub.mul(gx, gy, s);
        assertTrue(BabyJubJub.onCurve(x, y));
        assertTrue(BabyJubJub.inSubgroup(x, y));
        // (L - s) * G is the negation: same y, negated x; sum is identity.
        (uint256 nx, uint256 ny) = BabyJubJub.mul(gx, gy, BabyJubJub.L - s);
        assertEq(ny, y);
        assertEq(nx, (Q - x) % Q);
        (uint256 zx, uint256 zy) = BabyJubJub.add(x, y, nx, ny);
        assertEq(zx, 0);
        assertEq(zy, 1);
    }

    function test_small_order_and_invalid_points() public view {
        // Identity and the order-2 point (0, -1) are on curve; only the
        // identity is in the prime-order subgroup check sense used here
        // (L is odd, so L*(0,-1) = (0,-1), not identity).
        assertTrue(BabyJubJub.onCurve(0, 1));
        assertTrue(BabyJubJub.onCurve(0, Q - 1));
        assertFalse(BabyJubJub.inSubgroup(0, Q - 1));
        assertTrue(BabyJubJub.inSubgroup(0, 1));
        // Off-curve and out-of-field points are rejected by onCurve.
        assertFalse(BabyJubJub.onCurve(1, 1));
        assertFalse(BabyJubJub.onCurve(Q, 1));
        assertFalse(BabyJubJub.onCurve(1, Q));
        (uint256 gx, uint256 gy) = BabyJubJub.base();
        assertFalse(BabyJubJub.onCurve(gx, addmod(gy, 1, Q)));
        // L * G = identity, (L+1) * G = G.
        (uint256 zx, uint256 zy) = BabyJubJub.mul(gx, gy, BabyJubJub.L);
        assertEq(zx, 0);
        assertEq(zy, 1);
        (uint256 ox, uint256 oy) = BabyJubJub.mul(gx, gy, BabyJubJub.L + 1);
        assertEq(ox, gx);
        assertEq(oy, gy);
    }

    /// @notice The regression that matters: a current-format claim must fit
    ///         Sei Atlantic-2's 12.5m block gas limit with wide margin.
    function test_claim_gas_well_under_sei_block_limit() public {
        string memory json = vm.readFile("../../test-vectors/name-claim.json");
        address addr = address(0x00000000000000000000000000000000ba710002);
        deployCodeTo("BatinNames.sol:BatinNames", abi.encode(new BatinNames.Seed[](0)), addr);
        BatinNames names = BatinNames(addr);
        uint256 g0 = gasleft();
        names.claim(
            "ada",
            vm.parseJsonUint(json, ".claim.ownerPub"),
            vm.parseJsonUint(json, ".claim.viewX"),
            vm.parseJsonUint(json, ".claim.viewY"),
            vm.parseJsonUint(json, ".claim.authX"),
            vm.parseJsonUint(json, ".claim.authY"),
            vm.parseJsonUint(json, ".claim.sigRx"),
            vm.parseJsonUint(json, ".claim.sigRy"),
            vm.parseJsonUint(json, ".claim.sigS")
        );
        uint256 used = g0 - gasleft();
        emit log_named_uint("claim gas", used);
        assertLt(used, 2_500_000);
    }
}
