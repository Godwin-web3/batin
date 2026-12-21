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

/// @title BatinPool: shielded SEI + USDC pool (Spec v2.1 sections 5-7). TESTNET ONLY.
/// @notice NOT FOR PRODUCTION. The Groth16 verifier comes from a single-party hackathon/testnet
///         trusted setup: whoever ran it could forge proofs and drain this pool. Not audited.
/// @dev No owner, no upgrade, no sweep, no verifier swap. The only privileged role is the ASP
///      poster, which can only move a PENDING deposit to APPROVED (insert it into the tree).
contract BatinPool is IncrementalMerkleTree {
    // ---------------------------------------------------------------- constants & immutables
    /// @notice Readable on-chain warning (explorers show it on the Read tab).
    string public constant SECURITY_NOTICE =
        "TESTNET ONLY - NOT FOR PRODUCTION: single-party trusted setup (forgeable by its operator), unaudited";

    uint256 public constant ASSET_NONE = 0;
    uint256 public constant ASSET_SEI = 1;
    uint256 public constant ASSET_USDC = 2;
    uint256 public constant CIPHERTEXT_LENGTH = 113;
    uint256 internal constant AMOUNT_LIMIT = 1 << 96;

    IJoinSplitVerifier public immutable verifier;
    address public immutable usdc;
    /// @notice Anti-spam leaf fee, in native wei, paid by whoever submits a
    ///         leaf-inserting transaction (shield or transact; user, relayer,
    ///         sweeper, or sponsor) and locked in the pool.
    /// @dev Every shield (on approval) and transact inserts one or two leaves.
    ///      Without a per-insertion cost, a
    ///      dust note can be spent to oneself forever, filling the tree for
    ///      gas only (the circuit ban stops dummy-only spends, not recycling).
    ///      A fixed native fee leaks neither asset nor amount (same for every
    ///      shield/transfer), and a sponsor/relayer can pay it for normal
    ///      users. Charging shield too closes the bypass where leaves were
    ///      inserted on approval for free. Set at deploy so it is <= ~0.001 USD equivalent on that
    ///      chain; 0 disables it (testnet). Immutable: repricing means a new
    ///      pool (migration), never an owner knob. See docs/depth27-antispam.md.
    uint256 public immutable leafFeeWei;
    address public immutable aspPoster;
    uint256 public immutable maxDepositSei;
    uint256 public immutable maxDepositUsdc;
    uint256 public immutable poolCapSei;
    uint256 public immutable poolCapUsdc;
    /// @notice Immutable deposit sunset (unix seconds; 0 = never). After it,
    ///         shield() reverts but approve/refund/transact/emergencyExit are
    ///         untouched, so migration never needs an admin pause key and
    ///         withdrawals can never be trapped by it. Beta pools set a date;
    ///         extending life means deploying a successor pool.
    uint256 public immutable depositsCloseAt;

    // ---------------------------------------------------------------- state
    enum DepositState {
        None,
        Pending,
        Approved,
        Refunded
    }

    /// @dev Two slots per deposit: the two commitments are hashed (they're re-supplied on approval
    ///      from the DepositPending event) and the rest is packed. Amount fits: caps << 2^80.
    struct DepositRecord {
        bytes32 commitmentsHash; // keccak256(abi.encode(c0, c1, outputCount))
        address depositor;
        uint8 assetId;
        DepositState state;
        uint80 amount;
    }

    mapping(uint256 id => DepositRecord) public deposits;
    uint256 public nextDepositId;
    /// @notice Sum of PENDING deposit amounts per asset (accounting/invariant aid).
    mapping(uint256 assetId => uint256) public pendingTotal;
    /// @notice Internal backing per asset: pending deposits + unspent approved
    ///         notes, i.e. what the pool actually owes note holders. This --
    ///         not the raw token/native balance -- is what the pool caps
    ///         measure, so donations, forced native sends, and locked leaf
    ///         fees (native balance above backing) can neither consume cap
    ///         headroom nor be unshielded as if they backed notes.
    /// @dev Transitions: shield += amount; approve: unchanged (pending ->
    ///      approved is still backing); refund -= amount; transact /
    ///      emergencyExit -= (out + relayer fee). Leaf fees never touch it.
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
    event DepositPending(
        uint256 indexed id,
        address indexed depositor,
        uint256 assetId,
        uint256 amount,
        bytes32 commitment0,
        bytes32 commitment1,
        bytes encryptedOutput0,
        bytes encryptedOutput1
    );
    event DepositApproved(uint256 indexed id, uint256 firstLeafIndex);
    /// @dev Emitted alongside DepositPending (whose shape is unchanged for legacy scanners):
    ///      how many of the deposit's commitments approval will insert (1 or 2). The count is
    ///      bound into the deposit's commitmentsHash, so the ASP cannot change it at approval.
    event DepositOutputCount(uint256 indexed id, uint256 outputCount);
    /// @dev Emergency exit: a withdrawal that inserted no leaves (outputCount = 0). Emitted
    ///      together with Unshield, which carries the same recipient/asset/amount/fee.
    event EmergencyExit(address indexed recipient, uint256 assetId, uint256 amount, address relayer, uint256 fee);
    event DepositRefunded(uint256 indexed id, address indexed depositor, uint256 assetId, uint256 amount);
    event NewCommitment(bytes32 indexed commitment, uint256 indexed leafIndex, bytes encryptedOutput);
    event NewNullifier(bytes32 indexed nullifier);
    event Unshield(address indexed recipient, uint256 assetId, uint256 amount, address relayer, uint256 fee);
    event LeafFeePaid(address indexed payer, uint256 amount);

    // ---------------------------------------------------------------- errors
    error Reentrancy();
    error NotAspPoster();
    error NotDepositor();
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
    error NotPending();
    error CommitmentsMismatch();
    error TransferFailed();
    error LengthMismatch();
    error BadLeafFee();
    error DepositsClosed();
    error BadConstructor();

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(
        IJoinSplitVerifier _verifier,
        address _usdc,
        address _aspPoster,
        uint256 _levels,
        uint256[4] memory caps, // [maxDepositSei, maxDepositUsdc, poolCapSei, poolCapUsdc]
        uint256 _leafFeeWei, // anti-spam fee per transact, native wei; 0 = off (testnet)
        uint256 _depositsCloseAt // immutable deposit sunset; 0 = never (testnet)
    ) IncrementalMerkleTree(_levels) {
        verifier = _verifier;
        usdc = _usdc;
        leafFeeWei = _leafFeeWei;
        aspPoster = _aspPoster;
        maxDepositSei = caps[0];
        maxDepositUsdc = caps[1];
        poolCapSei = caps[2];
        poolCapUsdc = caps[3];
        depositsCloseAt = _depositsCloseAt;
        if (address(_verifier) == address(0) || _usdc == address(0) || _aspPoster == address(0)) {
            revert BadConstructor();
        }
        if (caps[0] >= 2 ** 80 || caps[1] >= 2 ** 80) revert BadConstructor();
        if (_depositsCloseAt != 0 && _depositsCloseAt <= block.timestamp) revert BadConstructor();
    }

    // ================================================================ shield (-> PENDING)

    /// @notice Shield SEI (msg.value == extAmount + leafFeeWei) or USDC
    ///         (pulled with transferFrom; msg.value == leafFeeWei). The leaf
    ///         fee prices the leaves approval will insert, same as transact;
    ///         without it, shield+approve was a free leaf-insertion path.
    ///         Creates a PENDING deposit; nothing enters the tree until the ASP poster approves.
    function shield(Proof calldata proof, TxArgs calldata args, ExtData calldata ext)
        external
        payable
        nonReentrant
        returns (uint256 id)
    {
        if (depositsCloseAt != 0 && block.timestamp >= depositsCloseAt) revert DepositsClosed();
        uint256 asset = args.publicAssetId;
        if (asset != ASSET_SEI && asset != ASSET_USDC) revert BadAsset();
        if (args.extAmount <= 0) revert BadKind();
        // A shield must insert at least the funded note on approval. Count 1 skips the
        // zero padding leaf (the shield amount is public, so the shape leaks nothing new).
        if (args.outputCount != 1 && args.outputCount != 2) revert BadKind();
        if (args.fee != 0 || ext.relayer != address(0) || ext.recipient != address(0)) revert BadKind();
        uint256 amount = uint256(args.extAmount);
        if (amount > (asset == ASSET_SEI ? maxDepositSei : maxDepositUsdc)) revert CapExceeded();
        if (asset == ASSET_SEI) {
            if (msg.value != amount + leafFeeWei) revert BadLeafFee();
        } else if (msg.value != leafFeeWei) {
            revert BadLeafFee();
        }
        if (leafFeeWei != 0) emit LeafFeePaid(msg.sender, leafFeeWei);

        _verifyAndNullify(proof, args, ext);

        id = nextDepositId++;
        deposits[id] = DepositRecord({
            commitmentsHash: keccak256(abi.encode(args.commitments[0], args.commitments[1], args.outputCount)),
            depositor: msg.sender,
            assetId: uint8(asset),
            state: DepositState.Pending,
            amount: uint80(amount)
        });
        pendingTotal[asset] += amount;
        backingTotal[asset] += amount;
        if (backingTotal[asset] > (asset == ASSET_SEI ? poolCapSei : poolCapUsdc)) revert CapExceeded();
        emit DepositPending(
            id,
            msg.sender,
            asset,
            amount,
            args.commitments[0],
            args.commitments[1],
            ext.encryptedOutput0,
            ext.encryptedOutput1
        );
        emit DepositOutputCount(id, args.outputCount);

        // Interactions last. USDC: balance-delta check.
        if (asset == ASSET_USDC) {
            uint256 before = IERC20Min(usdc).balanceOf(address(this));
            _callToken(abi.encodeWithSelector(0x23b872dd, msg.sender, address(this), amount)); // transferFrom
            if (IERC20Min(usdc).balanceOf(address(this)) - before != amount) revert TransferFailed();
        }
    }

    /// @notice Deposit state for external callers (e.g. EscrowShield fee
    ///         release): 0 None, 1 Pending, 2 Approved, 3 Refunded.
    function depositState(uint256 id) external view returns (DepositState) {
        return deposits[id].state;
    }

    // ================================================================ ASP approval / ragequit

    /// @notice ASP poster approves pending deposits: inserts each deposit's first
    ///         outputCount commitments (1 or 2, bound at shield time), one root per call.
    ///         Leaf indices are no longer always even pairs; scanners must use the
    ///         leafIndex in each NewCommitment event, never assume pairing.
    function approve(uint256[] calldata ids, bytes32[2][] calldata commitments, uint256[] calldata outputCounts)
        external
        nonReentrant
    {
        if (msg.sender != aspPoster) revert NotAspPoster();
        if (ids.length != commitments.length || ids.length != outputCounts.length) revert LengthMismatch();
        uint256 total;
        for (uint256 i; i < ids.length; ++i) {
            if (outputCounts[i] != 1 && outputCounts[i] != 2) revert BadKind();
            total += outputCounts[i];
        }
        bytes32[] memory leaves = new bytes32[](total);
        uint256 first = nextIndex;
        uint256 cursor;
        for (uint256 i; i < ids.length; ++i) {
            DepositRecord storage d = deposits[ids[i]];
            if (d.state != DepositState.Pending) revert NotPending();
            if (
                keccak256(abi.encode(commitments[i][0], commitments[i][1], outputCounts[i]))
                    != d.commitmentsHash
            ) {
                revert CommitmentsMismatch();
            }
            d.state = DepositState.Approved;
            pendingTotal[d.assetId] -= d.amount;
            uint256 idx = first + cursor;
            emit DepositApproved(ids[i], idx);
            for (uint256 j; j < outputCounts[i]; ++j) {
                leaves[cursor] = commitments[i][j];
                emit NewCommitment(commitments[i][j], idx + j, "");
                ++cursor;
            }
        }
        _insertLeaves(leaves);
    }

    /// @notice Ragequit: the original depositor takes back a deposit that was never approved.
    function refund(uint256 id) external nonReentrant {
        DepositRecord storage d = deposits[id];
        if (d.state != DepositState.Pending) revert NotPending();
        if (msg.sender != d.depositor) revert NotDepositor();
        d.state = DepositState.Refunded;
        uint256 asset = d.assetId;
        uint256 amount = d.amount;
        pendingTotal[asset] -= amount;
        backingTotal[asset] -= amount;
        emit DepositRefunded(id, msg.sender, asset, amount);
        _send(asset, msg.sender, amount);
    }

    // ================================================================ transfer / claim / unshield

    /// @notice Private transfer or claim (publicAssetId = 0) or unshield (publicAssetId != 0, extAmount < 0).
    /// @dev Payable only for the anti-spam leaf fee: msg.value must equal
    ///      leafFeeWei exactly (0 on pools deployed without it). The fee stays
    ///      locked in the pool; it is never paid out, so it cannot be farmed
    ///      back by the spammer. Shield charges the same fee (see shield()).
    ///      Inserts outputCount leaves (1 or 2). outputCount = 0 is rejected here:
    ///      a zero-output withdrawal is an emergency exit (no leaf fee, no leaves),
    ///      and forcing it through emergencyExit keeps the two paths unambiguous.
    function transact(Proof calldata proof, TxArgs calldata args, ExtData calldata ext)
        external
        payable
        nonReentrant
    {
        if (msg.value != leafFeeWei) revert BadLeafFee();
        if (leafFeeWei != 0) emit LeafFeePaid(msg.sender, leafFeeWei);
        uint256 asset = args.publicAssetId;
        if (args.outputCount != 1 && args.outputCount != 2) revert BadKind();
        if (asset == ASSET_NONE) {
            if (args.extAmount != 0 || args.fee != 0 || ext.recipient != address(0)) revert BadKind();
        } else {
            if (asset != ASSET_SEI && asset != ASSET_USDC) revert BadAsset();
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
            backingTotal[asset] -= out + args.fee;
            emit Unshield(ext.recipient, asset, out, ext.relayer, args.fee);
            _send(asset, ext.recipient, out);
            if (args.fee != 0) _send(asset, ext.relayer, args.fee);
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
        if (asset != ASSET_SEI && asset != ASSET_USDC) revert BadAsset();
        if (args.outputCount != 0) revert BadKind();
        if (args.extAmount >= 0 || ext.recipient == address(0)) revert BadKind();
        if (args.fee != 0 && ext.relayer == address(0)) revert RelayerMismatch();
        if (ext.relayer != address(0) && msg.sender != ext.relayer) revert RelayerMismatch();

        _verifyAndNullify(proof, args, ext);

        uint256 out = uint256(-args.extAmount);
        backingTotal[asset] -= out + args.fee;
        emit EmergencyExit(ext.recipient, asset, out, ext.relayer, args.fee);
        emit Unshield(ext.recipient, asset, out, ext.relayer, args.fee);
        _send(asset, ext.recipient, out);
        if (args.fee != 0) _send(asset, ext.relayer, args.fee);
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

    function _send(uint256 asset, address to, uint256 amount) internal {
        if (asset == ASSET_SEI) {
            (bool ok,) = to.call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else {
            _callToken(abi.encodeWithSelector(0xa9059cbb, to, amount)); // transfer
        }
    }

    /// @dev SafeERC20-style call: success and (no return data or true).
    function _callToken(bytes memory data) internal {
        (bool ok, bytes memory ret) = usdc.call(data);
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }
}
