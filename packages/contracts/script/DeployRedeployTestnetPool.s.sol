// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {BatinPool, IJoinSplitVerifier} from "../src/BatinPool.sol";
import {Groth16Verifier} from "../src/JoinSplitVerifier.sol";

/// @notice Redeploys the depth-27 multi-asset no-ASP BatinPool (same circuit
///         and verifier source as Base Sepolia / Robinhood) to one of the
///         four testnets whose live pool predates that generation:
///           Sei Atlantic-2 (1328), Elysium (99801), BNB (97), Celo Sepolia (11142220).
///         Asset 1 = native, asset 2 = USDC token passed via USDC_TOKEN
///         (real testnet USDC on Sei/Celo; existing public-mint MockUSDC on
///         Elysium/BNB — reused so public mock balances carry over).
///         NOT FOR PRODUCTION: unaudited, single-party testnet trusted setup.
/// @dev Env: DEPLOYER_KEY (required, never commit), USDC_TOKEN (required),
///      NATIVE_MAX_DEPOSIT / NATIVE_POOL_CAP (wei; defaults 1 / 10 ether,
///      Sei passes 100 / 10_000 ether to mirror its legacy caps),
///      LEAF_FEE_WEI / DEPOSITS_CLOSE_AT (default 0).
///      Forge deploys and links the external PoseidonT3 library automatically.
///      Run DeployEscrowFactories right after, pointing BATIN_POOL here.
contract DeployRedeployTestnetPool is Script {
    uint256 constant LEVELS = 27;

    function run() external returns (BatinPool pool, Groth16Verifier verifier) {
        require(
            block.chainid == 1328 || block.chainid == 99801 || block.chainid == 97 || block.chainid == 11142220,
            "Sei/Elysium/BNB/Celo testnet only"
        );
        address usdc = vm.envAddress("USDC_TOKEN");
        require(usdc.code.length > 0, "USDC_TOKEN has no code");
        (bool ok, bytes memory ret) = usdc.staticcall(abi.encodeWithSignature("decimals()"));
        require(ok && abi.decode(ret, (uint256)) == 6, "USDC_TOKEN decimals != 6");
        uint256 nativeMax = vm.envOr("NATIVE_MAX_DEPOSIT", uint256(1 ether));
        uint256 nativeCap = vm.envOr("NATIVE_POOL_CAP", uint256(10 ether));

        uint256 key = vm.envUint("DEPLOYER_KEY");
        vm.startBroadcast(key);
        verifier = new Groth16Verifier();
        BatinPool.AssetConfig[] memory assets = new BatinPool.AssetConfig[](2);
        assets[0] = BatinPool.AssetConfig(1, address(0), nativeMax, nativeCap, 0);
        assets[1] = BatinPool.AssetConfig(2, usdc, 500e6, 25_000e6, 0);
        pool = new BatinPool(
            BatinPool.Params(
                IJoinSplitVerifier(address(verifier)),
                LEVELS,
                assets,
                vm.envOr("LEAF_FEE_WEI", uint256(0)),
                vm.envOr("DEPOSITS_CLOSE_AT", uint256(0)),
                "TESTNET ONLY - unaudited, single-party trusted setup"
            )
        );
        vm.stopBroadcast();
        console.log("chainId        ", block.chainid);
        console.log("Groth16Verifier", address(verifier));
        console.log("BatinPool      ", address(pool));
        console.log("USDC token     ", usdc);
    }
}
