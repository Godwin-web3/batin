// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {BatinPool, IJoinSplitVerifier} from "../src/BatinPool.sol";
import {Groth16Verifier} from "../src/JoinSplitVerifier.sol";

/// @notice Deploys Batin to Base Sepolia testnet (chain 84532) ONLY: phase 1 of private
///         Base claiming (a Batin pool on Base so receivers can claim privately there).
///         NOT FOR PRODUCTION: the verifier comes from a single-party hackathon/testnet
///         trusted setup and the contracts are unaudited.
/// @dev Same contracts, circuit and verifier as Sei Atlantic-2 (deployments/atlantic-2.json);
///      only the chain, the USDC token and the caps differ. Asset id 1 is the chain's native
///      asset: SEI on Sei, ETH here (the contract's ASSET_SEI name is frozen). Asset id 2 is
///      USDC. Forge deploys and links the external PoseidonT3 library automatically.
///      The deployer key is read from the DEPLOYER_KEY env var; never pass it on a command
///      line you will paste anywhere, and never commit it. The deployer is also the ASP
///      poster on testnet (the solver wallet), mirroring the Sei deployment.
contract DeployBaseSepolia is Script {
    address constant USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e; // Base Sepolia testnet USDC
    uint256 constant LEVELS = 27; // mainnet-candidate depth; deployed testnet pools are depth 20

    function run() external returns (BatinPool pool, Groth16Verifier verifier) {
        require(block.chainid == 84532, "Base Sepolia testnet (84532) only");
        uint256 key = vm.envUint("DEPLOYER_KEY");
        address deployer = vm.addr(key);
        vm.startBroadcast(key);
        verifier = new Groth16Verifier();
        // Testnet caps: 1 ETH / 500 USDC per deposit; 10 ETH / 25,000 USDC per pool.
        // The native cap is far below Sei's 100 SEI because testnet ETH is the scarce
        // asset here and this pool only needs to prove shield/unshield and private claims.
        pool = new BatinPool(
            IJoinSplitVerifier(address(verifier)),
            USDC,
            deployer, // testnet ASP poster = deployer (solver wallet)
            LEVELS,
            [uint256(1 ether), 500e6, 10 ether, 25_000e6],
        vm.envOr("LEAF_FEE_WEI", uint256(0)), // anti-spam; set <= ~0.001 USD equiv.
            vm.envOr("DEPOSITS_CLOSE_AT", uint256(0)) // beta sunset; 0 = never
        );
        vm.stopBroadcast();
        console.log("Groth16Verifier", address(verifier));
        console.log("BatinPool      ", address(pool));
        console.log("ASP poster     ", deployer);
    }
}
