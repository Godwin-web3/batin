// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {BatinNames} from "../src/BatinNames.sol";
import {BabyJubJub} from "../src/BabyJubJub.sol";

/// @notice The contract accepts a signature produced by packages/sdk/src/name.ts
///         (auth key, not view key) and nobody else's. Reserved official names
///         are constructor-seeded; there is no admin key.
contract BatinNamesTest is Test {
    BatinNames names;
    string json;
    address constant ADDR = address(0x00000000000000000000000000000000ba710002);

    function setUp() public {
        // Seed "batin" to the vector claim record so reserved-name behaviour
        // is exercised on the same deployment the SDK vectors target.
        json = vm.readFile("../../test-vectors/name-claim.json");
        BatinNames.Seed[] memory seeds = new BatinNames.Seed[](1);
        seeds[0] = BatinNames.Seed(
            "batin", _u(".claim.ownerPub"), _u(".claim.viewX"), _u(".claim.viewY"),
            _u(".claim.authX"), _u(".claim.authY")
        );
        deployCodeTo("BatinNames.sol:BatinNames", abi.encode(seeds), ADDR);
        names = BatinNames(ADDR);
    }

    function _u(string memory key) private view returns (uint256) {
        return vm.parseJsonUint(json, key);
    }

    function _claimAda() private {
        names.claim(
            "ada", _u(".claim.ownerPub"), _u(".claim.viewX"), _u(".claim.viewY"),
            _u(".claim.authX"), _u(".claim.authY"),
            _u(".claim.sigRx"), _u(".claim.sigRy"), _u(".claim.sigS")
        );
    }

    function test_claim_then_resolve() public {
        _claimAda();
        (uint256 owner, uint256 x, uint256 y) = names.resolve("ada");
        assertEq(owner, _u(".claim.ownerPub"));
        assertEq(x, _u(".claim.viewX"));
        assertEq(y, _u(".claim.viewY"));
        (uint256 ax, uint256 ay) = names.resolveAuth("ada");
        assertEq(ax, _u(".claim.authX"));
        assertEq(ay, _u(".claim.authY"));
        // Signer is the auth point, not the view point.
        assertTrue(ax != x || ay != y);
    }

    function test_second_claim_is_refused() public {
        _claimAda();
        vm.expectRevert(BatinNames.Taken.selector);
        _claimAda();
    }

    function test_bad_signature_is_refused() public {
        vm.expectRevert(BatinNames.BadSignature.selector);
        names.claim(
            "ada", _u(".claim.ownerPub"), _u(".claim.viewX"), _u(".claim.viewY"),
            _u(".claim.authX"), _u(".claim.authY"),
            _u(".claim.sigRx"), _u(".claim.sigRy"), _u(".claim.sigS") - 1
        );
    }

    function test_move_replaces_the_address_and_rotates_auth() public {
        _claimAda();
        names.move(
            "ada", _u(".move.ownerPub"), _u(".move.viewX"), _u(".move.viewY"),
            _u(".move.authX"), _u(".move.authY"),
            _u(".move.sigRx"), _u(".move.sigRy"), _u(".move.sigS")
        );
        (uint256 owner, uint256 x,) = names.resolve("ada");
        assertEq(owner, _u(".move.ownerPub"));
        assertEq(x, _u(".move.viewX"));
        (uint256 ax,) = names.resolveAuth("ada");
        assertEq(ax, _u(".move.authX"));
    }

    function test_reserved_names_cannot_be_claimed_but_seeded_resolves() public {
        // Seeded official name resolves from block one.
        (uint256 owner,,) = names.resolve("batin");
        assertEq(owner, _u(".claim.ownerPub"));
        assertTrue(names.isReserved("batin"));
        assertTrue(names.isReserved("support"));
        assertTrue(names.isReserved("admin"));
        assertFalse(names.isReserved("ada"));
        // Even a perfectly signed claim for a reserved name is refused.
        vm.expectRevert(BatinNames.Reserved.selector);
        names.claim(
            "support", _u(".claim.ownerPub"), _u(".claim.viewX"), _u(".claim.viewY"),
            _u(".claim.authX"), _u(".claim.authY"),
            _u(".claim.sigRx"), _u(".claim.sigRy"), _u(".claim.sigS")
        );
        vm.expectRevert(BatinNames.Reserved.selector);
        names.claim(
            "batin", _u(".claim.ownerPub"), _u(".claim.viewX"), _u(".claim.viewY"),
            _u(".claim.authX"), _u(".claim.authY"),
            _u(".claim.sigRx"), _u(".claim.sigRy"), _u(".claim.sigS")
        );
    }

    function test_bad_seeds_revert() public {
        BatinNames.Seed[] memory dup = new BatinNames.Seed[](2);
        dup[0] = BatinNames.Seed("batin", 777, _u(".claim.viewX"), _u(".claim.viewY"), _u(".claim.authX"), _u(".claim.authY"));
        dup[1] = dup[0];
        vm.expectRevert(BatinNames.BadSeed.selector);
        new BatinNames(dup);
        BatinNames.Seed[] memory badPoint = new BatinNames.Seed[](1);
        badPoint[0] = BatinNames.Seed("batin", 777, 1, 1, _u(".claim.authX"), _u(".claim.authY"));
        vm.expectRevert(BatinNames.BadSeed.selector);
        new BatinNames(badPoint);
        BatinNames.Seed[] memory tooMany = new BatinNames.Seed[](65);
        vm.expectRevert(BatinNames.BadSeed.selector);
        new BatinNames(tooMany);
    }

    function test_identity_and_base_are_on_the_curve() public view {
        assertTrue(BabyJubJub.onCurve(0, 1));
        (uint256 x, uint256 y) = BabyJubJub.base();
        assertTrue(BabyJubJub.onCurve(x, y));
        assertTrue(BabyJubJub.inSubgroup(x, y));
    }
}
