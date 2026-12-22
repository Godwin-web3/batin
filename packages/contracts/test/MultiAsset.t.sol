// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {BatinPool, IJoinSplitVerifier} from "../src/BatinPool.sol";
import {EscrowShield, EscrowShieldFactory, IBatinPoolShield, IPoseidon5} from "../src/EscrowShield.sol";
import {BabyJubJub} from "../src/BabyJubJub.sol";
import {MockUSDC, AcceptAllVerifier, FeeOnTransferUSDC} from "./mocks/Mocks.sol";
import {Poseidon5Fixture} from "./Poseidon5Fixture.sol";

/// @notice Shared multi-asset pool: USDC(2) + USDG(3) + cNGN(4) in one tree,
///         native(1) omitted (mainnet shape). Accept-all verifier: these
///         tests pin the CONTRACT's allowlist/caps/backing; same-asset
///         conservation inside a proof is the circuit's job (single private
///         tokenId, see docs/multi-asset-pool.md) and is covered by the
///         real-proof flow in BatinPool.t.sol.
contract MultiAssetTest is Test {
    uint256 constant R = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address relayer = makeAddr("relayer");
    uint256 salt;

    MockUSDC usdc;
    MockUSDC usdg;
    MockUSDC cngn;
    BatinPool pool;

    function _assets() internal view returns (BatinPool.AssetConfig[] memory a) {
        a = new BatinPool.AssetConfig[](3);
        a[0] = BatinPool.AssetConfig(2, address(usdc), 100e6, 1_000e6, 1e6);
        a[1] = BatinPool.AssetConfig(3, address(usdg), 100e6, 1_000e6, 1e6);
        a[2] = BatinPool.AssetConfig(4, address(cngn), 5_000_000e6, 50_000_000e6, 500e6);
    }

    function setUp() public {
        usdc = new MockUSDC();
        usdg = new MockUSDC(); // 6dp stand-ins; identity is the address
        cngn = new MockUSDC();
        pool = new BatinPool(BatinPool.Params(
            IJoinSplitVerifier(address(new AcceptAllVerifier())), 6, _assets(), 0, 0, "testnet unaudited"));
        MockUSDC[3] memory toks = [usdc, usdg, cngn];
        for (uint256 i; i < 3; i++) {
            toks[i].mint(alice, 100_000_000e6);
            vm.prank(alice);
            toks[i].approve(address(pool), type(uint256).max);
        }
    }

    function _args(uint256 asset, int256 ext, uint256 fee, uint256 count)
        internal
        returns (BatinPool.TxArgs memory a)
    {
        a.root = pool.currentRoot();
        a.nullifiers = [bytes32(uint256(keccak256(abi.encode(++salt, "n0"))) % R),
            bytes32(uint256(keccak256(abi.encode(++salt, "n1"))) % R)];
        a.commitments = [bytes32(uint256(keccak256(abi.encode(++salt, "c0"))) % R),
            bytes32(uint256(keccak256(abi.encode(++salt, "c1"))) % R)];
        a.extAmount = ext;
        a.fee = fee;
        a.publicAssetId = asset;
        a.outputCount = count;
    }

    function _ext(address recipient, address rel) internal pure returns (BatinPool.ExtData memory) {
        bytes memory ct = new bytes(113);
        ct[0] = 0x01;
        return BatinPool.ExtData(recipient, rel, ct, ct);
    }

    function _shield(uint256 asset, uint256 amount) internal {
        BatinPool.Proof memory proof;
        BatinPool.TxArgs memory a = _args(asset, int256(amount), 0, 1);
        vm.prank(alice);
        pool.shield(proof, a, _ext(address(0), address(0)));
    }

    // ------------------------------------------------------------ registry
    function test_registryViews() public view {
        assertEq(pool.assetCount(), 3);
        assertEq(pool.assetIds(0), 2);
        assertEq(pool.assetIds(2), 4);
        assertEq(pool.assetToken(2), address(usdc));
        assertEq(pool.assetToken(3), address(usdg));
        assertEq(pool.assetToken(4), address(cngn));
        assertEq(pool.assetToken(1), address(0), "native not allowlisted");
        assertEq(pool.assetConfig(99).maxDeposit, 0, "unknown id reads empty");
        assertEq(pool.assetConfig(4).minDeposit, 500e6);
    }

    function test_constructorGuards() public {
        AcceptAllVerifier v = new AcceptAllVerifier();
        // duplicate id
        BatinPool.AssetConfig[] memory a = new BatinPool.AssetConfig[](2);
        a[0] = BatinPool.AssetConfig(2, address(usdc), 100e6, 1_000e6, 0);
        a[1] = BatinPool.AssetConfig(2, address(usdg), 100e6, 1_000e6, 0);
        vm.expectRevert(BatinPool.BadConstructor.selector);
        new BatinPool(BatinPool.Params(IJoinSplitVerifier(address(v)), 6, a, 0, 0, "x"));
        // same token under two ids
        a[1] = BatinPool.AssetConfig(3, address(usdc), 100e6, 1_000e6, 0);
        vm.expectRevert(BatinPool.BadConstructor.selector);
        new BatinPool(BatinPool.Params(IJoinSplitVerifier(address(v)), 6, a, 0, 0, "x"));
        // id 0 sentinel / id > 255
        a[1] = BatinPool.AssetConfig(0, address(usdg), 100e6, 1_000e6, 0);
        vm.expectRevert(BatinPool.BadConstructor.selector);
        new BatinPool(BatinPool.Params(IJoinSplitVerifier(address(v)), 6, a, 0, 0, "x"));
        a[1] = BatinPool.AssetConfig(256, address(usdg), 100e6, 1_000e6, 0);
        vm.expectRevert(BatinPool.BadConstructor.selector);
        new BatinPool(BatinPool.Params(IJoinSplitVerifier(address(v)), 6, a, 0, 0, "x"));
        // native with a token, stablecoin without one
        a[1] = BatinPool.AssetConfig(1, address(usdg), 100 ether, 1_000 ether, 0);
        vm.expectRevert(BatinPool.BadConstructor.selector);
        new BatinPool(BatinPool.Params(IJoinSplitVerifier(address(v)), 6, a, 0, 0, "x"));
        a[1] = BatinPool.AssetConfig(3, address(0), 100e6, 1_000e6, 0);
        vm.expectRevert(BatinPool.BadConstructor.selector);
        new BatinPool(BatinPool.Params(IJoinSplitVerifier(address(v)), 6, a, 0, 0, "x"));
        // caps: poolCap < maxDeposit, min > max, typo-huge maxDeposit
        a[1] = BatinPool.AssetConfig(3, address(usdg), 100e6, 50e6, 0);
        vm.expectRevert(BatinPool.BadConstructor.selector);
        new BatinPool(BatinPool.Params(IJoinSplitVerifier(address(v)), 6, a, 0, 0, "x"));
        a[1] = BatinPool.AssetConfig(3, address(usdg), 100e6, 1_000e6, 200e6);
        vm.expectRevert(BatinPool.BadConstructor.selector);
        new BatinPool(BatinPool.Params(IJoinSplitVerifier(address(v)), 6, a, 0, 0, "x"));
        a[1] = BatinPool.AssetConfig(3, address(usdg), 100_000_000e6, 1_000_000_000e6, 0);
        vm.expectRevert(BatinPool.BadConstructor.selector);
        new BatinPool(BatinPool.Params(IJoinSplitVerifier(address(v)), 6, a, 0, 0, "x"));
        // empty allowlist
        BatinPool.AssetConfig[] memory none = new BatinPool.AssetConfig[](0);
        vm.expectRevert(BatinPool.BadConstructor.selector);
        new BatinPool(BatinPool.Params(IJoinSplitVerifier(address(v)), 6, none, 0, 0, "x"));
        // non-6dp token (18dp stand-in)
        Mock18 t18 = new Mock18();
        a[1] = BatinPool.AssetConfig(3, address(t18), 100e6, 1_000e6, 0);
        vm.expectRevert(BatinPool.BadConstructor.selector);
        new BatinPool(BatinPool.Params(IJoinSplitVerifier(address(v)), 6, a, 0, 0, "x"));
    }

    // ------------------------------------------------------------ per-asset flows
    function test_shieldTransferUnshieldExit_perAsset() public {
        _shield(2, 50e6);
        _shield(3, 40e6);
        _shield(4, 2_000_000e6);
        assertEq(pool.backingTotal(2), 50e6);
        assertEq(pool.backingTotal(3), 40e6);
        assertEq(pool.backingTotal(4), 2_000_000e6);
        assertEq(pool.nextIndex(), 3, "one shared tree");

        BatinPool.Proof memory proof;
        // Private transfer: publicAssetId 0, asset hidden, backing untouched.
        BatinPool.TxArgs memory t = _args(0, 0, 0, 2);
        pool.transact(proof, t, _ext(address(0), address(0)));
        assertEq(pool.backingTotal(3), 40e6);

        // Partial unshield USDG with relayer fee paid in USDG.
        BatinPool.TxArgs memory u = _args(3, -10e6, 1e6, 1);
        vm.prank(relayer);
        pool.transact(proof, u, _ext(bob, relayer));
        assertEq(usdg.balanceOf(bob), 10e6);
        assertEq(usdg.balanceOf(relayer), 1e6);
        assertEq(pool.backingTotal(3), 29e6);
        assertEq(pool.backingTotal(2), 50e6, "USDC backing untouched by USDG exit");

        // Emergency exit cNGN, fee in cNGN.
        BatinPool.TxArgs memory x = _args(4, -1_500_000e6, 500_000e6, 0);
        vm.prank(relayer);
        pool.emergencyExit(proof, x, _ext(bob, relayer));
        assertEq(cngn.balanceOf(bob), 1_500_000e6);
        assertEq(cngn.balanceOf(relayer), 500_000e6);
        assertEq(pool.backingTotal(4), 0);
    }

    function test_unknownAndNativeAssetRejectedEverywhere() public {
        BatinPool.Proof memory proof;
        uint256[3] memory bad = [uint256(1), 5, 99]; // native omitted, junk ids
        for (uint256 i; i < 3; i++) {
            BatinPool.TxArgs memory a = _args(bad[i], 10e6, 0, 1);
            vm.prank(alice);
            vm.expectRevert(BatinPool.BadAsset.selector);
            pool.shield(proof, a, _ext(address(0), address(0)));
            BatinPool.TxArgs memory u = _args(bad[i], -10e6, 0, 1);
            vm.expectRevert(BatinPool.BadAsset.selector);
            pool.transact(proof, u, _ext(bob, address(0)));
            BatinPool.TxArgs memory x = _args(bad[i], -10e6, 0, 0);
            vm.expectRevert(BatinPool.BadAsset.selector);
            pool.emergencyExit(proof, x, _ext(bob, address(0)));
        }
    }

    function test_perAssetCapsAndMins() public {
        BatinPool.Proof memory proof;
        // USDC maxDeposit 100, cNGN min 500: same raw amount, different verdicts.
        BatinPool.TxArgs memory a = _args(2, 101e6, 0, 1);
        vm.prank(alice);
        vm.expectRevert(BatinPool.CapExceeded.selector);
        pool.shield(proof, a, _ext(address(0), address(0)));
        BatinPool.TxArgs memory b = _args(4, 100e6, 0, 1); // 100 naira < 500 min
        vm.prank(alice);
        vm.expectRevert(BatinPool.BadAmount.selector);
        pool.shield(proof, b, _ext(address(0), address(0)));
        // Pool cap is per asset: fill USDC cap, USDG still shields.
        for (uint256 i; i < 10; i++) _shield(2, 100e6);
        assertEq(pool.backingTotal(2), 1_000e6);
        BatinPool.TxArgs memory c = _args(2, 1e6, 0, 1);
        vm.prank(alice);
        vm.expectRevert(BatinPool.CapExceeded.selector);
        pool.shield(proof, c, _ext(address(0), address(0)));
        _shield(3, 100e6);
        assertEq(pool.backingTotal(3), 100e6);
    }

    function test_unshieldCannotExceedAssetBacking() public {
        _shield(3, 10e6);
        BatinPool.Proof memory proof;
        // Even with an accept-all verifier, the contract refuses to pay out
        // more of an asset than its backing (defence in depth behind the
        // circuit's conservation).
        BatinPool.TxArgs memory u = _args(3, -10e6, 1, 1);
        vm.prank(relayer);
        vm.expectRevert(BatinPool.BadAmount.selector);
        pool.transact(proof, u, _ext(bob, relayer));
        BatinPool.TxArgs memory x = _args(2, -1, 0, 0); // no USDC shielded at all
        vm.expectRevert(BatinPool.BadAmount.selector);
        pool.emergencyExit(proof, x, _ext(bob, address(0)));
    }

    function test_feeOnTransferAssetRejectedAtShield() public {
        FeeOnTransferUSDC fot = new FeeOnTransferUSDC();
        BatinPool.AssetConfig[] memory a = new BatinPool.AssetConfig[](1);
        a[0] = BatinPool.AssetConfig(3, address(fot), 100e6, 1_000e6, 0);
        BatinPool p = new BatinPool(BatinPool.Params(
            IJoinSplitVerifier(address(new AcceptAllVerifier())), 6, a, 0, 0, "testnet unaudited"));
        fot.mint(alice, 100e6);
        vm.prank(alice);
        fot.approve(address(p), type(uint256).max);
        BatinPool.Proof memory proof;
        BatinPool.TxArgs memory args;
        args.root = p.currentRoot();
        args.nullifiers = [bytes32(uint256(11)), bytes32(uint256(12))];
        args.commitments = [bytes32(uint256(13)), bytes32(uint256(14))];
        args.extAmount = 10e6;
        args.publicAssetId = 3;
        args.outputCount = 1;
        vm.prank(alice);
        vm.expectRevert(BatinPool.TransferFailed.selector);
        p.shield(proof, args, _ext(address(0), address(0)));
    }

    // ------------------------------------------------------------ escrow per asset
    function test_escrowFactoryPerAsset() public {
        IPoseidon5 poseidon = IPoseidon5(Poseidon5Fixture.deploy());
        uint256 tag; // set from factory below (factory derives the real tag)
        // Factory for USDG; wrong token for the id must revert at deploy.
        vm.expectRevert(EscrowShieldFactory.BadConstructor.selector);
        new EscrowShieldFactory(address(pool), 3, address(usdc), 1e6, address(poseidon));
        // Native / sentinel ids have no escrow.
        vm.expectRevert(EscrowShieldFactory.BadConstructor.selector);
        new EscrowShieldFactory(address(pool), 1, address(usdg), 1e6, address(poseidon));

        EscrowShieldFactory fUsdg =
            new EscrowShieldFactory(address(pool), 3, address(usdg), 1e6, address(poseidon));
        EscrowShieldFactory fCngn =
            new EscrowShieldFactory(address(pool), 4, address(cngn), 1500e6, address(poseidon));
        (uint256 bx, uint256 by) = BabyJubJub.base();
        (uint256 vx, uint256 vy) = BabyJubJub.mul(bx, by, 7);
        address escUsdg = fUsdg.deploy(777, vx, vy, 0);
        address escCngn = fCngn.deploy(777, vx, vy, 0);
        assertTrue(escUsdg != escCngn, "one shield address per asset");
        assertEq(EscrowShield(escUsdg).assetId(), 3);
        assertEq(EscrowShield(escCngn).maxFeeAbs(), 1500e6);
        tag = fCngn.tagCommitment();

        // Sweep cNGN escrow: note commitment binds assetId 4, fee cap is
        // cNGN-sized (1000 naira sweeper fee is allowed here).
        cngn.mint(escCngn, 1_000_000e6);
        IBatinPoolShield.TxArgs memory a;
        a.root = pool.currentRoot();
        a.nullifiers = [bytes32(uint256(21)), bytes32(uint256(22))];
        uint256[5] memory input = [tag, 4, 999_000e6, 777, 999];
        a.commitments = [bytes32(poseidon.poseidon(input)), bytes32(uint256(23))];
        a.extAmount = 999_000e6;
        a.publicAssetId = 4;
        a.outputCount = 1;
        IBatinPoolShield.Proof memory proof;
        IBatinPoolShield.ExtData memory ext;
        ext.encryptedOutput0 = new bytes(113);
        ext.encryptedOutput1 = new bytes(113);
        vm.prank(relayer);
        EscrowShield(escCngn).sweep(proof, a, ext, 999, 1000e6);
        assertEq(pool.backingTotal(4), 999_000e6);
        assertEq(cngn.balanceOf(relayer), 1000e6);

        // A USDC-shaped sweep (publicAssetId 2) against the USDG escrow reverts.
        usdg.mint(escUsdg, 10e6);
        IBatinPoolShield.TxArgs memory bad = a;
        bad.publicAssetId = 2;
        bad.extAmount = 9e6;
        vm.expectRevert(EscrowShield.BadSweep.selector);
        EscrowShield(escUsdg).sweep(proof, bad, ext, 999, 0);
    }
}

contract Mock18 {
    uint8 public constant decimals = 18;
    mapping(address => uint256) public balanceOf;
}
