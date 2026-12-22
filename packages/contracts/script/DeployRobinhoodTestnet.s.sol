// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {BatinPool, IJoinSplitVerifier} from "../src/BatinPool.sol";
import {Groth16Verifier} from "../src/JoinSplitVerifier.sol";
import {MockStablecoin} from "../src/MockUSDC.sol";

/// @notice Deploys Batin to Robinhood Chain testnet (chain 46630) ONLY.
///         NOT FOR PRODUCTION: single-party testnet trusted setup, unaudited.
/// @dev Mirrors the planned Robinhood mainnet shape: USDG (asset id 3) is the
///      dollar on Robinhood Chain, not USDC, so the pool allowlists native
///      ETH (id 1, testnet convenience) + USDG (id 3) in one shared tree.
///      No canonical USDG is confirmed on the testnet, so this script deploys
///      MockStablecoin("Mock USDG", "USDG") and wires the pool to it; mainnet
///      must use the verified Paxos USDG contract instead (DeployMainnet
///      asserts symbol/decimals on-chain). Deployer key from DEPLOYER_KEY
///      env; never commit it.
contract DeployRobinhoodTestnet is Script {
    uint256 constant LEVELS = 27; // mainnet-candidate depth; deployed testnet pools are depth 20

    function run() external returns (BatinPool pool, Groth16Verifier verifier, MockStablecoin mockUsdg) {
        require(block.chainid == 46630, "Robinhood Chain testnet (46630) only");
        uint256 key = vm.envUint("DEPLOYER_KEY");
        vm.startBroadcast(key);
        mockUsdg = new MockStablecoin("Mock USDG", "USDG");
        verifier = new Groth16Verifier();
        // Testnet caps: 1 ETH / 500 USDG per deposit; 10 ETH / 25,000 USDG pool.
        BatinPool.AssetConfig[] memory assets = new BatinPool.AssetConfig[](2);
        assets[0] = BatinPool.AssetConfig(1, address(0), 1 ether, 10 ether, 0);
        assets[1] = BatinPool.AssetConfig(3, address(mockUsdg), 500e6, 25_000e6, 0);
        pool = new BatinPool(BatinPool.Params(IJoinSplitVerifier(address(verifier)), LEVELS, assets, vm.envOr("LEAF_FEE_WEI", uint256(0)), vm.envOr("DEPOSITS_CLOSE_AT", uint256(0)), "TESTNET ONLY - unaudited, single-party trusted setup"));
        vm.stopBroadcast();
        console.log("MockUSDG       ", address(mockUsdg));
        console.log("Groth16Verifier", address(verifier));
        console.log("BatinPool      ", address(pool));
    }
}
