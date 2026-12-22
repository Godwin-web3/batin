// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

/// @dev Circle CCTP V2 MessageTransmitterV2 (testnet 0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275
///      on Base Sepolia; Circle contract-addresses reference, checked 2026-12-15).
interface IMessageTransmitterV2 {
    function receiveMessage(bytes calldata message, bytes calldata attestation) external returns (bool);
}

interface IERC20Wrapper {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
}

/// @dev Mirror of BatinPool's shield structs (packages/contracts/src/BatinPool.sol). Kept as a
///      local interface so the wrapper does not link the pool (PoseidonT3) into its bytecode;
///      the ABI encoding is identical, which the forge tests pin against the real pool types.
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

    function leafFeeWei() external view returns (uint256);
    function assetToken(uint256 assetId) external view returns (address);
}

/// @title CctpShieldWrapper: CCTP V2 forwarding wrapper that shields minted USDC into Batin.
/// @notice TESTNET ONLY. NOT FOR PRODUCTION: the Batin pool verifier comes from a single-party
///         hackathon/testnet trusted setup and everything here is unaudited.
/// @dev Phase 2 of private Base claiming. The solver burns USDC on Sei Atlantic-2 via
///      TokenMessengerWithFees.depositForBurnWithHookAndFees (upfront Forwarding Service fee;
///      a destination-deducted fee is never forwarded to a wrapper), with mintRecipient and
///      destinationCaller both set to this contract and hookData = a `cctp-forward` v1 frame
///      plus a `batin-shield` v1 frame carrying abi.encode(Proof, TxArgs, ExtData) for a shield
///      into the Base Sepolia Batin pool, to the receiver's batin1 address. Circle's Forwarding
///      Service calls execute(message, attestation); anyone else may too (the attestation, not
///      the caller, authorizes the mint), which is also the retry path if forwarding fails:
///      fetch message + attestation from Iris and call execute again.
///
///      Multi-source: the constructor fixes an allowlist of CCTP source domains (Sei 16 and
///      Stellar 27 on this deployment) and there is deliberately no setter. An owner-managed
///      allowlist would add an admin-key surface for no benefit: the owner is already trusted
///      only for rescuing stuck funds, a new source chain is a reviewed redeploy either way,
///      and a compromised owner key must not be able to widen what this contract accepts.
///      Every other check is source-agnostic and unchanged: destination domain, destination
///      caller and mint recipient pinned to this contract, hook frames, shield amount equal
///      to the burn amount, minted USDC delta equal to the shield amount (this is also what
///      makes a non-USDC burn token harmless: it cannot produce a USDC delta, so the shield
///      is skipped and the mint is held for rescue), and replay protection from
///      MessageTransmitterV2 consuming the message nonce in receiveMessage. Stellar burns
///      arrive by self-relay (Circle Forwarding from Stellar is unverified): the relayer
///      calls execute with the Iris message + attestation and pays Base gas; the hook still
///      carries both v1 frames so one format serves every source.
///
///      Failure handling is deliberate: once receiveMessage succeeds the CCTP message is consumed
///      forever, so execute never reverts after that point. If the minted amount differs from
///      the shield proof's extAmount, or the pool shield itself reverts (cap, bad proof), the
///      USDC stays in this contract, an event records why, and the owner (the solver wallet on
///      testnet) rescues it and re-issues the claim. Reverting instead would strand the funds
///      inside an attested message nobody can ever execute. A zero mint is treated as a no-op
///      success: Circle simulates execute when quoting the FORWARD fee, before any real mint
///      exists, and a real zero mint only happens if fees ate the whole transfer.
///
///      Trust: the owner can rescue any USDC balance sitting in this contract. That is the
///      documented recovery path for stuck claims, and it means the solver operator is trusted
///      for funds in flight (same trust as the v1 solver leg). The shield itself is atomic with
///      the mint in the happy path; the shield inserts instantly (no ASP).
contract CctpShieldWrapper {
    string public securityNotice;

    /// @notice Batin pool asset id for USDC (BatinPool.ASSET_USDC).
    uint256 public constant ASSET_USDC = 2;

    // CCTP V2 message layout (Circle technical guide): 148-byte header, then the burn message
    // body whose hookData starts at body offset 228. Offsets below are absolute.
    uint256 internal constant OFF_SOURCE_DOMAIN = 4;
    uint256 internal constant OFF_DEST_DOMAIN = 8;
    uint256 internal constant OFF_DESTINATION_CALLER = 108;
    uint256 internal constant OFF_MINT_RECIPIENT = 148 + 36;
    uint256 internal constant OFF_AMOUNT = 148 + 68;
    uint256 internal constant OFF_HOOK_DATA = 148 + 228;

    bytes24 internal constant FORWARD_FRAME = bytes24("cctp-forward");
    bytes24 internal constant SHIELD_FRAME = bytes24("batin-shield");

    IMessageTransmitterV2 public immutable messageTransmitter;
    IERC20Wrapper public immutable usdc;
    IBatinPoolShield public immutable pool;
    /// @notice Rescue owner. On testnet this is the solver wallet (also the pool's ASP poster).
    address public immutable owner;
    uint32 public immutable destinationDomain; // Base = 6
    /// @notice CCTP source domains accepted by execute, fixed at construction (Sei 16,
    ///         Stellar 27 on this deployment). No setter exists: widening the set is a
    ///         reviewed redeploy, never an owner action (see contract doc).
    mapping(uint32 => bool) public allowedSourceDomain;
    /// @notice The allowlist as deployed, for enumeration/audit.
    uint32[] public sourceDomains;

    uint256 private _lock = 1;
    /// @notice USDC minted here but not shielded (skipped/failed). Owner rescue
    ///         is capped at this: the owner key cannot sweep arbitrary balances
    ///         (e.g. a mint in flight or funds sent here by mistake are NOT
    ///         rescuable -- documented, senders must not plain-transfer here).
    uint256 public heldUsdc;

    event Shielded(uint256 indexed depositId, uint256 amount, bytes32 commitment0, bytes32 commitment1);
    /// @notice Mint landed but was not shielded; funds are held for owner rescue + re-issue.
    event ShieldSkipped(uint256 minted, int256 shieldAmount, bytes32 reason);
    event ShieldFailed(uint256 amount, bytes errorData);
    event MintedZero(int256 shieldAmount);
    event Rescued(address indexed token, address indexed to, uint256 amount);

    error Reentrancy();
    error NotOwner();
    error BadMessage();
    error WrongDomain();
    error WrongCaller();
    error WrongRecipient();
    error MissingFrame();
    error BadFrame();
    error BadShieldArgs();
    error ReceiveFailed();
    error TransferFailed();

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(
        address _messageTransmitter,
        address _usdc,
        address _pool,
        address _owner,
        uint32[] memory _sourceDomains,
        uint32 _destinationDomain,
        string memory _securityNotice
    ) {
        require(
            _messageTransmitter != address(0) && _usdc != address(0) && _pool != address(0) && _owner != address(0),
            "zero address"
        );
        require(_sourceDomains.length > 0, "no source domains");
        // Multi-asset pool: asset id 2 must be exactly this USDC, or minted
        // USDC would shield as a different asset's backing. Legacy pools
        // without assetToken() keep their legacy wrapper generation.
        require(IBatinPoolShield(_pool).assetToken(ASSET_USDC) == _usdc, "pool asset 2 != usdc");
        messageTransmitter = IMessageTransmitterV2(_messageTransmitter);
        usdc = IERC20Wrapper(_usdc);
        pool = IBatinPoolShield(_pool);
        owner = _owner;
        destinationDomain = _destinationDomain;
        securityNotice = _securityNotice;
        for (uint256 i = 0; i < _sourceDomains.length; i++) {
            uint32 d = _sourceDomains[i];
            require(d != _destinationDomain, "source == destination");
            require(!allowedSourceDomain[d], "duplicate source domain");
            allowedSourceDomain[d] = true;
            sourceDomains.push(d);
        }
    }

    function sourceDomainCount() external view returns (uint256) {
        return sourceDomains.length;
    }

    /// @notice Forwarding Service entrypoint (also the permissionless retry path).
    /// @dev Parses the attested message, mints via MessageTransmitterV2.receiveMessage, then
    ///      shields exactly the minted amount. See the contract doc for post-mint failures.
    function execute(bytes calldata message, bytes calldata attestation) external nonReentrant returns (bool) {
        if (message.length < OFF_HOOK_DATA) revert BadMessage();
        if (
            !allowedSourceDomain[_u32(message, OFF_SOURCE_DOMAIN)]
                || _u32(message, OFF_DEST_DOMAIN) != destinationDomain
        ) {
            revert WrongDomain();
        }
        if (_addr(message, OFF_DESTINATION_CALLER) != address(this)) revert WrongCaller();
        if (_addr(message, OFF_MINT_RECIPIENT) != address(this)) revert WrongRecipient();
        uint256 burnAmount = _u256(message, OFF_AMOUNT);

        // Past domain/caller/recipient checks, NEVER revert before mint:
        // destinationCaller is pinned to this wrapper, so a revert strands
        // the burn in CCTP forever. Bad hook/args mint-and-hold for rescue.
        bool argsOk;
        IBatinPoolShield.Proof memory proof;
        IBatinPoolShield.TxArgs memory args;
        IBatinPoolShield.ExtData memory ext;
        try this.parseShield(message[OFF_HOOK_DATA:]) returns (
            IBatinPoolShield.Proof memory p_, IBatinPoolShield.TxArgs memory a_, IBatinPoolShield.ExtData memory e_
        ) {
            proof = p_; args = a_; ext = e_;
            argsOk = args.publicAssetId == ASSET_USDC && args.fee == 0 && args.extAmount > 0
                && ext.recipient == address(0) && ext.relayer == address(0)
                && uint256(args.extAmount) == burnAmount;
        } catch { argsOk = false; }
        uint256 shieldAmount = argsOk ? uint256(args.extAmount) : 0;

        uint256 before = usdc.balanceOf(address(this));
        if (!messageTransmitter.receiveMessage(message, attestation)) revert ReceiveFailed();
        uint256 minted = usdc.balanceOf(address(this)) - before;

        // ---- past this point the message is consumed; never revert (see contract doc) ----
        if (minted == 0) {
            emit MintedZero(args.extAmount);
            return true;
        }
        if (!argsOk) {
            heldUsdc += minted;
            emit ShieldSkipped(minted, args.extAmount, "badHookOrArgs");
            return true;
        }
        if (minted != shieldAmount) {
            heldUsdc += minted;
            emit ShieldSkipped(minted, args.extAmount, "minted!=shieldAmount");
            return true;
        }
        if (!usdc.approve(address(pool), shieldAmount)) {
            heldUsdc += minted;
            emit ShieldSkipped(minted, args.extAmount, "approveFailed");
            return true;
        }
        // Pool charges its anti-spam leaf fee on shield too; the Forwarding
        // Service sends no native value, so the wrapper fronts it from its
        // own native float (owner-funded, owner-rescuable). An empty float
        // makes the shield revert into ShieldFailed below, funds held.
        try pool.shield{value: pool.leafFeeWei()}(proof, args, ext) returns (uint256 depositId) {
            emit Shielded(depositId, shieldAmount, args.commitments[0], args.commitments[1]);
        } catch (bytes memory err) {
            // Do not leave a live allowance behind for a deposit that never happened.
            usdc.approve(address(pool), 0);
            heldUsdc += shieldAmount;
            emit ShieldFailed(shieldAmount, err);
        }
        return true;
    }

    /// @notice Owner rescue for USDC stuck here after a skipped/failed shield (or sent by
    ///         mistake). Funds go only to the owner; the operator re-issues the claim from
    ///         there. Native ETH rescue is the same call with token = address(0).
    function rescue(address token, uint256 amount) external nonReentrant {
        if (msg.sender != owner) revert NotOwner();
        if (token == address(usdc)) {
            if (amount > heldUsdc) revert TransferFailed();
            heldUsdc -= amount;
        }
        if (token == address(0)) {
            (bool ok,) = owner.call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else if (token != address(usdc)) {
            revert TransferFailed();
        } else if (!IERC20Wrapper(token).transfer(owner, amount)) {
            revert TransferFailed();
        }
        emit Rescued(token, owner, amount);
    }

    receive() external payable {}

    function parseShield(bytes calldata hookData) external pure returns (
        IBatinPoolShield.Proof memory, IBatinPoolShield.TxArgs memory, IBatinPoolShield.ExtData memory
    ) {
        bytes calldata payload = _shieldPayload(hookData);
        return abi.decode(payload, (IBatinPoolShield.Proof, IBatinPoolShield.TxArgs, IBatinPoolShield.ExtData));
    }
    // ------------------------------------------------------------------ parsing

    /// @dev Finds the batin-shield frame payload in v1 composable hook data and requires a
    ///      cctp-forward frame alongside it. Every frame must be version 1 and complete.
    function _shieldPayload(bytes calldata hookData) internal pure returns (bytes calldata payload) {
        bool sawForward;
        bool sawShield;
        payload = hookData[0:0];
        uint256 off = 0;
        while (off < hookData.length) {
            if (hookData.length - off < 32) revert BadFrame();
            bytes24 name = bytes24(hookData[off:off + 24]);
            uint32 version = _u32(hookData, off + 24);
            uint32 len = _u32(hookData, off + 28);
            if (version != 1) revert BadFrame();
            if (hookData.length - off - 32 < len) revert BadFrame();
            if (name == FORWARD_FRAME) sawForward = true;
            if (name == SHIELD_FRAME) {
                if (sawShield) revert BadFrame();
                sawShield = true;
                payload = hookData[off + 32:off + 32 + len];
            }
            off += 32 + len;
        }
        if (!sawForward || !sawShield) revert MissingFrame();
    }

    function _u32(bytes calldata b, uint256 off) internal pure returns (uint32) {
        return uint32(bytes4(b[off:off + 4]));
    }

    function _u256(bytes calldata b, uint256 off) internal pure returns (uint256) {
        return uint256(bytes32(b[off:off + 32]));
    }

    /// @dev CCTP encodes EVM addresses as bytes32 with the address in the low 20 bytes.
    function _addr(bytes calldata b, uint256 off) internal pure returns (address) {
        return address(uint160(uint256(bytes32(b[off:off + 32]))));
    }
}
