// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BabyJubJub} from "./BabyJubJub.sol";
import {Poseidon5Pin} from "./Poseidon5Pin.sol";

/// @notice Permissionless escrow shield address, one factory per allowlisted
///         asset. Anyone can plain-transfer that asset's token here; ANYONE
///         can sweep it into the shared multi-asset pool, but only as a note
///         bound to the receiver's ownerPub and this factory's asset id
///         (commitment checked on-chain). Pool shield inserts instantly
///         (no ASP), so the sweeper fee is paid at sweep time: there is no
///         pending/refund loop to farm.
/// @dev Escape hatch: if the pool can no longer accept a shield of this
///      asset from this escrow, the receiver's viewing key can sign an
///      escape of the full balance to a named EVM address (e.g. a
///      successor pool's escrow). Escape opens when ANY of: deposit sunset
///      passed; this asset's pool cap full; cap headroom below the pool's
///      minDeposit (a min shield no longer fits, audit 2026-12-22); or
///      this escrow's balance below minDeposit (dust that can never be
///      swept into the pool). Without this, tokens arriving at an old
///      shield address after sunset -- or dust under the minimum -- would
///      trap forever. The viewing key is therefore an escape authority,
///      not a read-only key: it must never be shared/exported (see
///      docs/security/view-key-authority.md).
/// @dev Sweeper-fee anti-split: the absolute cap is per rolling 24h window
///      per escrow, not per sweep -- otherwise splitting one large balance
///      into many sweeps multiplies the intended maxFeeAbs into 2% of the
///      whole balance. After the window cap is spent, sweeps still work
///      fee-free (receiver/watcher) and paid sweeping resumes next window.
///      Garbage ciphertext cannot trap the note: blinding is public sweep
///      calldata and is re-emitted in Swept, so the receiver's scanner
///      reconstructs (assetId, netAmount, ownerPub, blinding) and accepts
///      the note iff its commitment matches the leaf, ciphertext or not. Wrong-token sends are not rescuable. A receiver therefore
///      has one shield address per asset per chain; clients must label them
///      by asset and never reuse an address across assets. Unaudited until
///      the beta audit lands.
interface IERC20Escrow {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
}
interface IPoseidon5 {
    function poseidon(uint256[5] calldata input) external pure returns (uint256);
}
interface IBatinPoolShield {
    struct Proof { uint256[2] a; uint256[2][2] b; uint256[2] c; }
    struct TxArgs {
        bytes32 root; bytes32[2] nullifiers; bytes32[2] commitments;
        int256 extAmount; uint256 fee; uint256 publicAssetId; uint256 outputCount;
    }
    struct ExtData { address recipient; address relayer; bytes encryptedOutput0; bytes encryptedOutput1; }
    function shield(Proof calldata proof, TxArgs calldata args, ExtData calldata ext) external payable returns (uint256);
    function leafFeeWei() external view returns (uint256);
    function assetToken(uint256 assetId) external view returns (address);
    function assetConfig(uint256 assetId) external view returns (uint256, address, uint256, uint256, uint256);
    function depositsCloseAt() external view returns (uint256);
    function backingTotal(uint256 assetId) external view returns (uint256);
}

contract EscrowShield {
    address public immutable pool;
    uint256 public immutable assetId;
    address public immutable token;
    /// @notice Sweeper fee absolute cap in raw token units, set per asset at
    ///         factory deploy (1 dollar stablecoin, ~1500 cNGN): a single
    ///         hardcoded cap would price cNGN sweeps at one naira.
    uint256 public immutable maxFeeAbs;
    address public immutable poseidon5;
    uint256 public immutable tagCommitment;
    uint256 public immutable ownerPub;
    uint256 public immutable viewX;
    uint256 public immutable viewY;
    uint256 public escapeNonce;
    /// @notice Rolling-window sweeper-fee accounting (see contract doc).
    uint256 public feeWindowStart;
    uint256 public feeWindowTotal;
    uint256 public constant FEE_WINDOW = 1 days;

    uint256 public constant MAX_FEE_BPS = 200;

    error BadSweep();
    error CommitmentMismatch();
    error FeeTooHigh();
    error InsufficientBalance();
    error TransferFailed();
    error BadLeafFee();
    error BadConstructor();
    error PoolStillOpen();
    error BadSignature();

    event Swept(address indexed sweeper, uint256 netAmount, uint256 fee, uint256 firstLeafIndex, uint256 blinding);
    event Escaped(address indexed to, uint256 amount, uint256 nonce);

    constructor(address _pool, uint256 _assetId, address _token, uint256 _maxFeeAbs, address _poseidon5, uint256 _tagCommitment, uint256 _ownerPub, uint256 _viewX, uint256 _viewY) {
        if (_pool == address(0) || _token == address(0) || _poseidon5 == address(0)) revert BadConstructor();
        // Native (id 1) has no escrow; id 0 is the private-transfer sentinel.
        if (_assetId < 2 || _assetId > 255) revert BadConstructor();
        if (_maxFeeAbs == 0 || _maxFeeAbs > 100_000e6) revert BadConstructor();
        if (_pool.code.length == 0 || _poseidon5.code.length == 0) revert BadConstructor();
        if (IBatinPoolShield(_pool).assetToken(_assetId) != _token) revert BadConstructor();
        if (_ownerPub == 0 || _ownerPub >= BabyJubJub.Q) revert BadConstructor();
        if (!BabyJubJub.onCurve(_viewX, _viewY) || (_viewX == 0 && _viewY == 1) || !BabyJubJub.inSubgroup(_viewX, _viewY)) revert BadConstructor();
        pool = _pool; assetId = _assetId; token = _token; maxFeeAbs = _maxFeeAbs; poseidon5 = _poseidon5;
        tagCommitment = _tagCommitment; ownerPub = _ownerPub; viewX = _viewX; viewY = _viewY;
    }

    function availableBalance() public view returns (uint256) {
        return IERC20Escrow(token).balanceOf(address(this));
    }

    function sweep(
        IBatinPoolShield.Proof calldata proof,
        IBatinPoolShield.TxArgs calldata args,
        IBatinPoolShield.ExtData calldata ext,
        uint256 blinding,
        uint256 fee
    ) external payable returns (uint256 firstLeafIndex) {
        if (args.publicAssetId != assetId || args.extAmount <= 0 || args.fee != 0 || args.outputCount != 1) revert BadSweep();
        if (ext.recipient != address(0) || ext.relayer != address(0)) revert BadSweep();
        if (msg.value != IBatinPoolShield(pool).leafFeeWei()) revert BadLeafFee();
        uint256 net = uint256(args.extAmount);
        uint256 gross = net + fee;
        if (fee > maxFeeAbs || fee * 10_000 > gross * MAX_FEE_BPS) revert FeeTooHigh();
        if (fee > 0) {
            if (block.timestamp >= feeWindowStart + FEE_WINDOW) {
                feeWindowStart = block.timestamp;
                feeWindowTotal = 0;
            }
            if (feeWindowTotal + fee > maxFeeAbs) revert FeeTooHigh();
            feeWindowTotal += fee;
        }
        if (availableBalance() < gross) revert InsufficientBalance();
        uint256 expected = IPoseidon5(poseidon5).poseidon([tagCommitment, assetId, net, ownerPub, blinding]);
        if (uint256(args.commitments[0]) != expected) revert CommitmentMismatch();
        if (!IERC20Escrow(token).approve(pool, net)) revert TransferFailed();
        firstLeafIndex = IBatinPoolShield(pool).shield{value: msg.value}(proof, args, ext);
        if (fee > 0 && !IERC20Escrow(token).transfer(msg.sender, fee)) revert TransferFailed();
        emit Swept(msg.sender, net, fee, firstLeafIndex, blinding);
    }

    /// @notice True when escape() is open: the pool cannot accept a shield
    ///         from this escrow (sunset, cap full, cap headroom below the
    ///         pool minDeposit, or this balance below minDeposit). Clients
    ///         and the watcher read this instead of re-deriving the rule.
    function escapeOpen() public view returns (bool) {
        uint256 closeAt = IBatinPoolShield(pool).depositsCloseAt();
        if (closeAt != 0 && block.timestamp >= closeAt) return true;
        (,,, uint256 poolCap, uint256 minDeposit) = IBatinPoolShield(pool).assetConfig(assetId);
        uint256 backing = IBatinPoolShield(pool).backingTotal(assetId);
        if (poolCap != 0 && backing >= poolCap) return true;
        if (minDeposit == 0) return false;
        // Headroom below one minimum shield: even a minDeposit sweep would
        // revert CapExceeded, so the balance is trapped without escape.
        if (poolCap != 0 && poolCap - backing < minDeposit) return true;
        // Dust under the minimum can never be swept (pool rejects
        // amount < minDeposit); let the receiver recover it any time.
        if (availableBalance() < minDeposit) return true;
        return false;
    }

    /// @notice Receiver-signed escape, only when escapeOpen(). Signature:
    ///         BabyJubJub Schnorr by the viewing key over
    ///         label||chainid||this||to||nonce||R.
    function escape(address to, uint256 sigRx, uint256 sigRy, uint256 sigS) external {
        if (!escapeOpen()) revert PoolStillOpen();
        if (to == address(0)) revert BadSignature();
        uint256 nonce = escapeNonce;
        if (!_sig(to, nonce, sigRx, sigRy, sigS)) revert BadSignature();
        escapeNonce = nonce + 1;
        uint256 amount = availableBalance();
        if (amount > 0 && !IERC20Escrow(token).transfer(to, amount)) revert TransferFailed();
        emit Escaped(to, amount, nonce);
    }

    function _sig(address to, uint256 nonce, uint256 rx, uint256 ry, uint256 s) private view returns (bool) {
        if (s == 0 || s >= BabyJubJub.L) return false;
        if (!BabyJubJub.onCurve(rx, ry) || (rx == 0 && ry == 1)) return false;
        uint256 e = uint256(keccak256(abi.encodePacked(
            "batin-escrow-escape-v1", block.chainid, address(this), to, nonce, rx, ry))) % BabyJubJub.L;
        if (e == 0) e = 1;
        (uint256 bx, uint256 by) = BabyJubJub.base();
        (uint256 sx, uint256 sy) = BabyJubJub.mul(bx, by, s);
        (uint256 ex, uint256 ey) = BabyJubJub.mul(viewX, viewY, e);
        (uint256 rhsX, uint256 rhsY) = BabyJubJub.add(rx, ry, ex, ey);
        return sx == rhsX && sy == rhsY;
    }
}

contract EscrowShieldFactory {
    address public immutable pool;
    uint256 public immutable assetId;
    address public immutable token;
    /// @notice Sweeper fee absolute cap in raw token units, set per asset at
    ///         factory deploy (1 dollar stablecoin, ~1500 cNGN): a single
    ///         hardcoded cap would price cNGN sweeps at one naira.
    uint256 public immutable maxFeeAbs;
    address public immutable poseidon5;
    /// @notice Note-commitment domain tag, derived in-constructor exactly
    ///         as packages/sdk deriveTag("sei-private-pay/v1/commitment")
    ///         (keccak256(label) mod BN254 r). Never a deployer-supplied
    ///         parameter: a wrong tag would make every sweep commitment
    ///         unspendable, so there is no env var left to typo (audit
    ///         2026-12-22 H10). The label is a frozen protocol identifier.
    uint256 public immutable tagCommitment;
    event EscrowDeployed(uint256 indexed ownerPub, uint256 slot, address escrow);
    error BadConstructor();

    constructor(address _pool, uint256 _assetId, address _token, uint256 _maxFeeAbs, address _poseidon5) {
        if (_pool == address(0) || _token == address(0) || _poseidon5 == address(0)) revert BadConstructor();
        // Native (id 1) has no escrow; id 0 is the private-transfer sentinel.
        if (_assetId < 2 || _assetId > 255) revert BadConstructor();
        if (_maxFeeAbs == 0 || _maxFeeAbs > 100_000e6) revert BadConstructor();
        if (_pool.code.length == 0) revert BadConstructor();
        // Poseidon5 is bound forever and recomputes commitments in sweep():
        // require the exact pinned circomlib bytecode + functional vector,
        // not merely "some contract". Escrows inherit this immutable, so
        // the factory is the enforcement point (see Poseidon5Pin).
        Poseidon5Pin.requirePinned(_poseidon5);
        if (IBatinPoolShield(_pool).assetToken(_assetId) != _token) revert BadConstructor();
        pool = _pool; assetId = _assetId; token = _token; maxFeeAbs = _maxFeeAbs; poseidon5 = _poseidon5;
        tagCommitment = uint256(keccak256(bytes("sei-private-pay/v1/commitment")))
            % 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    }

    function saltFor(uint256 ownerPub, uint256 viewX, uint256 viewY, uint256 slot) public pure returns (bytes32) {
        return keccak256(abi.encode(ownerPub, viewX, viewY, slot));
    }
    function escrowAddress(uint256 ownerPub, uint256 viewX, uint256 viewY, uint256 slot) public view returns (address) {
        bytes32 initHash = keccak256(abi.encodePacked(
            type(EscrowShield).creationCode, abi.encode(pool, assetId, token, maxFeeAbs, poseidon5, tagCommitment, ownerPub, viewX, viewY)));
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), saltFor(ownerPub, viewX, viewY, slot), initHash)))));
    }
    function deploy(uint256 ownerPub, uint256 viewX, uint256 viewY, uint256 slot) external returns (address escrow) {
        escrow = escrowAddress(ownerPub, viewX, viewY, slot);
        if (escrow.code.length > 0) return escrow;
        escrow = address(new EscrowShield{salt: saltFor(ownerPub, viewX, viewY, slot)}(pool, assetId, token, maxFeeAbs, poseidon5, tagCommitment, ownerPub, viewX, viewY));
        emit EscrowDeployed(ownerPub, slot, escrow);
    }
}
