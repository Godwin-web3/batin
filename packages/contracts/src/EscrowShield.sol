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
/// @dev Trust limits (honest): the pool's ASP poster must still approve the
///      pending deposit before it is spendable (it can delay, not steal;
///      ragequit returns funds to this escrow for a re-sweep). The blinding
///      is public in sweep calldata — knowing it does not allow spending
///      (nullifier needs the receiver's spend key), and the receiver scans
///      the note from the encrypted output as usual. USDC only; wrong-token
///      sends to the escrow are not rescuable in v1. Testnet, unaudited.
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

    error BadSweep();
    error CommitmentMismatch();
    error FeeTooHigh();
    error InsufficientBalance();
    error TransferFailed();

    event Swept(address indexed sweeper, uint256 netAmount, uint256 fee, uint256 depositId);
    event Refunded(uint256 depositId);

    constructor(address _pool, address _usdc, address _poseidon5, uint256 _tagCommitment, uint256 _ownerPub) {
        pool = _pool;
        usdc = _usdc;
        poseidon5 = _poseidon5;
        tagCommitment = _tagCommitment;
        ownerPub = _ownerPub;
    }

    /// @notice Sweep `netAmount + fee` of the escrow's USDC: netAmount shields
    ///         into the pool as the receiver's note, fee pays the caller.
    /// @param blinding Note blinding chosen by the sweeper; public, harmless
    ///        (spending needs the receiver's spend key). The encrypted output
    ///        in `ext` must carry it to the receiver's view key as usual.
    function sweep(
        IBatinPoolShield.Proof calldata proof,
        IBatinPoolShield.TxArgs calldata args,
        IBatinPoolShield.ExtData calldata ext,
        uint256 blinding,
        uint256 fee
    ) external returns (uint256 depositId) {
        if (args.publicAssetId != 2 || args.extAmount <= 0 || args.fee != 0) revert BadSweep();
        if (ext.recipient != address(0) || ext.relayer != address(0)) revert BadSweep();
        uint256 net = uint256(args.extAmount);
        uint256 gross = net + fee;
        if (fee > MAX_FEE_ABS || fee * 10_000 > gross * MAX_FEE_BPS) revert FeeTooHigh();
        if (IERC20Escrow(usdc).balanceOf(address(this)) < gross) revert InsufficientBalance();

        uint256 expected = IPoseidon5(poseidon5).poseidon([tagCommitment, 2, net, ownerPub, blinding]);
        if (uint256(args.commitments[0]) != expected) revert CommitmentMismatch();

        if (!IERC20Escrow(usdc).approve(pool, net)) revert TransferFailed();
        depositId = IBatinPoolShield(pool).shield(proof, args, ext);
        if (fee > 0 && !IERC20Escrow(usdc).transfer(msg.sender, fee)) revert TransferFailed();
        emit Swept(msg.sender, net, fee, depositId);
    }

    /// @notice Ragequit a pending deposit the ASP never approved: funds return
    ///         to this escrow (pool refunds the depositor = escrow), ready to
    ///         be re-swept by anyone. Caller earns nothing; receiver's own app
    ///         or a sweeper retrying will call it.
    function refund(uint256 depositId) external {
        IBatinPoolShield(pool).refund(depositId);
        emit Refunded(depositId);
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
