// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {Test} from "forge-std/Test.sol";
import {BatinPool, IJoinSplitVerifier} from "../src/BatinPool.sol";
import {Groth16Verifier} from "../src/JoinSplitVerifier.sol";
import {EscrowShieldFactory} from "../src/EscrowShield.sol";
import {Poseidon5Pin} from "../src/Poseidon5Pin.sol";
import {BabyJubJub} from "../src/BabyJubJub.sol";
import {Poseidon5Fixture} from "./Poseidon5Fixture.sol";

interface IERC20Meta {
    function decimals() external view returns (uint8);
    function symbol() external view returns (string memory);
}

/// @notice Permanent mainnet fork tests for the two planned beta chains:
///         Base (8453, Circle USDC id 2) and Robinhood Chain (4663, Paxos
///         USDG id 3). They prove, against live chain state, that the
///         pinned token addresses are the real 6-decimal stablecoins and
///         that the exact deploy shape in DeployMainnet.s.sol (depth-27
///         pool + pinned Poseidon5 + escrow factory) deploys and reads
///         back correctly on each chain's EVM. Fork-local only: nothing
///         is broadcast and no funds move.
///
///         Run with:
///           BASE_RPC_URL=<base mainnet rpc> \
///           ROBINHOOD_RPC_URL=<robinhood mainnet rpc> \
///           forge test --match-contract ForkBaseRobinhood -vv
///         Without the env var each test skips gracefully, so the default
///         offline suite stays green and network-free.
contract ForkBaseRobinhoodTest is Test {
    // Pinned in packages/sdk/src/assets.ts MAINNET_ASSET_TOKENS and
    // script/DeployMainnet.s.sol. Keep all three in sync.
    address constant BASE_USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    address constant ROBINHOOD_USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    uint256 constant TAG = 12345; // shape only; real tag comes from env at deploy

    function test_forkBase_mainnetDeployShape() public {
        string memory rpc = vm.envOr("BASE_RPC_URL", string(""));
        if (bytes(rpc).length == 0) vm.skip(true);
        vm.createSelectFork(rpc);
        assertEq(block.chainid, 8453, "BASE_RPC_URL is not Base mainnet");
        _deployShape(2, BASE_USDC, "USDC");
    }

    function test_forkRobinhood_mainnetDeployShape() public {
        string memory rpc = vm.envOr("ROBINHOOD_RPC_URL", string(""));
        if (bytes(rpc).length == 0) vm.skip(true);
        vm.createSelectFork(rpc);
        assertEq(block.chainid, 4663, "ROBINHOOD_RPC_URL is not Robinhood Chain mainnet");
        _deployShape(3, ROBINHOOD_USDG, "USDG");
    }

    function _deployShape(uint256 assetId, address token, string memory symbol) internal {
        // Token identity on live state, same asserts as DeployMainnet.
        assertTrue(token.code.length > 0, "token not deployed");
        assertEq(IERC20Meta(token).decimals(), 6, "token decimals != 6");
        assertEq(IERC20Meta(token).symbol(), symbol, "token symbol mismatch");

        // Exact pinned Poseidon5 deploys and passes the pin on this EVM.
        address poseidon5 = Poseidon5Fixture.deploy();
        assertTrue(Poseidon5Pin.isPinned(poseidon5), "poseidon5 pin failed on fork");

        Groth16Verifier verifier = new Groth16Verifier();
        BatinPool.AssetConfig[] memory assets = new BatinPool.AssetConfig[](1);
        assets[0] = BatinPool.AssetConfig(assetId, token, 50e6, 2_500e6, 0);
        BatinPool pool = new BatinPool(BatinPool.Params(
            IJoinSplitVerifier(address(verifier)), 27, assets, 1 gwei,
            block.timestamp + 90 days,
            "Batin private beta - unaudited caps apply, emergency exit always open"
        ));
        assertEq(pool.levels(), 27);
        assertEq(pool.assetToken(assetId), token);
        assertEq(pool.leafFeeWei(), 1 gwei);
        assertTrue(pool.currentRoot() != bytes32(0), "empty-tree root");

        EscrowShieldFactory factory =
            new EscrowShieldFactory(address(pool), assetId, token, 1e6, poseidon5, TAG);
        assertEq(factory.poseidon5(), poseidon5);
        assertEq(factory.assetId(), assetId);

        // CREATE2 shield address derivation + deploy work on this chain.
        (uint256 bx, uint256 by) = BabyJubJub.base();
        (uint256 vx, uint256 vy) = BabyJubJub.mul(bx, by, 7);
        address predicted = factory.escrowAddress(777, vx, vy, 0);
        assertEq(factory.deploy(777, vx, vy, 0), predicted);
        assertTrue(predicted.code.length > 0, "escrow not deployed");
    }
}
