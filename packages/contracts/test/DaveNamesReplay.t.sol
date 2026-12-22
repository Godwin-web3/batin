// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {Test} from "forge-std/Test.sol";
import {BatinNames} from "../src/BatinNames.sol";
import {BabyJubJub} from "../src/BabyJubJub.sol";

/// Dave #2: name claim/move signatures are domain-separated
/// (label || chainid || contract || node || nonce). A signature must not
/// replay across chains, across name-contract instances, from claim to
/// move, or after a move bumps the nonce.
/// Audit 2026-12-22: signatures are by the AUTH key (SK_AUTH), never the
/// viewing key (SK_VIEW). A view-key signature must not claim or move.
contract DaveNamesReplayTest is Test {
    uint256 constant SK_AUTH = 7;
    uint256 constant SK_VIEW = 11;
    uint256 constant OWNER = 777;
    BatinNames names;
    uint256 viewX; uint256 viewY;
    uint256 authX; uint256 authY;

    function setUp() public {
        names = new BatinNames(new BatinNames.Seed[](0));
        (uint256 bx, uint256 by) = BabyJubJub.base();
        (viewX, viewY) = BabyJubJub.mul(bx, by, SK_VIEW);
        (authX, authY) = BabyJubJub.mul(bx, by, SK_AUTH);
    }

    struct SignArgs {
        BatinNames target; string label; string name; uint256 ownerPub;
        uint256 px; uint256 py; uint256 ax; uint256 ay; uint256 nonce; uint256 sk;
    }
    function _sign(SignArgs memory a) internal view returns (uint256 rx, uint256 ry, uint256 s) {
        uint256 k = 424242;
        (uint256 bx, uint256 by) = BabyJubJub.base();
        (rx, ry) = BabyJubJub.mul(bx, by, k);
        bytes32 domain = keccak256(abi.encode(a.label, block.chainid, address(a.target), keccak256(bytes(a.name)), a.nonce));
        uint256 e = uint256(keccak256(abi.encode(domain, a.ownerPub, a.px, a.py, a.ax, a.ay, rx, ry))) % BabyJubJub.L;
        if (e == 0) e = 1;
        s = addmod(k, mulmod(e, a.sk, BabyJubJub.L), BabyJubJub.L);
    }
    function _args(string memory label, uint256 ownerPub, uint256 nonce, uint256 sk)
        internal view returns (SignArgs memory)
    {
        return SignArgs(names, label, "ada", ownerPub, viewX, viewY, authX, authY, nonce, sk);
    }

    function test_claimSigNotReplayableAcrossChainOrContract() public {
        (uint256 rx, uint256 ry, uint256 s) =
            _sign(_args("batin-name-v2", OWNER, 0, SK_AUTH));
        vm.chainId(block.chainid + 1);
        vm.expectRevert(BatinNames.BadSignature.selector);
        names.claim("ada", OWNER, viewX, viewY, authX, authY, rx, ry, s);
        vm.chainId(block.chainid - 1);
        BatinNames other = new BatinNames(new BatinNames.Seed[](0));
        vm.expectRevert(BatinNames.BadSignature.selector);
        other.claim("ada", OWNER, viewX, viewY, authX, authY, rx, ry, s);
        names.claim("ada", OWNER, viewX, viewY, authX, authY, rx, ry, s);
        vm.expectRevert(BatinNames.Taken.selector);
        names.claim("ada", OWNER, viewX, viewY, authX, authY, rx, ry, s);
    }

    function test_claimSigNotUsableAsMove_andMoveReplayAfterNonceBump() public {
        (uint256 rx, uint256 ry, uint256 s) =
            _sign(_args("batin-name-v2", OWNER, 0, SK_AUTH));
        names.claim("ada", OWNER, viewX, viewY, authX, authY, rx, ry, s);
        vm.expectRevert(BatinNames.BadSignature.selector);
        names.move("ada", OWNER, viewX, viewY, authX, authY, rx, ry, s);
        (uint256 mrx, uint256 mry, uint256 ms) =
            _sign(_args("batin-name-move-v2", 888, 0, SK_AUTH));
        names.move("ada", 888, viewX, viewY, authX, authY, mrx, mry, ms);
        vm.expectRevert(BatinNames.BadSignature.selector);
        names.move("ada", 888, viewX, viewY, authX, authY, mrx, mry, ms);
        vm.expectRevert(BatinNames.Taken.selector);
        names.claim("ada", OWNER, viewX, viewY, authX, authY, rx, ry, s);
    }

    /// The viewing key alone must never claim or move a name.
    function test_viewKeyCannotClaimOrMove() public {
        (uint256 rx, uint256 ry, uint256 s) =
            _sign(_args("batin-name-v2", OWNER, 0, SK_VIEW));
        vm.expectRevert(BatinNames.BadSignature.selector);
        names.claim("ada", OWNER, viewX, viewY, authX, authY, rx, ry, s);
        // Legit auth claim, then view-key move attempt fails.
        (uint256 arx, uint256 ary, uint256 as_) =
            _sign(_args("batin-name-v2", OWNER, 0, SK_AUTH));
        names.claim("ada", OWNER, viewX, viewY, authX, authY, arx, ary, as_);
        (uint256 mrx, uint256 mry, uint256 ms) =
            _sign(_args("batin-name-move-v2", 999, 0, SK_VIEW));
        vm.expectRevert(BatinNames.BadSignature.selector);
        names.move("ada", 999, viewX, viewY, authX, authY, mrx, mry, ms);
    }
}
