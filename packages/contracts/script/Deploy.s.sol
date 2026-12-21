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
        pool = new BatinPool(
            IJoinSplitVerifier(address(verifier)),
            USDC,
            deployer, // testnet ASP poster = deployer
            LEVELS,
            [uint256(100 ether), 500e6, 10_000 ether, 25_000e6],
        vm.envOr("LEAF_FEE_WEI", uint256(0)), // anti-spam; set <= ~0.001 USD equiv.
            vm.envOr("DEPOSITS_CLOSE_AT", uint256(0)) // beta sunset; 0 = never
        );
        vm.stopBroadcast();
        console.log("Groth16Verifier", address(verifier));
        console.log("BatinPool      ", address(pool));
        console.log("ASP poster     ", deployer);
    }
}
