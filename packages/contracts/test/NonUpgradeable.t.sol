// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;
import {Test} from "forge-std/Test.sol";
import {BatinPool, IJoinSplitVerifier} from "../src/BatinPool.sol";
import {MockUSDC, AcceptAllVerifier} from "./mocks/Mocks.sol";
import {PoolParams} from "./PoolParams.sol";

/// Non-upgradeable core: no owner/pause/upgrade surface exists to test;
/// the only lifecycle lever is the immutable deposit sunset, which must
/// never trap approve/refund/transact/emergencyExit.
contract NonUpgradeableTest is Test, PoolParams {
    uint256 constant R = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    address asp = makeAddr("asp"); address alice = makeAddr("alice");
    uint256 salt;
    function _args(BatinPool p, int256 ext, uint256 count) internal returns (BatinPool.TxArgs memory a) {
        a.root = p.currentRoot();
        a.nullifiers = [bytes32(uint256(keccak256(abi.encode(++salt,"n0")))%R), bytes32(uint256(keccak256(abi.encode(++salt,"n1")))%R)];
        a.commitments = [bytes32(uint256(keccak256(abi.encode(++salt,"c0")))%R), bytes32(uint256(keccak256(abi.encode(++salt,"c1")))%R)];
        a.extAmount = ext; a.publicAssetId = 2; a.outputCount = count;
    }
    function _ext(address r) internal pure returns (BatinPool.ExtData memory) {
        bytes memory ct = new bytes(113); ct[0]=bytes1(0x01);
        return BatinPool.ExtData(r, address(0), ct, ct);
    }
    function test_sunset_closesDepositsOnly_neverTrapsExit() public {
        MockUSDC u = new MockUSDC();
        uint256 closeAt = block.timestamp + 31 days;
        BatinPool p = new BatinPool(_poolParams(IJoinSplitVerifier(address(new AcceptAllVerifier())), address(u), 6, _defaultCaps(), 0, closeAt));
        u.mint(alice, 100e6); vm.prank(alice); u.approve(address(p), type(uint256).max);
        BatinPool.Proof memory proof;
        BatinPool.TxArgs memory a = _args(p, 10e6, 1);
        vm.prank(alice); p.shield(proof, a, _ext(address(0)));
        BatinPool.TxArgs memory a2 = _args(p, 10e6, 1);
        vm.prank(alice); p.shield(proof, a2, _ext(address(0)));
        vm.warp(closeAt);
        BatinPool.TxArgs memory a3 = _args(p, 10e6, 1);
        vm.prank(alice); vm.expectRevert(BatinPool.DepositsClosed.selector);
        p.shield(proof, a3, _ext(address(0)));
        BatinPool.TxArgs memory t = _args(p, 0, 2); t.publicAssetId = 0;
        p.transact(proof, t, _ext(address(0)));
        BatinPool.TxArgs memory e = _args(p, -10e6, 0);
        p.emergencyExit(proof, e, _ext(alice));
        BatinPool.TxArgs memory e2 = _args(p, -10e6, 0);
        p.emergencyExit(proof, e2, _ext(alice));
        assertEq(u.balanceOf(alice), 100e6, "full balance exited after sunset");
    }
    function test_constructor_rejectsZeroRolesAndPastSunset() public {
        MockUSDC u = new MockUSDC(); AcceptAllVerifier v = new AcceptAllVerifier();
        uint256[4] memory caps = [uint256(1 ether),500e6,10 ether,25_000e6];
        vm.expectRevert(BatinPool.BadConstructor.selector);
        new BatinPool(_poolParams(IJoinSplitVerifier(address(0)), address(u), 6, caps, 0, 0));
        vm.expectRevert(BatinPool.BadConstructor.selector);
        new BatinPool(_poolParams(IJoinSplitVerifier(address(v)), address(0), 6, caps, 0, 0));
        vm.expectRevert(BatinPool.BadConstructor.selector);
        new BatinPool(_poolParams(IJoinSplitVerifier(address(v)), address(u), 6, caps, 0, block.timestamp));
    }
}
