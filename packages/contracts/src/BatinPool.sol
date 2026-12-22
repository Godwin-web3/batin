// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {IncrementalMerkleTree} from "./IncrementalMerkleTree.sol";

interface IJoinSplitVerifier {
    function verifyProof(
        uint256[2] calldata a,
        uint256[2][2] calldata b,
        uint256[2] calldata c,
        uint256[12] calldata pubSignals
    ) external view returns (bool);
}

interface IERC20Min {
    function balanceOf(address) external view returns (uint256);
}

/// @title BatinPool: shared multi-asset shielded pool, one per chain per generation.
/// @dev Non-upgradeable, no owner, no ASP: deposits insert instantly. Screening
///      happens at the edges (beta invites, ramps, checkout), never in the
///      money path.
///
///      Multi-asset model (Railgun / Privacy Pools v2 style): ONE Merkle tree
///      shared by every allowlisted asset, so a private transfer
///      (publicAssetId = 0) does not reveal which asset moved. Each note
///      commitment binds its asset id in-circuit
///      (Poseidon(TAG_COMMITMENT, tokenId, amount, ownerPub, blinding)) and a
///      proof carries a single private tokenId for all inputs and outputs,
///      so conservation is same-asset only: no proof can turn a USDC note
///      into a USDG/cNGN note. When value crosses the pool edge
///      (shield/unshield/exit, or a nonzero relayer fee) the circuit forces
///      tokenId == publicAssetId, and this contract maps that id to exactly
///      one allowlisted token. Chain and pool are public inputs set by this
///      contract, never calldata, so proofs cannot replay across pools or
///      chains; the asset id therefore only needs to be unambiguous inside
///      this pool, and the constructor allowlist binds id -> token forever.
///
///      The allowlist is constructor-only: there is no setter, no admin key,
///      and no way to add an asset to a deployed pool. Adding an asset (or
///      repricing caps/fees) means a successor pool generation and migration
///      via emergency exit + re-shield; the old pool stays exitable forever.
///      Only 6-decimal stablecoins may be allowlisted (USDC/USD G/cNGN model);
///      arbitrary ERC-20s are rejected by design because fee-on-transfer,
///      rebasing, or callback tokens break backing accounting. The shield
///      balance-delta check additionally rejects any token that delivers
///      less than the shielded amount.
///
///      Issuer risk is per asset and cannot be coded away: if an issuer
///      freezes/pauses its token at this contract, that asset's notes cannot
///      unshield until the issuer relents, but other assets in the same tree
///      keep working. Per-asset caps bound that blast radius. See
///      docs/multi-asset-pool.md.
contract BatinPool is IncrementalMerkleTree {
    // ---------------------------------------------------------------- constants & immutables
    /// @notice Readable on-chain notice set at deploy (explorers show it on the Read tab).
    ///         Constructor-supplied so a mainnet pool never self-labels as testnet.
    string public securityNotice;

    /// @notice Semantic asset ids, shared across chains so notes, claim links
    ///         and SDK config mean the same thing everywhere. The contract
    ///         does not enforce symbol identity: deploy scripts assert the
    ///         token at each id, and clients must verify assetToken(id)
    ///         against their pinned registry before labelling a balance.
    uint256 public constant ASSET_NONE = 0;
    uint256 public constant ASSET_NATIVE = 1;
    uint256 public constant ASSET_USDC = 2;
    uint256 public constant ASSET_USDG = 3;
    uint256 public constant ASSET_CNGN = 4;
    uint256 public constant CIPHERTEXT_LENGTH = 113;
    uint256 internal constant AMOUNT_LIMIT = 1 << 96;
    uint256 internal constant MAX_ASSETS = 8;

    IJoinSplitVerifier public immutable verifier;
    /// @notice Anti-spam leaf fee, in native wei, paid by whoever submits a
    ///         leaf-inserting transaction (shield or transact; user, relayer,
    ///         sweeper, or sponsor) and locked in the pool.
    /// @dev Every shield and transact inserts one or two leaves. Without a
    ///      per-insertion cost, a dust note can be spent to oneself forever,
    ///      filling the tree for gas only (the circuit ban stops dummy-only
    ///      spends, not recycling). A fixed native fee leaks neither asset
    ///      nor amount (same for every shield/transfer), and a
    ///      sponsor/relayer can pay it for normal users. Charging shield too
    ///      closes the bypass where leaves were inserted on approval for
    ///      free. Set at deploy so it is <= ~0.001 USD equivalent on that
    ///      chain; 0 disables it (testnet). Immutable: repricing means a new
    ///      pool (migration), never an owner knob. See docs/depth27-antispam.md.
    uint256 public immutable leafFeeWei;
    /// @notice Immutable deposit sunset (unix seconds; 0 = never). After it,
    ///         shield() reverts but transact/emergencyExit are untouched, so
    ///         migration never needs an admin pause key and withdrawals can
    ///         never be trapped by it. Beta pools set a date; extending life
    ///         means deploying a successor pool.
    uint256 public immutable depositsCloseAt;

    /// @notice One allowlisted asset. token == address(0) only for
    ///         ASSET_NATIVE. Caps are raw token units (6dp stablecoins,
    ///         18dp native). minDeposit stops dust shields filling the tree
    ///         at leaf-fee+gas only; impossible to add later, so immutable.
    struct AssetConfig {
        uint256 assetId;
        address token;
        uint256 maxDeposit;
        uint256 poolCap;
        uint256 minDeposit;
    }

    struct Params {
        IJoinSplitVerifier verifier;
        uint256 levels;
        AssetConfig[] assets;
        uint256 leafFeeWei;
        uint256 depositsCloseAt;
        string securityNotice;
    }

    // ---------------------------------------------------------------- state
    /// @notice Allowlist written once in the constructor; no setter exists.
    ///         An asset exists iff maxDeposit != 0 (constructor enforces > 0).
    mapping(uint256 assetId => AssetConfig) internal _assets;
    uint256[] public assetIds;

    /// @notice Internal backing per asset: unspent notes, i.e. what the pool
    ///         owes note holders of that asset. Caps measure this, not raw
    ///         balance, so donations/forced sends/locked leaf fees cannot
    ///         consume cap headroom or be unshielded as backing.
    mapping(uint256 assetId => uint256) public backingTotal;
    mapping(bytes32 nullifier => bool) public nullifierSpent;

    uint256 private _lock = 1;

    // ---------------------------------------------------------------- types
    struct Proof {
        uint256[2] a;
        uint256[2][2] b;
        uint256[2] c;
    }

    /// @dev Public inputs supplied by the caller. chainId and pool are NEVER taken from calldata.
    ///      outputCount (0, 1 or 2) is a circuit public input: how many of the two output
    ///      commitments are inserted as leaves. The circuit forces outputs past the count to
    ///      be zero-amount, so skipping them cannot hide value. Count 0 is the emergency
    ///      exit (both outputs zero, withdraw only, inserts nothing). Inserted outputs may
    ///      still be zero padding, so private transfers can keep the uniform two-leaf shape.
    ///      See docs/emergency-exit-variable-insertion.md.
    struct TxArgs {
        bytes32 root;
        bytes32[2] nullifiers;
        bytes32[2] commitments;
        int256 extAmount;
        uint256 fee;
        uint256 publicAssetId;
        uint256 outputCount;
    }

    struct ExtData {
        address recipient;
        address relayer;
        bytes encryptedOutput0;
        bytes encryptedOutput1;
    }

    // ---------------------------------------------------------------- events
    /// @notice Instant shield: leaves inserted in the same tx. firstLeafIndex
    ///         + outputCount say exactly which commitments entered the tree;
    ///         ciphertexts ride here and in NewCommitment, so indexers never
    ///         need a join to make a note findable.
    event Shielded(
        address indexed depositor,
        uint256 indexed assetId,
        uint256 amount,
        uint256 firstLeafIndex,
        uint256 outputCount,
        bytes32 commitment0,
        bytes32 commitment1,
        bytes encryptedOutput0,
        bytes encryptedOutput1
    );
    event NewCommitment(bytes32 indexed commitment, uint256 indexed leafIndex, bytes encryptedOutput);
    event NewNullifier(bytes32 indexed nullifier);
    event Unshield(address indexed recipient, uint256 indexed assetId, uint256 amount, address relayer, uint256 fee);
    /// @dev Canonical exit event. Emergency exit does NOT also emit Unshield
    ///      (indexers summing Unshield would double-count).
    event EmergencyExit(address indexed recipient, uint256 indexed assetId, uint256 amount, address relayer, uint256 fee);
    event LeafFeePaid(address indexed payer, uint256 amount);

    // ---------------------------------------------------------------- errors
    error Reentrancy();
    error BadAsset();
    error BadKind();
    error BadAmount();
    error CapExceeded();
    error BadMsgValue();
    error UnknownRoot();
    error NullifierSpent();
    error DuplicateNullifier();
    error NotCanonical();
    error BadCiphertext();
    error RelayerMismatch();
    error InvalidProof();
    error TransferFailed();
    error BadLeafFee();
    error DepositsClosed();
    error BadConstructor();

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(Params memory p) IncrementalMerkleTree(p.levels) {
        // Freeze guards: every value below is immutable, so a stupid-but-valid
        // deploy must revert here, not brick a live pool.
        if (address(p.verifier) == address(0)) revert BadConstructor();
        if (address(p.verifier).code.length == 0) revert BadConstructor();
        if (p.levels < 2 || p.levels > 27) revert BadConstructor(); // deploy scripts assert 27 for real pools
        if (p.assets.length == 0 || p.assets.length > MAX_ASSETS) revert BadConstructor();
        if (p.leafFeeWei > 0.01 ether) revert BadConstructor();
        if (p.depositsCloseAt != 0 && (p.depositsCloseAt < block.timestamp + 30 days || p.depositsCloseAt > block.timestamp + 730 days)) revert BadConstructor();
        if (bytes(p.securityNotice).length == 0 || bytes(p.securityNotice).length > 200) revert BadConstructor();
        verifier = p.verifier;
        leafFeeWei = p.leafFeeWei;
        depositsCloseAt = p.depositsCloseAt;
        securityNotice = p.securityNotice;

        for (uint256 i = 0; i < p.assets.length; i++) {
            AssetConfig memory a = p.assets[i];
            // Id 0 is the private-transfer sentinel; ids stay small registry
            // numbers (2=USDC, 3=USDG, 4=cNGN) so a typo'd id cannot squat
            // an unreviewed slot in the note space.
            if (a.assetId == ASSET_NONE || a.assetId > 255) revert BadConstructor();
            // Duplicate id/token checks read the constructor array, never
            // storage: a fresh deploy must not depend on prior state.
            for (uint256 j = 0; j < i; j++) {
                if (p.assets[j].assetId == a.assetId) revert BadConstructor();
                if (a.token != address(0) && p.assets[j].token == a.token) revert BadConstructor();
            }
            if (a.maxDeposit == 0 || a.poolCap < a.maxDeposit) revert BadConstructor();
            if (a.minDeposit > a.maxDeposit) revert BadConstructor();
            if (a.assetId == ASSET_NATIVE) {
                if (a.token != address(0)) revert BadConstructor();
                if (a.maxDeposit > 1_000_000 ether || a.poolCap > 100_000_000 ether) revert BadConstructor();
            } else {
                if (a.token == address(0) || a.token.code.length == 0) revert BadConstructor();
                // 6dp stablecoins only (USDC/USD G/cNGN). Any other decimals
                // model would silently misprice caps, mins and UI amounts.
                (bool ok, bytes memory ret) = a.token.staticcall(abi.encodeWithSignature("decimals()"));
                if (!ok || ret.length != 32 || abi.decode(ret, (uint256)) != 6) revert BadConstructor();
                // Typo guards, not policy: beta caps are set far below these
                // in the deploy script. 10M units max deposit still leaves
                // room for a cNGN pool (10M naira) alongside dollar pools.
                if (a.maxDeposit > 10_000_000e6 || a.poolCap > 1_000_000_000e6) revert BadConstructor();
                // One token, one id (checked above): the same token under
                // two ids would split backing and confuse client registries.
            }
            _assets[a.assetId] = a;
            assetIds.push(a.assetId);
        }
    }

    // ================================================================ asset registry views

    function assetCount() external view returns (uint256) {
        return assetIds.length;
    }

    /// @notice Full config for an asset id; maxDeposit == 0 means not allowlisted.
    function assetConfig(uint256 assetId) external view returns (AssetConfig memory) {
        return _assets[assetId];
    }

    /// @notice Token bound to an asset id (address(0) for native / unknown id).
    function assetToken(uint256 assetId) external view returns (address) {
        return _assets[assetId].token;
    }

    function _config(uint256 assetId) internal view returns (AssetConfig storage cfg) {
        cfg = _assets[assetId];
        if (cfg.maxDeposit == 0) revert BadAsset();
    }

    // ================================================================ shield

    /// @notice Shield an allowlisted asset: native (msg.value == amount +
    ///         leafFeeWei) or a 6dp stablecoin (transferFrom; msg.value ==
    ///         leafFeeWei). Leaves insert atomically in this tx: no pending
    ///         state, no approval, no undo. Returns the first leaf index.
    function shield(Proof calldata proof, TxArgs calldata args, ExtData calldata ext)
        external
        payable
        nonReentrant
        returns (uint256 firstLeafIndex)
    {
        if (depositsCloseAt != 0 && block.timestamp >= depositsCloseAt) revert DepositsClosed();
        uint256 asset = args.publicAssetId;
        AssetConfig storage cfg = _config(asset);
        if (args.extAmount <= 0) revert BadKind();
        if (args.outputCount != 1 && args.outputCount != 2) revert BadKind();
        if (args.fee != 0 || ext.relayer != address(0) || ext.recipient != address(0)) revert BadKind();
        uint256 amount = uint256(args.extAmount);
        if (amount > cfg.maxDeposit) revert CapExceeded();
        if (amount < cfg.minDeposit) revert BadAmount();
        if (asset == ASSET_NATIVE) {
            if (msg.value != amount + leafFeeWei) revert BadLeafFee();
        } else if (msg.value != leafFeeWei) {
            revert BadLeafFee();
        }
        if (leafFeeWei != 0) emit LeafFeePaid(msg.sender, leafFeeWei);
        backingTotal[asset] += amount;
        if (backingTotal[asset] > cfg.poolCap) revert CapExceeded();

        _verifyAndNullify(proof, args, ext);

        bytes32[] memory leaves = new bytes32[](args.outputCount);
        leaves[0] = args.commitments[0];
        if (args.outputCount == 2) leaves[1] = args.commitments[1];
        firstLeafIndex = _insertLeaves(leaves);
        emit NewCommitment(args.commitments[0], firstLeafIndex, ext.encryptedOutput0);
        if (args.outputCount == 2) {
            emit NewCommitment(args.commitments[1], firstLeafIndex + 1, ext.encryptedOutput1);
        }
        emit Shielded(
            msg.sender, asset, amount, firstLeafIndex, args.outputCount,
            args.commitments[0], args.commitments[1], ext.encryptedOutput0, ext.encryptedOutput1
        );

        if (asset != ASSET_NATIVE) {
            uint256 before = IERC20Min(cfg.token).balanceOf(address(this));
            _callToken(cfg.token, abi.encodeWithSelector(0x23b872dd, msg.sender, address(this), amount));
            if (IERC20Min(cfg.token).balanceOf(address(this)) - before != amount) revert TransferFailed();
        }
    }

    // ================================================================ transfer / claim / unshield

    /// @notice Private transfer or claim (publicAssetId = 0, asset hidden) or
    ///         unshield (publicAssetId != 0, extAmount < 0, paid in that asset).
    /// @dev Payable only for the anti-spam leaf fee: msg.value must equal
    ///      leafFeeWei exactly (0 on pools deployed without it). The fee stays
    ///      locked in the pool; it is never paid out, so it cannot be farmed
    ///      back by the spammer. Shield charges the same fee (see shield()).
    ///      Inserts outputCount leaves (1 or 2). outputCount = 0 is rejected here:
    ///      a zero-output withdrawal is an emergency exit (no leaf fee, no leaves),
    ///      and forcing it through emergencyExit keeps the two paths unambiguous.
    ///      The relayer fee is denominated in the unshielded asset and bound
    ///      by the proof; a private transfer pays no in-circuit fee.
    function transact(Proof calldata proof, TxArgs calldata args, ExtData calldata ext)
        external
        payable
        nonReentrant
    {
        if (msg.value != leafFeeWei) revert BadLeafFee();
        if (leafFeeWei != 0) emit LeafFeePaid(msg.sender, leafFeeWei);
        uint256 asset = args.publicAssetId;
        if (args.outputCount != 1 && args.outputCount != 2) revert BadKind();
        AssetConfig storage cfg = _assets[ASSET_NONE]; // empty unless unshielding
        if (asset == ASSET_NONE) {
            if (args.extAmount != 0 || args.fee != 0 || ext.recipient != address(0)) revert BadKind();
        } else {
            cfg = _config(asset);
            if (args.extAmount >= 0 || ext.recipient == address(0)) revert BadKind();
            if (args.fee != 0 && ext.relayer == address(0)) revert RelayerMismatch();
        }
        if (ext.relayer != address(0) && msg.sender != ext.relayer) revert RelayerMismatch();

        _verifyAndNullify(proof, args, ext);

        bytes32[] memory leaves = new bytes32[](args.outputCount);
        leaves[0] = args.commitments[0];
        if (args.outputCount == 2) leaves[1] = args.commitments[1];
        uint256 first = _insertLeaves(leaves);
        emit NewCommitment(args.commitments[0], first, ext.encryptedOutput0);
        if (args.outputCount == 2) emit NewCommitment(args.commitments[1], first + 1, ext.encryptedOutput1);

        if (asset != ASSET_NONE) {
            uint256 out = uint256(-args.extAmount);
            if (out + args.fee > backingTotal[asset]) revert BadAmount();
            backingTotal[asset] -= out + args.fee;
            emit Unshield(ext.recipient, asset, out, ext.relayer, args.fee);
            _send(asset, cfg.token, ext.recipient, out);
            if (args.fee != 0) _send(asset, cfg.token, ext.relayer, args.fee);
        }
    }

    /// @notice Emergency exit: withdraw inserting NO leaves (outputCount = 0, both outputs
    ///         proven zero-amount in-circuit). Works even when the tree is full, which is
    ///         the point: a full tree must never lock notes in. Usable at any time, not
    ///         only when full, so the path is exercised by ordinary exact unshields.
    /// @dev No leaf fee: it creates no leaves, so there is nothing to price, and charging
    ///      one would tax escaping a full tree. msg.value must be 0. The relayer fee
    ///      (args.fee, in the withdrawn asset) works exactly as in transact: a relayer
    ///      can submit for a recipient with no native balance, and the proof binds
    ///      recipient, relayer, amount, asset, chain and pool, so a copied exit proof
    ///      can only pay the bound recipient. Spends at most two notes per exit (the
    ///      circuit's input count); exiting more notes means repeated exits. Change is
    ///      impossible by construction: amount + fee must equal the spent notes exactly.
    function emergencyExit(Proof calldata proof, TxArgs calldata args, ExtData calldata ext)
        external
        payable
        nonReentrant
    {
        if (msg.value != 0) revert BadMsgValue();
        uint256 asset = args.publicAssetId;
        AssetConfig storage cfg = _config(asset);
        if (args.outputCount != 0) revert BadKind();
        if (args.extAmount >= 0 || ext.recipient == address(0)) revert BadKind();
        if (args.fee != 0 && ext.relayer == address(0)) revert RelayerMismatch();
        if (ext.relayer != address(0) && msg.sender != ext.relayer) revert RelayerMismatch();

        _verifyAndNullify(proof, args, ext);

        uint256 out = uint256(-args.extAmount);
        if (out + args.fee > backingTotal[asset]) revert BadAmount();
        backingTotal[asset] -= out + args.fee;
        emit EmergencyExit(ext.recipient, asset, out, ext.relayer, args.fee);
        _send(asset, cfg.token, ext.recipient, out);
        if (args.fee != 0) _send(asset, cfg.token, ext.relayer, args.fee);
    }

    // ================================================================ internals

    function _verifyAndNullify(Proof calldata proof, TxArgs calldata args, ExtData calldata ext) internal {
        if (ext.encryptedOutput0.length != CIPHERTEXT_LENGTH || ext.encryptedOutput1.length != CIPHERTEXT_LENGTH) {
            revert BadCiphertext();
        }
        if (!isKnownRoot(args.root)) revert UnknownRoot();
        if (args.extAmount <= -int256(AMOUNT_LIMIT) || args.extAmount >= int256(AMOUNT_LIMIT)) revert BadAmount();
        if (args.fee >= AMOUNT_LIMIT) revert BadAmount();
        bytes32 n0 = args.nullifiers[0];
        bytes32 n1 = args.nullifiers[1];
        if (n0 == n1) revert DuplicateNullifier();
        if (nullifierSpent[n0] || nullifierSpent[n1]) revert NullifierSpent();
        if (
            uint256(n0) >= FIELD_SIZE || uint256(n1) >= FIELD_SIZE || uint256(args.commitments[0]) >= FIELD_SIZE
                || uint256(args.commitments[1]) >= FIELD_SIZE
        ) revert NotCanonical();

        if (args.outputCount > 2) revert BadKind();
        uint256[12] memory pub;
        pub[0] = uint256(args.root);
        pub[1] = uint256(n0);
        pub[2] = uint256(n1);
        pub[3] = uint256(args.commitments[0]);
        pub[4] = uint256(args.commitments[1]);
        pub[5] = args.extAmount >= 0 ? uint256(args.extAmount) : FIELD_SIZE - uint256(-args.extAmount);
        pub[6] = args.fee;
        pub[7] = args.publicAssetId;
        pub[8] = block.chainid;
        pub[9] = uint256(uint160(address(this)));
        pub[10] = extDataHash(ext);
        pub[11] = args.outputCount;
        if (!verifier.verifyProof(proof.a, proof.b, proof.c, pub)) revert InvalidProof();

        nullifierSpent[n0] = true;
        nullifierSpent[n1] = true;
        emit NewNullifier(n0);
        emit NewNullifier(n1);
    }

    function extDataHash(ExtData calldata ext) public pure returns (uint256) {
        return uint256(keccak256(abi.encode(ext.recipient, ext.relayer, ext.encryptedOutput0, ext.encryptedOutput1)))
            % FIELD_SIZE;
    }

    function _send(uint256 asset, address token, address to, uint256 amount) internal {
        if (asset == ASSET_NATIVE) {
            (bool ok,) = to.call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else {
            _callToken(token, abi.encodeWithSelector(0xa9059cbb, to, amount)); // transfer
        }
    }

    /// @dev SafeERC20-style call: success and (no return data or true).
    function _callToken(address token, bytes memory data) internal {
        (bool ok, bytes memory ret) = token.call(data);
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }
}
