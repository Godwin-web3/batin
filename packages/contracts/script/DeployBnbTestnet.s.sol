// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {BatinPool, IJoinSplitVerifier} from "../src/BatinPool.sol";
import {Groth16Verifier} from "../src/JoinSplitVerifier.sol";
import {MockUSDC} from "../src/MockUSDC.sol";

/// @notice Deploys Batin to BNB Smart Chain testnet (chain 97) ONLY: deployment spike to prove
///         the pool + SDK shield/unshield flow on BNB Chain (native gas asset BNB).
///         NOT FOR PRODUCTION: the verifier comes from a single-party hackathon/testnet
///         trusted setup and the contracts are unaudited.
/// @dev Same contracts, circuit and verifier as Sei Atlantic-2 (deployments/atlantic-2.json)
///      and Base Sepolia (deployments/base-sepolia.json); only the chain and caps differ.
///      Asset id 1 is the chain's native asset: SEI on Sei, ETH on Base, BNB here (the
///      contract's ASSET_SEI name is frozen). Asset id 2 is USDC; no canonical USDC is
///      confirmed on BNB Chain testnet, so this script also deploys the testnet-only
///      MockUSDC (6 decimals, public mint) and wires the pool to it. Forge deploys and
///      links the external PoseidonT3 library automatically. The deployer key is read
///      from the DEPLOYER_KEY env var; never pass it on a command line you will paste
///      anywhere, and never commit it. The deployer is also the ASP poster on testnet
///      (the solver wallet), mirroring the Sei and Base Sepolia deployments.
contract DeployBnbTestnet is Script {
    uint256 constant LEVELS = 27; // mainnet-candidate depth; deployed testnet pools are depth 20

    function run() external returns (BatinPool pool, Groth16Verifier verifier, MockUSDC usdc) {
        require(block.chainid == 97, "BNB Chain testnet (97) only");
        uint256 key = vm.envUint("DEPLOYER_KEY");
        address deployer = vm.addr(key);
        vm.startBroadcast(key);
        usdc = new MockUSDC();
        verifier = new Groth16Verifier();
        // Testnet caps: 1 BNB / 500 USDC per deposit; 10 BNB / 25,000 USDC per pool,
        // mirroring Base Sepolia (testnet native asset is the scarce one; this pool only
        // needs to prove shield/unshield on BNB Chain).
        BatinPool.AssetConfig[] memory assets = new BatinPool.AssetConfig[](2);
        assets[0] = BatinPool.AssetConfig(1, address(0), 1 ether, 10 ether, 0);
        assets[1] = BatinPool.AssetConfig(2, address(usdc), 500e6, 25_000e6, 0);
        pool = new BatinPool(BatinPool.Params(IJoinSplitVerifier(address(verifier)), LEVELS, assets, vm.envOr("LEAF_FEE_WEI", uint256(0)), vm.envOr("DEPOSITS_CLOSE_AT", uint256(0)), "TESTNET ONLY - unaudited, single-party trusted setup"));
        vm.stopBroadcast();
        console.log("MockUSDC       ", address(usdc));
        console.log("Groth16Verifier", address(verifier));
        console.log("BatinPool      ", address(pool));
            }
}
