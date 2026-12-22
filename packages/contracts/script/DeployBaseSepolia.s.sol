// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {BatinPool, IJoinSplitVerifier} from "../src/BatinPool.sol";
import {Groth16Verifier} from "../src/JoinSplitVerifier.sol";
import {MockStablecoin} from "../src/MockUSDC.sol";

/// @notice Deploys Batin to Base Sepolia testnet (chain 84532) ONLY: phase 1 of private
///         Base claiming (a Batin pool on Base so receivers can claim privately there).
///         NOT FOR PRODUCTION: the verifier comes from a single-party hackathon/testnet
///         trusted setup and the contracts are unaudited.
/// @dev Same contracts, circuit and verifier as Sei Atlantic-2 (deployments/atlantic-2.json);
///      only the chain, the USDC token and the caps differ. Asset id 1 is the chain's native
///      asset: SEI on Sei, ETH here (ASSET_NATIVE). Asset id 2 is
///      USDC. Forge deploys and links the external PoseidonT3 library automatically.
///      The deployer key is read from the DEPLOYER_KEY env var; never pass it on a command
///      line you will paste anywhere, and never commit it. The deployer is also the ASP
///      poster on testnet (the solver wallet), mirroring the Sei deployment.
contract DeployBaseSepolia is Script {
    address constant USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e; // Base Sepolia testnet USDC
    uint256 constant LEVELS = 27; // mainnet-candidate depth; deployed testnet pools are depth 20

    function run() external returns (BatinPool pool, Groth16Verifier verifier, MockStablecoin mockUsdg) {
        require(block.chainid == 84532, "Base Sepolia testnet (84532) only");
        uint256 key = vm.envUint("DEPLOYER_KEY");
        address deployer = vm.addr(key);
        vm.startBroadcast(key);
        verifier = new Groth16Verifier();
        // Multi-asset proof on testnet: MockUSDG (id 3) shares the tree with
        // native ETH (id 1) and USDC (id 2), exactly as USDG will on
        // Robinhood Chain. No canonical USDG exists on Base Sepolia.
        mockUsdg = new MockStablecoin("Mock USDG", "USDG");
        // Testnet caps: 1 ETH / 500 USDC per deposit; 10 ETH / 25,000 USDC per pool.
        // The native cap is far below Sei's 100 SEI because testnet ETH is the scarce
        // asset here and this pool only needs to prove shield/unshield and private claims.
        BatinPool.AssetConfig[] memory assets = new BatinPool.AssetConfig[](3);
        assets[0] = BatinPool.AssetConfig(1, address(0), 1 ether, 10 ether, 0);
        assets[1] = BatinPool.AssetConfig(2, USDC, 500e6, 25_000e6, 0);
        assets[2] = BatinPool.AssetConfig(3, address(mockUsdg), 500e6, 25_000e6, 0);
        pool = new BatinPool(BatinPool.Params(IJoinSplitVerifier(address(verifier)), LEVELS, assets, vm.envOr("LEAF_FEE_WEI", uint256(0)), vm.envOr("DEPOSITS_CLOSE_AT", uint256(0)), "TESTNET ONLY - unaudited, single-party trusted setup"));
        vm.stopBroadcast();
        console.log("Groth16Verifier", address(verifier));
        console.log("BatinPool      ", address(pool));
        console.log("MockUSDG       ", address(mockUsdg));
            }
}
