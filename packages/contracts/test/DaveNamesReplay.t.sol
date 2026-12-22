// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {Test} from "forge-std/Test.sol";
import {BatinNames} from "../src/BatinNames.sol";
import {BabyJubJub} from "../src/BabyJubJub.sol";

/// Dave #2: name claim/move signatures are domain-separated
/// (label || chainid || contract || node || nonce). A signature must not
/// replay across chains, across name-contract instances, from claim to
/// move, or after a move bumps the nonce.
contract DaveNamesReplayTest is Test {
    uint256 constant SK = 7;
    uint256 constant OWNER = 777;
    BatinNames names;
    uint256 viewX; uint256 viewY;

    function setUp() public {
        names = new BatinNames();
        (uint256 bx, uint256 by) = BabyJubJub.base();
        (viewX, viewY) = BabyJubJub.mul(bx, by, SK);
    }

    function _sign(BatinNames target, string memory label, string memory name, uint256 ownerPub,
        uint256 px, uint256 py, uint256 nonce) internal view returns (uint256 rx, uint256 ry, uint256 s)
    {
        uint256 k = 424242;
        (uint256 bx, uint256 by) = BabyJubJub.base();
        (rx, ry) = BabyJubJub.mul(bx, by, k);
        uint256 e = _challenge(target, label, name, ownerPub, px, py, nonce, rx, ry);
        if (e == 0) e = 1;
        s = addmod(k, mulmod(e, SK, BabyJubJub.L), BabyJubJub.L);
    }

    function _challenge(BatinNames target, string memory label, string memory name, uint256 ownerPub,
        uint256 px, uint256 py, uint256 nonce, uint256 rx, uint256 ry) internal view returns (uint256 e)
    {
        bytes32 domain = keccak256(abi.encode(label, block.chainid, address(target), keccak256(bytes(name)), nonce));
        e = uint256(keccak256(abi.encode(domain, ownerPub, px, py, rx, ry))) % BabyJubJub.L;
    }

    function test_claimSigNotReplayableAcrossChainOrContract() public {
        (uint256 rx, uint256 ry, uint256 s) = _sign(names, "batin-name-v1", "ada", OWNER, viewX, viewY, 0);
        // Other chain: same sig, different chainid domain.
        vm.chainId(block.chainid + 1);
        vm.expectRevert(BatinNames.BadSignature.selector);
        names.claim("ada", OWNER, viewX, viewY, rx, ry, s);
        vm.chainId(block.chainid - 1);
        // Other contract instance on same chain.
        BatinNames other = new BatinNames();
        vm.expectRevert(BatinNames.BadSignature.selector);
        other.claim("ada", OWNER, viewX, viewY, rx, ry, s);
        // Intended target still accepts exactly once.
        names.claim("ada", OWNER, viewX, viewY, rx, ry, s);
        vm.expectRevert(BatinNames.Taken.selector);
        names.claim("ada", OWNER, viewX, viewY, rx, ry, s);
    }

    function test_claimSigNotUsableAsMove_andMoveReplayAfterNonceBump() public {
        (uint256 rx, uint256 ry, uint256 s) = _sign(names, "batin-name-v1", "ada", OWNER, viewX, viewY, 0);
        names.claim("ada", OWNER, viewX, viewY, rx, ry, s);
        // Claim label != move label.
        vm.expectRevert(BatinNames.BadSignature.selector);
        names.move("ada", OWNER, viewX, viewY, rx, ry, s);
        // Legit move (nonce 0) to a new ownerPub, same view key.
        (uint256 mrx, uint256 mry, uint256 ms) = _sign(names, "batin-name-move-v1", "ada", 888, viewX, viewY, 0);
        names.move("ada", 888, viewX, viewY, mrx, mry, ms);
        // Replay of the same move sig now fails: nonce bumped to 1.
        vm.expectRevert(BatinNames.BadSignature.selector);
        names.move("ada", 888, viewX, viewY, mrx, mry, ms);
        // And the original claim sig cannot resurrect the old record.
        vm.expectRevert(BatinNames.Taken.selector);
        names.claim("ada", OWNER, viewX, viewY, rx, ry, s);
    }
}
