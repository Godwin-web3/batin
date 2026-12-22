// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {BatinNames} from "../src/BatinNames.sol";
import {BabyJubJub} from "../src/BabyJubJub.sol";

/// @notice The contract accepts a signature produced by packages/sdk/src/name.ts and nobody else's.
contract BatinNamesTest is Test {
    BatinNames names;
    string json;

    function setUp() public {
        deployCodeTo("BatinNames.sol:BatinNames", address(0x00000000000000000000000000000000ba710002));
        names = BatinNames(address(0x00000000000000000000000000000000ba710002));
        json = vm.readFile("../../test-vectors/name-claim.json");
    }

    function _u(string memory key) private view returns (uint256) {
        return vm.parseJsonUint(json, key);
    }

    function test_claim_then_resolve() public {
        names.claim("ada", _u(".claim.ownerPub"), _u(".claim.viewX"), _u(".claim.viewY"), _u(".claim.sigRx"), _u(".claim.sigRy"), _u(".claim.sigS"));
        (uint256 owner, uint256 x, uint256 y) = names.resolve("ada");
        assertEq(owner, _u(".claim.ownerPub"));
        assertEq(x, _u(".claim.viewX"));
        assertEq(y, _u(".claim.viewY"));
    }

    function test_second_claim_is_refused() public {
        names.claim("ada", _u(".claim.ownerPub"), _u(".claim.viewX"), _u(".claim.viewY"), _u(".claim.sigRx"), _u(".claim.sigRy"), _u(".claim.sigS"));
        vm.expectRevert(BatinNames.Taken.selector);
        names.claim("ada", _u(".claim.ownerPub"), _u(".claim.viewX"), _u(".claim.viewY"), _u(".claim.sigRx"), _u(".claim.sigRy"), _u(".claim.sigS"));
    }

    function test_bad_signature_is_refused() public {
        vm.expectRevert(BatinNames.BadSignature.selector);
        names.claim("ada", _u(".claim.ownerPub"), _u(".claim.viewX"), _u(".claim.viewY"), _u(".claim.sigRx"), _u(".claim.sigRy"), _u(".claim.sigS") - 1);
    }

    function test_move_replaces_the_address() public {
        names.claim("ada", _u(".claim.ownerPub"), _u(".claim.viewX"), _u(".claim.viewY"), _u(".claim.sigRx"), _u(".claim.sigRy"), _u(".claim.sigS"));
        names.move("ada", _u(".move.ownerPub"), _u(".move.viewX"), _u(".move.viewY"), _u(".move.sigRx"), _u(".move.sigRy"), _u(".move.sigS"));
        (uint256 owner, uint256 x,) = names.resolve("ada");
        assertEq(owner, _u(".move.ownerPub"));
        assertEq(x, _u(".move.viewX"));
    }

    function test_identity_and_base_are_on_the_curve() public view {
        assertTrue(BabyJubJub.onCurve(0, 1));
        (uint256 x, uint256 y) = BabyJubJub.base();
        assertTrue(BabyJubJub.onCurve(x, y));
        assertTrue(BabyJubJub.inSubgroup(x, y));
    }
}
