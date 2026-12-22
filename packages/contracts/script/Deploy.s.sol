// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {BatinPool, IJoinSplitVerifier} from "../src/BatinPool.sol";
import {Groth16Verifier} from "../src/JoinSplitVerifier.sol";

/// @notice Deploys Batin Gate 4 to Sei Atlantic-2 testnet (chain 1328) ONLY.
///         NOT FOR PRODUCTION: the verifier comes from a single-party hackathon/testnet setup.
///         The deployer key is read from the DEPLOYER_KEY env var; never pass it on a command line
///         you will paste anywhere, and never commit it.
contract Deploy is Script {
    address constant USDC = 0x4fCF1784B31630811181f670Aea7A7bEF803eaED; // Atlantic-2 testnet USDC
    uint256 constant LEVELS = 27; // mainnet-candidate depth; deployed testnet pools are depth 20

    function run() external returns (BatinPool pool, Groth16Verifier verifier) {
        require(block.chainid == 1328, "testnet (1328) only");
        uint256 key = vm.envUint("DEPLOYER_KEY");
        address deployer = vm.addr(key);
        vm.startBroadcast(key);
        verifier = new Groth16Verifier();
        // Testnet caps (Spec v2.1): 100 SEI / 500 USDC per deposit; 10,000 SEI / 25,000 USDC per pool.
        BatinPool.AssetConfig[] memory assets = new BatinPool.AssetConfig[](2);
        assets[0] = BatinPool.AssetConfig(1, address(0), 100 ether, 10_000 ether, 0);
        assets[1] = BatinPool.AssetConfig(2, USDC, 500e6, 25_000e6, 0);
        pool = new BatinPool(BatinPool.Params(IJoinSplitVerifier(address(verifier)), LEVELS, assets, vm.envOr("LEAF_FEE_WEI", uint256(0)), vm.envOr("DEPOSITS_CLOSE_AT", uint256(0)), "TESTNET ONLY - unaudited, single-party trusted setup"));
        vm.stopBroadcast();
        console.log("Groth16Verifier", address(verifier));
        console.log("BatinPool      ", address(pool));
            }
}
