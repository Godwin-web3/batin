// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {BatinPool, IJoinSplitVerifier} from "../src/BatinPool.sol";
import {Groth16Verifier} from "../src/JoinSplitVerifier.sol";
import {ShieldVaultFactory} from "../src/ShieldVault.sol";

/// @notice Deploys Batin to Celo Sepolia testnet (chain 11142220) ONLY: private
///         payments + agent escrow pool on Celo for the Prezenti Frontier grant
///         (deadline 29 Dec 2026; grant eligibility itself needs Celo mainnet,
///         ERC-8004 registration and Self Agent ID — this testnet deployment is
///         the build/proof step, not a submission).
///         NOT FOR PRODUCTION: the verifier comes from a single-party hackathon/testnet
///         trusted setup and the contracts are unaudited.
/// @dev Same contracts, circuit and verifier as Sei Atlantic-2 and Base Sepolia;
///      only the chain, the USDC token and the caps differ. Asset id 1 is CELO
///      (ASSET_NATIVE). Asset id 2 is Circle's real
///      Celo Sepolia testnet USDC (verified on-chain 2026-12-18: symbol USDC,
///      6 decimals) — no MockUSDC. CCTP does not serve Celo, so cross-chain
///      private claiming into Celo is solver-inventory based. Forge deploys and
///      links the external PoseidonT3 library automatically. Deployer key from
///      DEPLOYER_KEY env; never commit it. Deployer is also ASP poster (solver).
contract DeployCeloSepolia is Script {
    address constant USDC = 0x01C5C0122039549AD1493B8220cABEdD739BC44E; // Celo Sepolia testnet USDC (Circle)
    uint256 constant LEVELS = 27; // mainnet-candidate depth; deployed testnet pools are depth 20

    function run() external returns (BatinPool pool, Groth16Verifier verifier, ShieldVaultFactory factory) {
        require(block.chainid == 11142220, "Celo Sepolia testnet (11142220) only");
        uint256 key = vm.envUint("DEPLOYER_KEY");
        address deployer = vm.addr(key);
        vm.startBroadcast(key);
        verifier = new Groth16Verifier();
        // Testnet caps: 1 CELO / 500 USDC per deposit; 10 CELO / 25,000 USDC pool.
        BatinPool.AssetConfig[] memory assets = new BatinPool.AssetConfig[](2);
        assets[0] = BatinPool.AssetConfig(1, address(0), 1 ether, 10 ether, 0);
        assets[1] = BatinPool.AssetConfig(2, USDC, 500e6, 25_000e6, 0);
        pool = new BatinPool(BatinPool.Params(IJoinSplitVerifier(address(verifier)), LEVELS, assets, vm.envOr("LEAF_FEE_WEI", uint256(0)), vm.envOr("DEPOSITS_CLOSE_AT", uint256(0)), "TESTNET ONLY - unaudited, single-party trusted setup"));
        factory = new ShieldVaultFactory(address(pool), USDC, deployer);
        vm.stopBroadcast();
        console.log("Groth16Verifier", address(verifier));
        console.log("BatinPool      ", address(pool));
                console.log("ShieldFactory  ", address(factory));
    }
}
