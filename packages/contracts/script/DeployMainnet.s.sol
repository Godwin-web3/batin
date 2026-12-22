// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;
import {Script, console} from "forge-std/Script.sol";
import {BatinPool, IJoinSplitVerifier} from "../src/BatinPool.sol";
import {Groth16Verifier} from "../src/JoinSplitVerifier.sol";
import {EscrowShieldFactory} from "../src/EscrowShield.sol";
import {Poseidon5Pin} from "../src/Poseidon5Pin.sol";

/// @notice Mainnet beta deploy, one shared multi-asset pool per chain:
///         Base (8453) USDC id2, Sei (1329) USDC id2, Robinhood (4663)
///         USDG id3. Native asset is NOT allowlisted on mainnet beta pools.
///         DO NOT RUN until ceremony verifier + audit gates pass and Godwin
///         approves the exact freeze commit/caps. Every immutable is asserted
///         here because pool params can never change after deploy, and the
///         allowlist cannot gain an asset later: adding cNGN (id4) to a
///         chain means a successor pool generation + migration, so decide
///         the asset set per chain before running this.
///         Env required (no defaults): DEPLOYER_KEY, LEAF_FEE_WEI (nonzero,
///         ~$0.001), DEPOSITS_CLOSE_AT (sunset), POSEIDON5, TAG_COMMITMENT,
///         MAX_DEPOSIT, POOL_CAP, MIN_DEPOSIT (raw 6dp units of the chain's
///         stablecoin), ESCROW_MAX_FEE_ABS (raw units; 1e6 = 1 dollar
///         stablecoin).
contract DeployMainnet is Script {
    function run() external returns (BatinPool pool, Groth16Verifier verifier, EscrowShieldFactory factory) {
        uint256 assetId;
        address token;
        string memory symbol;
        if (block.chainid == 8453) {
            assetId = 2;
            token = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913; // Base Circle USDC
            symbol = "USDC";
        } else if (block.chainid == 1329) {
            assetId = 2;
            token = 0xe15fC38F6D8c56aF07bbCBe3BAf5708A2Bf42392; // Sei Circle USDC
            symbol = "USDC";
        } else if (block.chainid == 4663) {
            assetId = 3;
            // Paxos USDG on Robinhood Chain. VERIFY against Paxos docs +
            // Robinhood token page before broadcast: impostor USDG tokens
            // and a separate OFT wrapper exist on this chain.
            token = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
            symbol = "USDG";
        } else {
            revert("Base 8453, Sei 1329 or Robinhood 4663 only");
        }
        // Assert token identity on-chain before spending deploy gas.
        (bool ok, bytes memory ret) = token.staticcall(abi.encodeWithSignature("decimals()"));
        require(ok && abi.decode(ret, (uint256)) == 6, "token decimals != 6");
        (ok, ret) = token.staticcall(abi.encodeWithSignature("symbol()"));
        require(ok && keccak256(bytes(abi.decode(ret, (string)))) == keccak256(bytes(symbol)), "symbol mismatch");

        uint256 leafFee = vm.envUint("LEAF_FEE_WEI");
        uint256 closeAt = vm.envUint("DEPOSITS_CLOSE_AT");
        require(leafFee > 0, "leaf fee must be nonzero on mainnet");
        require(closeAt > block.timestamp + 30 days, "sunset required");
        address poseidon5 = vm.envAddress("POSEIDON5");
        // Exact circomlib Poseidon5 or nothing: runtime codehash
        // 0xa8ed314c...fddf and poseidon([1,2,3,4,5]) functional vector.
        // The factory constructor enforces the same pin; checking here
        // fails before any broadcast gas is spent. If POSEIDON5 was just
        // deployed from circomlibjs createCode(5), its creation code must
        // also sha256 to 4e2f87a3...c040 (see Poseidon5Pin).
        require(Poseidon5Pin.isPinned(poseidon5), "poseidon5 not pinned circomlib Poseidon5");
        uint256 tag = vm.envUint("TAG_COMMITMENT");
        require(tag != 0, "tag commitment required");
        uint256 maxFeeAbs = vm.envUint("ESCROW_MAX_FEE_ABS");
        require(maxFeeAbs > 0, "escrow max fee required");

        BatinPool.AssetConfig[] memory assets = new BatinPool.AssetConfig[](1);
        assets[0] = BatinPool.AssetConfig(
            assetId, token, vm.envUint("MAX_DEPOSIT"), vm.envUint("POOL_CAP"), vm.envUint("MIN_DEPOSIT"));

        uint256 key = vm.envUint("DEPLOYER_KEY");
        vm.startBroadcast(key);
        verifier = new Groth16Verifier(); // MUST be ceremony export at freeze
        pool = new BatinPool(BatinPool.Params(
            IJoinSplitVerifier(address(verifier)), 27, assets, leafFee, closeAt,
            "Batin private beta - unaudited caps apply, emergency exit always open"
        ));
        factory = new EscrowShieldFactory(address(pool), assetId, token, maxFeeAbs, poseidon5, tag);
        vm.stopBroadcast();
        _readback(pool, verifier, factory, assetId);
    }

    /// @dev Post-deploy readback: print every immutable for the deployment record.
    function _readback(BatinPool pool, Groth16Verifier verifier, EscrowShieldFactory factory, uint256 assetId)
        internal
        view
    {
        console.log("chainId", block.chainid);
        console.log("verifier", address(verifier));
        console.log("pool", address(pool));
        console.log("factory", address(factory));
        console.log("assetId", assetId);
        console.log("token", pool.assetToken(assetId));
        console.log("levels", pool.levels());
        console.log("leafFeeWei", pool.leafFeeWei());
        console.log("depositsCloseAt", pool.depositsCloseAt());
        BatinPool.AssetConfig memory cfg = pool.assetConfig(assetId);
        console.log("maxDeposit", cfg.maxDeposit);
        console.log("poolCap", cfg.poolCap);
        console.log("minDeposit", cfg.minDeposit);
        console.log("poseidon5", factory.poseidon5());
        console.log("poseidon5Pinned", Poseidon5Pin.isPinned(factory.poseidon5()));
    }
}
