// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {EscrowShieldFactory, IBatinPoolShield, IPoseidon5} from "../src/EscrowShield.sol";
import {BatinNames} from "../src/BatinNames.sol";

/// @notice Deploys one EscrowShieldFactory per allowlisted stablecoin asset of an
///         already-deployed multi-asset BatinPool, on testnet ONLY:
///           Base Sepolia (84532):    id 2 USDC + id 3 MockUSDG
///           Robinhood testnet (46630): id 3 MockUSDG (USDG is the dollar there)
///         The pool deploy scripts (DeployBaseSepolia / DeployRobinhoodTestnet)
///         deploy only the pool (+ MockUSDG); run this right after, pointing it at
///         that pool. A receiver has one shield address per asset per chain, so
///         every stablecoin asset needs its own factory — there is no shared one.
///         NOT FOR PRODUCTION: unaudited, single-party testnet trusted setup.
/// @dev Env (deployer key never on a command line you paste anywhere, never committed):
///        DEPLOYER_KEY          required
///        BATIN_POOL            required, the multi-asset pool just deployed
///        TOKEN_ID2             Base only; default canonical Base Sepolia USDC
///        TOKEN_ID3             required both chains (MockUSDG from the pool deploy;
///                              no canonical USDG exists on either testnet)
///        ESCROW_MAX_FEE_ABS    optional, raw 6dp units, default 1e6 (1 dollar stable)
///        POSEIDON5             optional existing circomlib Poseidon5; pin-checked
///                              (codehash + test vector) and reused, never trusted blind
///        POSEIDON5_CREATION_CODE  hex creation code from circomlibjs
///                              poseidonContract.createCode(5); required if POSEIDON5
///                              is unset. The deployed runtime is pin-checked the
///                              same way, in simulation before any broadcast.
///        POSEIDON5_CODEHASH    optional override of the pinned runtime codehash,
///                              only for a regenerated Poseidon5; the test vector
///                              check still applies and a mismatch with the pin is
///                              logged loudly.
///        TAG_COMMITMENT        optional; if set it must equal the value the
///                              factory constructor derives (deriveTag). The
///                              tag is never a deploy parameter.
///        DEPLOY_BATIN_NAMES    optional "1" to also deploy BatinNames. Default off:
///                              names are canonical on Sei (deployments/atlantic-2.json)
///                              and no client reads them on these chains yet.
///        BATIN_NAMES_SEED_COUNT + BATIN_NAMES_SEED_<i>_NAME/_OWNER_PUB/_VIEW_X/
///        _VIEW_Y/_AUTH_X/_AUTH_Y
///                              constructor-seeded reserved official names.
///                              Seeding is constructor-only (no admin key), so
///                              the list must be final before deploy. Count 0
///                              deploys with reserved names unseeded (they
///                              can never be claimed; loud warning logged).
contract DeployEscrowFactories is Script {
    address constant BASE_SEPOLIA_USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;
    /// @dev Runtime codehash of circomlibjs poseidonContract.createCode(5), identical
    ///      on every chain it was deployed to (verified Base Sepolia
    ///      0xd35e3ca3766cf55c67e1324868d4408d1ed706c0 and Celo Sepolia
    ///      0xbca5205e087f3e7187a13e9c38ae8cf9faafa47f, deployments/escrow-shield.json).
    bytes32 constant POSEIDON5_CODEHASH_PIN = 0xa8ed314c126cc96256257e54ee670ade6c4158d7aa8c770eba83bafb8cd3fddf;
    /// @dev poseidon([1,2,3,4,5]) under the circomlib parameter set; read from the
    ///      deployed Base Sepolia Poseidon5 above. Catches a wrong-arity or
    ///      wrong-parameter Poseidon even if its codehash was overridden.
    uint256 constant POSEIDON5_VECTOR_12345 =
        6183221330272524995739186171720101788151706631170188140075976616310159254464;
    /// @dev BN254 scalar field modulus r (packages/sdk/src/constants.ts FIELD).
    uint256 constant FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617;

    struct Asset {
        uint256 id;
        address token;
    }

    function run() external returns (address poseidon5, address factoryId2, address factoryId3, address batinNames) {
        require(
            block.chainid == 84532 || block.chainid == 46630 || block.chainid == 1328 || block.chainid == 99801
                || block.chainid == 97 || block.chainid == 11142220,
            "supported testnet only"
        );
        address pool = vm.envAddress("BATIN_POOL");
        require(pool.code.length > 0, "BATIN_POOL has no code");
        uint256 maxFeeAbs = vm.envOr("ESCROW_MAX_FEE_ABS", uint256(1e6));
        require(maxFeeAbs > 0 && maxFeeAbs <= 100_000e6, "ESCROW_MAX_FEE_ABS out of range");
        uint256 tag = _tagCommitment();

        Asset[] memory assets = _assets();
        for (uint256 i = 0; i < assets.length; i++) {
            _preflightAsset(pool, assets[i]);
        }

        // Resolve Poseidon5 and pin-check it before broadcasting anything. When
        // deploying fresh, the creation code is first executed in simulation
        // (outside startBroadcast it is never sent) so a bad bytecode fails here,
        // not after a real deploy transaction.
        bytes memory creationCode;
        poseidon5 = vm.envOr("POSEIDON5", address(0));
        if (poseidon5 != address(0)) {
            _pinCheckPoseidon5(poseidon5);
        } else {
            creationCode = vm.envBytes("POSEIDON5_CREATION_CODE");
            require(creationCode.length > 0, "set POSEIDON5 or POSEIDON5_CREATION_CODE");
            _pinCheckPoseidon5(_create(creationCode));
        }

        uint256 key = vm.envUint("DEPLOYER_KEY");
        vm.startBroadcast(key);
        if (poseidon5 == address(0)) {
            poseidon5 = _create(creationCode);
            _pinCheckPoseidon5(poseidon5);
        }
        for (uint256 i = 0; i < assets.length; i++) {
            EscrowShieldFactory factory =
                new EscrowShieldFactory(pool, assets[i].id, assets[i].token, maxFeeAbs, poseidon5);
            if (assets[i].id == 2) factoryId2 = address(factory);
            if (assets[i].id == 3) factoryId3 = address(factory);
        }
        if (vm.envOr("DEPLOY_BATIN_NAMES", uint256(0)) == 1) {
            batinNames = address(new BatinNames(_nameSeeds()));
        }
        vm.stopBroadcast();

        _readback(pool, poseidon5, factoryId2, factoryId3, batinNames, maxFeeAbs, tag);
    }

    /// @dev Reserved official-name seeds from env (see header). Validated by
    ///      the BatinNames constructor; duplicates/bad points revert there.
    function _nameSeeds() internal view returns (BatinNames.Seed[] memory seeds) {
        uint256 count = vm.envOr("BATIN_NAMES_SEED_COUNT", uint256(0));
        require(count <= 64, "BATIN_NAMES_SEED_COUNT > 64");
        if (count == 0) {
            console.log("WARNING: BatinNames deploying with NO seeded reserved names;");
            console.log("reserved names (batin/support/...) will never resolve on this deployment.");
        }
        seeds = new BatinNames.Seed[](count);
        for (uint256 i = 0; i < count; i++) {
            string memory prefix = string.concat("BATIN_NAMES_SEED_", vm.toString(i), "_");
            seeds[i] = BatinNames.Seed(
                vm.envString(string.concat(prefix, "NAME")),
                vm.envUint(string.concat(prefix, "OWNER_PUB")),
                vm.envUint(string.concat(prefix, "VIEW_X")),
                vm.envUint(string.concat(prefix, "VIEW_Y")),
                vm.envUint(string.concat(prefix, "AUTH_X")),
                vm.envUint(string.concat(prefix, "AUTH_Y"))
            );
        }
    }

    function _assets() internal view returns (Asset[] memory assets) {
        if (block.chainid == 84532) {
            assets = new Asset[](2);
            assets[0] = Asset(2, vm.envOr("TOKEN_ID2", BASE_SEPOLIA_USDC));
            assets[1] = Asset(3, vm.envAddress("TOKEN_ID3"));
        } else if (block.chainid == 46630) {
            assets = new Asset[](1);
            assets[0] = Asset(3, vm.envAddress("TOKEN_ID3"));
        } else {
            // Sei / Elysium / BNB / Celo redeploy generation: asset 2 USDC only.
            assets = new Asset[](1);
            assets[0] = Asset(2, vm.envAddress("TOKEN_ID2"));
        }
    }

    /// @dev The factory constructor already enforces pool.assetToken(id) == token;
    ///      checking here first fails before any gas is spent and names the asset.
    function _preflightAsset(address pool, Asset memory asset) internal view {
        require(asset.token.code.length > 0, "token has no code");
        require(IBatinPoolShield(pool).assetToken(asset.id) == asset.token, "pool assetToken mismatch for asset id");
        (bool ok, bytes memory ret) = asset.token.staticcall(abi.encodeWithSignature("decimals()"));
        require(ok && abi.decode(ret, (uint256)) == 6, "token decimals != 6");
    }

    /// @dev Same derivation as packages/sdk/src/constants.ts deriveTag():
    ///      keccak256(utf8(label)) mod r. The label is a frozen protocol identifier.
    function _tagCommitment() internal view returns (uint256 tag) {
        tag = uint256(keccak256(bytes("sei-private-pay/v1/commitment"))) % FIELD;
        uint256 envTag = vm.envOr("TAG_COMMITMENT", uint256(0));
        require(envTag == 0 || envTag == tag, "TAG_COMMITMENT env does not match derived tag");
    }

    function _pinCheckPoseidon5(address poseidon5) internal view {
        require(poseidon5.code.length > 0, "poseidon5 has no code");
        bytes32 expected = vm.envOr("POSEIDON5_CODEHASH", POSEIDON5_CODEHASH_PIN);
        if (expected != POSEIDON5_CODEHASH_PIN) {
            console.log("WARNING: POSEIDON5_CODEHASH override differs from the pinned circomlib codehash");
        }
        require(poseidon5.codehash == expected, "poseidon5 codehash != pinned circomlib Poseidon5");
        uint256[5] memory input = [uint256(1), 2, 3, 4, 5];
        require(IPoseidon5(poseidon5).poseidon(input) == POSEIDON5_VECTOR_12345, "poseidon5 test vector mismatch");
    }

    function _create(bytes memory creationCode) internal returns (address deployed) {
        assembly {
            deployed := create(0, add(creationCode, 0x20), mload(creationCode))
        }
        require(deployed != address(0), "poseidon5 create failed");
    }

    function _readback(
        address pool,
        address poseidon5,
        address factoryId2,
        address factoryId3,
        address batinNames,
        uint256 maxFeeAbs,
        uint256 tag
    ) internal view {
        console.log("chainId", block.chainid);
        console.log("pool", pool);
        console.log("poseidon5", poseidon5);
        console.log("tagCommitment", tag);
        console.log("escrowMaxFeeAbs", maxFeeAbs);
        if (factoryId2 != address(0)) _readbackFactory(factoryId2);
        if (factoryId3 != address(0)) _readbackFactory(factoryId3);
        if (batinNames != address(0)) console.log("batinNames", batinNames);
    }

    function _readbackFactory(address factoryAddr) internal view {
        EscrowShieldFactory factory = EscrowShieldFactory(factoryAddr);
        console.log("factory assetId", factory.assetId());
        console.log("  factory", factoryAddr);
        console.log("  pool", factory.pool());
        console.log("  token", factory.token());
        console.log("  maxFeeAbs", factory.maxFeeAbs());
        console.log("  poseidon5", factory.poseidon5());
        console.log("  tagCommitment", factory.tagCommitment());
    }
}
