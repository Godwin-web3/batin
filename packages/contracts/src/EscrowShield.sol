// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Permissionless escrow shield address (testnet). Anyone can plain-
///         transfer USDC here from an exchange or public wallet. ANYONE can
///         then sweep it into the pool — but only as a private note owned by
///         the receiver bound into this escrow at derivation: the escrow
///         checks on-chain that output commitment 0 equals
///         Poseidon(TAG_COMMITMENT, assetId=2, netAmount, ownerPub, blinding)
///         before calling pool.shield. A sweeper therefore cannot redirect
///         the money to themselves or anyone else; their only power is to
///         submit (or not) and collect the capped fee encoded in the sweep.
///         No operator, no registration server: the address is CREATE2-
///         derived client-side from (factory, ownerPub, slot).
/// @dev Fee safety (the sweep/refund drain fix): the sweeper fee is NOT paid
///      at sweep time. It stays in this escrow, reserved against the deposit
///      it belongs to, and becomes claimable only once the pool reports that
///      deposit APPROVED (leaf inserted, receiver's note live). If the
///      deposit is instead refunded, the fee is forfeited back into the
///      escrow's available balance, so a refund restores the gross amount
///      and a sweep -> refund -> sweep loop extracts nothing. Reserved fees
///      are also excluded from the balance later sweeps may spend, so one
///      sweep's fee cannot be re-swept (and re-fee'd) by the next.
///      Refunds are timelocked (REFUND_DELAY after the sweep): the ASP
///      gets a real window to approve before anyone can ragequit the
///      deposit back to the escrow, so a griefer cannot keep a receiver's
///      deposit permanently pending-and-refunded. After the delay anyone
///      may refund; funds return gross to this escrow, ready to re-sweep.
///      Receiver recovery: there is deliberately no withdrawal to an EVM
///      address — the escrow is bound to a Batin ownerPub, not an EVM key,
///      so no on-chain proof can name a safe payout address, and adding one
///      would create a redirection surface. Recovery IS the timelocked
///      gross refund-to-escrow plus re-sweep (by the receiver's app or any
///      sweeper): the receiver's claim never leaves the ownerPub-bound
///      path, and no fee is lost on a failed approval.
/// @dev Trust limits (honest): the pool's ASP poster must still approve the
///      pending deposit before it is spendable (it can delay, not steal;
///      after REFUND_DELAY the ragequit above returns funds gross to this
///      escrow for a re-sweep). The blinding is public in sweep calldata —
///      knowing it does not allow spending (nullifier needs the receiver's
///      spend key), and the receiver scans the note from the encrypted
///      output as usual. USDC only; wrong-token sends to the escrow are not
///      rescuable in v1. Testnet, unaudited.
interface IERC20Escrow {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
}

interface IPoseidon5 {
    function poseidon(uint256[5] calldata input) external pure returns (uint256);
}

interface IBatinPoolShield {
    struct Proof {
        uint256[2] a;
        uint256[2][2] b;
        uint256[2] c;
    }
    struct TxArgs {
        bytes32 root;
        bytes32[2] nullifiers;
        bytes32[2] commitments;
        int256 extAmount;
        uint256 fee;
        uint256 publicAssetId;
        uint256 outputCount; // mirror of BatinPool.TxArgs (12-input circuit pools)
    }
    struct ExtData {
        address recipient;
        address relayer;
        bytes encryptedOutput0;
        bytes encryptedOutput1;
    }
    function shield(Proof calldata proof, TxArgs calldata args, ExtData calldata ext)
        external
        payable
        returns (uint256 id);
    function refund(uint256 id) external;
    /// @notice BatinPool.DepositState: 0 None, 1 Pending, 2 Approved, 3 Refunded.
    function depositState(uint256 id) external view returns (uint8);
    function leafFeeWei() external view returns (uint256);
}

contract EscrowShield {
    address public immutable pool;
    address public immutable usdc;
    address public immutable poseidon5;
    uint256 public immutable tagCommitment;
    uint256 public immutable ownerPub;

    /// @notice Sweeper fee caps: at most 2% of the gross amount and at most
    ///         1 USDC (6dp), whichever is smaller. Enforced on-chain so a
    ///         sweeper cannot gouge; competition sets the actual fee.
    uint256 public constant MAX_FEE_BPS = 200;
    uint256 public constant MAX_FEE_ABS = 1_000_000;

    /// @notice How long a swept deposit must sit pending before anyone may
    ///         ragequit it back to this escrow. Long enough for the ASP
    ///         poster to approve in normal operation (and to ride out an
    ///         ASP outage of a few days); short enough that a censored or
    ///         abandoned deposit is recoverable within a week.
    uint256 public constant REFUND_DELAY = 7 days;

    uint8 internal constant STATE_APPROVED = 2;

    /// @dev One record per sweep, keyed by pool deposit id. `sweeper == 0`
    ///      means no live record (never swept here, fee claimed, or refunded).
    struct SweepRecord {
        address sweeper;
        uint64 sweptAt;
        uint256 fee; // reserved in this escrow until approval (claim) or refund (forfeit)
    }

    mapping(uint256 depositId => SweepRecord) public sweeps;
    /// @notice Sum of fees reserved for not-yet-resolved sweeps. Excluded
    ///         from what later sweeps may spend.
    uint256 public reservedFees;

    error BadSweep();
    error CommitmentMismatch();
    error FeeTooHigh();
    error InsufficientBalance();
    error TransferFailed();
    error BadLeafFee();
    error UnknownDeposit();
    error NotApproved();
    error RefundTooEarly(uint256 refundableAt);

    event Swept(address indexed sweeper, uint256 netAmount, uint256 fee, uint256 depositId);
    event FeeClaimed(address indexed sweeper, uint256 fee, uint256 depositId);
    event Refunded(uint256 depositId, uint256 feeForfeited);

    constructor(address _pool, address _usdc, address _poseidon5, uint256 _tagCommitment, uint256 _ownerPub) {
        pool = _pool;
        usdc = _usdc;
        poseidon5 = _poseidon5;
        tagCommitment = _tagCommitment;
        ownerPub = _ownerPub;
    }

    /// @notice USDC a new sweep may spend: balance minus fees reserved for
    ///         earlier sweeps that have not resolved yet.
    function availableBalance() public view returns (uint256) {
        uint256 bal = IERC20Escrow(usdc).balanceOf(address(this));
        return bal > reservedFees ? bal - reservedFees : 0;
    }

    /// @notice Sweep `netAmount + fee` of the escrow's available USDC:
    ///         netAmount shields into the pool as the receiver's note; fee
    ///         stays reserved here and is claimable by the sweeper only
    ///         after the pool approves the deposit (see claimFee).
    /// @dev Payable for the pool's anti-spam leaf fee: msg.value must equal
    ///      pool.leafFeeWei() exactly and is forwarded to pool.shield. The
    ///      sweeper fronts it (like gas) and recovers it via the USDC fee.
    /// @param blinding Note blinding chosen by the sweeper; public, harmless
    ///        (spending needs the receiver's spend key). The encrypted output
    ///        in `ext` must carry it to the receiver's view key as usual.
    function sweep(
        IBatinPoolShield.Proof calldata proof,
        IBatinPoolShield.TxArgs calldata args,
        IBatinPoolShield.ExtData calldata ext,
        uint256 blinding,
        uint256 fee
    ) external payable returns (uint256 depositId) {
        if (args.publicAssetId != 2 || args.extAmount <= 0 || args.fee != 0) revert BadSweep();
        if (ext.recipient != address(0) || ext.relayer != address(0)) revert BadSweep();
        if (msg.value != IBatinPoolShield(pool).leafFeeWei()) revert BadLeafFee();
        uint256 net = uint256(args.extAmount);
        uint256 gross = net + fee;
        if (fee > MAX_FEE_ABS || fee * 10_000 > gross * MAX_FEE_BPS) revert FeeTooHigh();
        if (availableBalance() < gross) revert InsufficientBalance();

        uint256 expected = IPoseidon5(poseidon5).poseidon([tagCommitment, 2, net, ownerPub, blinding]);
        if (uint256(args.commitments[0]) != expected) revert CommitmentMismatch();

        if (!IERC20Escrow(usdc).approve(pool, net)) revert TransferFailed();
        depositId = IBatinPoolShield(pool).shield{value: msg.value}(proof, args, ext);
        // Fee is reserved, not paid: it leaves only via claimFee after the
        // pool approves this deposit, or returns to available on refund.
        sweeps[depositId] = SweepRecord({sweeper: msg.sender, sweptAt: uint64(block.timestamp), fee: fee});
        reservedFees += fee;
        emit Swept(msg.sender, net, fee, depositId);
    }

    /// @notice Pay a sweep's reserved fee to its sweeper once the pool has
    ///         approved the deposit. Anyone may trigger it; the money can
    ///         only go to the recorded sweeper.
    function claimFee(uint256 depositId) external {
        SweepRecord memory rec = sweeps[depositId];
        if (rec.sweeper == address(0)) revert UnknownDeposit();
        if (IBatinPoolShield(pool).depositState(depositId) != STATE_APPROVED) revert NotApproved();
        delete sweeps[depositId];
        reservedFees -= rec.fee;
        if (rec.fee > 0 && !IERC20Escrow(usdc).transfer(rec.sweeper, rec.fee)) revert TransferFailed();
        emit FeeClaimed(rec.sweeper, rec.fee, depositId);
    }

    /// @notice Ragequit a deposit the ASP never approved, after REFUND_DELAY:
    ///         the pool returns the net amount to this escrow and the
    ///         reserved fee is forfeited back into the available balance, so
    ///         the escrow is whole (gross) and ready to be re-swept by
    ///         anyone. Caller earns nothing. This is also the receiver's
    ///         recovery path (see contract doc): no EVM payout address is
    ///         bound to the escrow, so recovery stays on the ownerPub path.
    function refund(uint256 depositId) external {
        SweepRecord memory rec = sweeps[depositId];
        if (rec.sweeper == address(0)) revert UnknownDeposit();
        uint256 refundableAt = uint256(rec.sweptAt) + REFUND_DELAY;
        if (block.timestamp < refundableAt) revert RefundTooEarly(refundableAt);
        delete sweeps[depositId];
        reservedFees -= rec.fee;
        IBatinPoolShield(pool).refund(depositId);
        emit Refunded(depositId, rec.fee);
    }
}

/// @notice CREATE2 factory: escrow address is deterministic per
///         (ownerPub, slot), so the client derives and displays it with zero
///         server calls, funds can be sent before deployment, and rotating
///         is just a new slot. Anyone can deploy; deployment is not custody.
contract EscrowShieldFactory {
    address public immutable pool;
    address public immutable usdc;
    address public immutable poseidon5;
    uint256 public immutable tagCommitment;

    event EscrowDeployed(uint256 indexed ownerPub, uint256 slot, address escrow);

    constructor(address _pool, address _usdc, address _poseidon5, uint256 _tagCommitment) {
        pool = _pool;
        usdc = _usdc;
        poseidon5 = _poseidon5;
        tagCommitment = _tagCommitment;
    }

    function saltFor(uint256 ownerPub, uint256 slot) public pure returns (bytes32) {
        return keccak256(abi.encode(ownerPub, slot));
    }

    function escrowAddress(uint256 ownerPub, uint256 slot) public view returns (address) {
        bytes32 initHash = keccak256(
            abi.encodePacked(
                type(EscrowShield).creationCode, abi.encode(pool, usdc, poseidon5, tagCommitment, ownerPub)
            )
        );
        return address(
            uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), saltFor(ownerPub, slot), initHash))))
        );
    }

    function deploy(uint256 ownerPub, uint256 slot) external returns (address escrow) {
        escrow = escrowAddress(ownerPub, slot);
        if (escrow.code.length > 0) return escrow;
        escrow = address(new EscrowShield{salt: saltFor(ownerPub, slot)}(pool, usdc, poseidon5, tagCommitment, ownerPub));
        emit EscrowDeployed(ownerPub, slot, escrow);
    }
}
