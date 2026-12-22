// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;
import {Script, console} from "forge-std/Script.sol";
import {BatinPool, IJoinSplitVerifier} from "../src/BatinPool.sol";
import {Groth16Verifier} from "../src/JoinSplitVerifier.sol";
import {EscrowShield, EscrowShieldFactory} from "../src/EscrowShield.sol";
import {Poseidon5Pin} from "../src/Poseidon5Pin.sol";
import {BabyJubJub} from "../src/BabyJubJub.sol";

/// @notice Mainnet beta deploy, one shared multi-asset pool per chain:
///         Base (8453) USDC id2, Sei (1329) USDC id2, Robinhood (4663)
///         USDG id3. Native asset is NOT allowlisted on mainnet beta pools.
///         DO NOT RUN until ceremony verifier + audit gates pass and Godwin
///         approves the exact freeze commit/caps.
///
///         Guards (audit 2026-12-22 H10 -- previously comment-only):
///         1. Verifier runtime codehash pinned to the signed ceremony
///            manifest. A wrong-depth (e.g. depth-20) or single-party
///            verifier has different VK constants, hence a different
///            codehash, and this script refuses it before broadcast.
///            Manifest must say circuit JoinSplit(27), 12 public inputs,
///            status "signed", and a freezeCommit matching
///            EXPECTED_FREEZE_COMMIT. The current testnet verifier in
///            src/JoinSplitVerifier.sol will NOT match a ceremony
///            manifest; that refusal is the point.
///         2. TAG_COMMITMENT is derived (factory constructor + checked
///            here), never an env value. A stale TAG_COMMITMENT env that
///            disagrees reverts instead of silently deploying wrong.
///         3. Beta-range asserts on every immutable: poolCap <= $2,500,
///            maxDeposit <= $50 (per-shield tx cap; see
///            docs/beta-caps-risk-signoff.md for what is NOT contract-
///            enforced), minDeposit == $1, sunset 80-100 days out
///            (90-day beta), leaf fee nonzero and under a per-chain cap,
///            escrow sweeper-fee cap <= $1.
///         4. Pre-broadcast lifecycle simulation: verifier + pool +
///            factory + one escrow are deployed in local simulation
///            (outside startBroadcast, never sent), immutables read back,
///            garbage-proof shield must revert, escrow escape state
///            checked. Only then does broadcast start, and the broadcast
///            verifier codehash + immutables are re-checked after.
///            A real shield->send->claim->exit proof lifecycle cannot run
///            in Solidity (needs the prover); it is a manifest gate:
///            manifest.lifecycle.commit must equal EXPECTED_FREEZE_COMMIT
///            with recorded proof txs, produced by the e2e lifecycle run
///            on the freeze commit before this script is run.
///
///         Env required (no defaults): DEPLOYER_KEY, CEREMONY_MANIFEST
///         (path to signed manifest JSON, relative to packages/contracts),
///         EXPECTED_FREEZE_COMMIT, LEAF_FEE_WEI, DEPOSITS_CLOSE_AT,
///         POSEIDON5, MAX_DEPOSIT, POOL_CAP, MIN_DEPOSIT (raw 6dp units),
///         ESCROW_MAX_FEE_ABS (raw units; 1e6 = 1 dollar stablecoin).
///         Run from packages/contracts with a fork RPC for the target
///         chain so token identity + simulation read real chain state:
///           forge script script/DeployMainnet.s.sol --rpc-url <url> --broadcast
contract DeployMainnet is Script {
    uint256 public constant BETA_POOL_CAP_MAX = 2_500e6; // $2,500
    uint256 public constant BETA_MAX_DEPOSIT_MAX = 50e6; // $50 per shield tx
    uint256 public constant BETA_MIN_DEPOSIT = 1e6; // $1 exactly
    uint256 public constant BETA_ESCROW_MAX_FEE_ABS_MAX = 1e6; // $1
    uint256 public constant BETA_SUNSET_MIN = 80 days;
    uint256 public constant BETA_SUNSET_MAX = 100 days;
    uint256 public constant BETA_LEVELS = 27;
    uint256 internal constant FIELD =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;

    struct BetaParams {
        uint256 chainId;
        uint256 maxDeposit;
        uint256 poolCap;
        uint256 minDeposit;
        uint256 leafFeeWei;
        uint256 depositsCloseAt;
        uint256 escrowMaxFeeAbs;
    }

    /// @notice Derived exactly as packages/sdk deriveTag() and the
    ///         EscrowShieldFactory constructor.
    function derivedTagCommitment() public pure returns (uint256) {
        return uint256(keccak256(bytes("sei-private-pay/v1/commitment"))) % FIELD;
    }

    /// @notice Per-chain leaf-fee ceiling (~$0.001 at deploy-time prices,
    ///         with headroom; repricing means a successor pool). ETH chains
    ///         (Base/Robinhood): 2e12 wei. Sei (SEI-denominated): 1e16 wei.
    function leafFeeCapWei(uint256 chainId) public pure returns (uint256) {
        if (chainId == 8453 || chainId == 4663) return 2e12;
        if (chainId == 1329) return 1e16;
        revert("unsupported chain");
    }

    /// @notice Tight beta-range asserts. Pure + public so forge tests pin
    ///         every boundary without broadcasting anything.
    function validateBetaParams(BetaParams memory p, uint256 nowTs) public pure {
        require(p.poolCap > 0 && p.poolCap <= BETA_POOL_CAP_MAX, "poolCap outside beta range (<= $2,500)");
        require(p.maxDeposit > 0 && p.maxDeposit <= BETA_MAX_DEPOSIT_MAX, "maxDeposit outside beta range (<= $50)");
        require(p.maxDeposit <= p.poolCap, "maxDeposit > poolCap");
        require(p.minDeposit == BETA_MIN_DEPOSIT, "minDeposit must be exactly $1 (1e6)");
        require(p.leafFeeWei > 0, "leaf fee must be nonzero on mainnet");
        require(p.leafFeeWei <= leafFeeCapWei(p.chainId), "leaf fee above per-chain beta cap");
        require(p.depositsCloseAt >= nowTs + BETA_SUNSET_MIN, "sunset too soon (< 80 days)");
        require(p.depositsCloseAt <= nowTs + BETA_SUNSET_MAX, "sunset too far (> 100 days; 90-day beta)");
        require(p.escrowMaxFeeAbs > 0 && p.escrowMaxFeeAbs <= BETA_ESCROW_MAX_FEE_ABS_MAX, "escrow max fee outside beta range (<= $1)");
        require(p.escrowMaxFeeAbs <= p.maxDeposit, "escrow max fee > maxDeposit");
    }

    /// @notice Parse + validate the signed ceremony manifest. Returns the
    ///         pinned verifier runtime codehash. Reverts on the unsigned
    ///         template, wrong circuit/depth, wrong public-input count,
    ///         freeze-commit mismatch, or missing lifecycle record.
    function checkManifest(string memory json, string memory expectedFreezeCommit)
        public
        returns (bytes32 verifierCodehash)
    {
        require(
            keccak256(bytes(vm.parseJsonString(json, ".status"))) == keccak256("signed"),
            "ceremony manifest not signed"
        );
        require(
            keccak256(bytes(vm.parseJsonString(json, ".circuit"))) == keccak256("JoinSplit(27)"),
            "manifest circuit is not JoinSplit(27) (wrong depth?)"
        );
        require(vm.parseJsonUint(json, ".publicInputs") == 12, "manifest publicInputs != 12");
        require(bytes(expectedFreezeCommit).length > 0, "EXPECTED_FREEZE_COMMIT required");
        require(
            keccak256(bytes(vm.parseJsonString(json, ".freezeCommit"))) == keccak256(bytes(expectedFreezeCommit)),
            "manifest freezeCommit != EXPECTED_FREEZE_COMMIT"
        );
        require(
            keccak256(bytes(vm.parseJsonString(json, ".lifecycle.commit")))
                == keccak256(bytes(expectedFreezeCommit)),
            "manifest lifecycle proof not recorded for freeze commit"
        );
        require(
            bytes(vm.parseJsonString(json, ".lifecycle.shieldTx")).length > 0
                && bytes(vm.parseJsonString(json, ".lifecycle.exitTx")).length > 0,
            "manifest lifecycle shield/exit txs missing"
        );
        verifierCodehash = vm.parseJsonBytes32(json, ".verifier.runtimeCodehash");
        require(verifierCodehash != bytes32(0), "manifest verifier codehash missing");
    }

    function run() external returns (BatinPool pool, Groth16Verifier verifier, EscrowShieldFactory factory) {
        (uint256 assetId, address token) = _chainConfig();
        bytes32 pinnedCodehash = checkManifest(
            vm.readFile(vm.envString("CEREMONY_MANIFEST")), vm.envString("EXPECTED_FREEZE_COMMIT")
        );
        BetaParams memory p = _envParams();
        validateBetaParams(p, block.timestamp);
        address poseidon5 = vm.envAddress("POSEIDON5");
        require(Poseidon5Pin.isPinned(poseidon5), "poseidon5 not pinned circomlib Poseidon5");
        uint256 envTag = vm.envOr("TAG_COMMITMENT", uint256(0));
        require(envTag == 0 || envTag == derivedTagCommitment(), "TAG_COMMITMENT env does not match derived tag");

        BatinPool.Params memory params = _poolParams(assetId, token, p);
        // ---- Pre-broadcast lifecycle simulation (never sent) ----
        _simulate(params, assetId, token, p, poseidon5, pinnedCodehash);
        // ---- Broadcast ----
        (pool, verifier, factory) = _broadcast(params, assetId, token, p.escrowMaxFeeAbs, poseidon5);
        require(address(verifier).codehash == pinnedCodehash, "broadcast verifier codehash != ceremony manifest pin");
        _assertImmutables(pool, factory, assetId, token, p);
        _readback(pool, verifier, factory, assetId, pinnedCodehash);
    }

    function _chainConfig() internal view returns (uint256 assetId, address token) {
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
    }

    function _envParams() internal view returns (BetaParams memory) {
        return BetaParams({
            chainId: block.chainid,
            maxDeposit: vm.envUint("MAX_DEPOSIT"),
            poolCap: vm.envUint("POOL_CAP"),
            minDeposit: vm.envUint("MIN_DEPOSIT"),
            leafFeeWei: vm.envUint("LEAF_FEE_WEI"),
            depositsCloseAt: vm.envUint("DEPOSITS_CLOSE_AT"),
            escrowMaxFeeAbs: vm.envUint("ESCROW_MAX_FEE_ABS")
        });
    }

    function _poolParams(uint256 assetId, address token, BetaParams memory p)
        internal
        pure
        returns (BatinPool.Params memory)
    {
        BatinPool.AssetConfig[] memory assets = new BatinPool.AssetConfig[](1);
        assets[0] = BatinPool.AssetConfig(assetId, token, p.maxDeposit, p.poolCap, p.minDeposit);
        return BatinPool.Params(
            IJoinSplitVerifier(address(0)), BETA_LEVELS, assets, p.leafFeeWei, p.depositsCloseAt,
            "Batin private beta - unaudited caps apply, emergency exit always open"
        );
    }

    function _broadcast(
        BatinPool.Params memory params,
        uint256 assetId,
        address token,
        uint256 escrowMaxFeeAbs,
        address poseidon5
    ) internal returns (BatinPool pool, Groth16Verifier verifier, EscrowShieldFactory factory) {
        vm.startBroadcast(vm.envUint("DEPLOYER_KEY"));
        verifier = new Groth16Verifier(); // ceremony export at freeze; codehash checked by caller
        params.verifier = IJoinSplitVerifier(address(verifier));
        pool = new BatinPool(params);
        factory = new EscrowShieldFactory(address(pool), assetId, token, escrowMaxFeeAbs, poseidon5);
        vm.stopBroadcast();
    }

    /// @dev Deploy the exact stack in local simulation and exercise the
    ///      lifecycle edges that do not need a prover: verifier codehash
    ///      pin, immutable readback, garbage-proof shield rejection,
    ///      escrow derivation/deploy + escape state. Anything wrong here
    ///      reverts before a single broadcast transaction exists.
    function _simulate(
        BatinPool.Params memory params,
        uint256 assetId,
        address token,
        BetaParams memory p,
        address poseidon5,
        bytes32 pinnedCodehash
    ) internal {
        Groth16Verifier simVerifier = new Groth16Verifier();
        require(
            address(simVerifier).codehash == pinnedCodehash,
            "verifier codehash != ceremony manifest pin (wrong depth or non-ceremony verifier)"
        );
        _simulateGarbageProof(simVerifier);
        params.verifier = IJoinSplitVerifier(address(simVerifier));
        BatinPool simPool = new BatinPool(params);
        EscrowShieldFactory simFactory =
            new EscrowShieldFactory(address(simPool), assetId, token, p.escrowMaxFeeAbs, poseidon5);
        require(simFactory.tagCommitment() == derivedTagCommitment(), "factory tag != derived tag");
        _assertImmutables(simPool, simFactory, assetId, token, p);
        _simulateGarbageShield(simPool, assetId, p);
        _simulateEscrow(simFactory);
        console.log("pre-broadcast simulation OK: verifier pin, immutables, garbage-proof rejection, escrow");
    }

    function _simulateGarbageProof(Groth16Verifier simVerifier) internal view {
        // Garbage proof must not verify (false or revert both acceptable;
        // true is a soundness break and aborts the deploy).
        uint256[2] memory a;
        uint256[2][2] memory b;
        uint256[2] memory c;
        uint256[12] memory pub;
        try simVerifier.verifyProof(a, b, c, pub) returns (bool v) {
            require(!v, "verifier accepts garbage proof");
        } catch {}
    }

    function _simulateGarbageShield(BatinPool simPool, uint256 assetId, BetaParams memory p) internal {
        // Garbage-proof shield must revert (proof check), not insert leaves.
        BatinPool.Proof memory proof;
        BatinPool.TxArgs memory args;
        args.root = simPool.currentRoot();
        args.nullifiers = [bytes32(uint256(1)), bytes32(uint256(2))];
        args.commitments = [bytes32(uint256(3)), bytes32(uint256(4))];
        args.extAmount = int256(p.minDeposit);
        args.publicAssetId = assetId;
        args.outputCount = 1;
        BatinPool.ExtData memory ext;
        ext.encryptedOutput0 = new bytes(113);
        ext.encryptedOutput1 = new bytes(113);
        vm.deal(address(this), p.leafFeeWei);
        try simPool.shield{value: p.leafFeeWei}(proof, args, ext) returns (uint256) {
            revert("simulation: garbage-proof shield succeeded");
        } catch {}
    }

    function _simulateEscrow(EscrowShieldFactory simFactory) internal {
        // Escrow lifecycle edge: derive + deploy one escrow for a dummy
        // receiver point (BabyJubJub base) and check escape state: empty
        // escrow balance < minDeposit, so escapeOpen() must be true.
        (uint256 bx, uint256 by) = BabyJubJub.base();
        address predicted = simFactory.escrowAddress(777, bx, by, 0);
        address escrow = simFactory.deploy(777, bx, by, 0);
        require(escrow == predicted, "simulation: escrow address mismatch");
        require(EscrowShield(escrow).escapeOpen(), "simulation: empty escrow escape should be open (dust rule)");
    }

    function _assertImmutables(
        BatinPool pool,
        EscrowShieldFactory factory,
        uint256 assetId,
        address token,
        BetaParams memory p
    ) internal view {
        require(pool.levels() == BETA_LEVELS, "pool levels != 27 (wrong depth)");
        require(pool.leafFeeWei() == p.leafFeeWei, "leafFeeWei mismatch");
        require(pool.depositsCloseAt() == p.depositsCloseAt, "depositsCloseAt mismatch");
        require(pool.assetToken(assetId) == token, "assetToken mismatch");
        BatinPool.AssetConfig memory cfg = pool.assetConfig(assetId);
        require(cfg.maxDeposit == p.maxDeposit, "maxDeposit mismatch");
        require(cfg.poolCap == p.poolCap, "poolCap mismatch");
        require(cfg.minDeposit == p.minDeposit, "minDeposit mismatch");
        require(address(factory.pool()) == address(pool), "factory pool mismatch");
        require(factory.assetId() == assetId, "factory assetId mismatch");
        require(factory.token() == token, "factory token mismatch");
        require(factory.maxFeeAbs() == p.escrowMaxFeeAbs, "factory maxFeeAbs mismatch");
        require(factory.tagCommitment() == derivedTagCommitment(), "factory tag mismatch");
    }

    /// @dev Post-deploy readback: print every immutable for the deployment record.
    function _readback(
        BatinPool pool,
        Groth16Verifier verifier,
        EscrowShieldFactory factory,
        uint256 assetId,
        bytes32 pinnedCodehash
    ) internal view {
        console.log("chainId", block.chainid);
        console.log("verifier", address(verifier));
        console.log("verifierCodehash");
        console.logBytes32(address(verifier).codehash);
        console.log("manifestPinnedCodehash");
        console.logBytes32(pinnedCodehash);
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
        console.log("tagCommitment", factory.tagCommitment());
        console.log("escrowMaxFeeAbs", factory.maxFeeAbs());
    }
}
