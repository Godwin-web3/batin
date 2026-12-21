// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Per-user shield address. Anyone can plain-transfer USDC here from
///         an exchange or public wallet; the operator (Batin solver, testnet)
///         sweeps it into the pool as the receiver's private note with a
///         shieldTo proof. Receiver never needs to be online.
/// @dev Trust (testnet, honest): only the operator can sweep, and the shield
///      proof it supplies determines the note owner — a malicious operator
///      could sweep to itself. Same operator trust as ASP poster / solver-lite
///      today. Mainnet needs a bonded/verified sweeper or receiver-bound
///      commitments before real funds. Vault holds funds only until sweep.
interface IERC20Min {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
}

contract ShieldVault {
    string public constant SECURITY_NOTICE =
        "TESTNET ONLY - operator can redirect sweeps; do not deploy for mainnet, use EscrowShield";
    address public immutable pool;
    address public immutable usdc;
    address public immutable operator;
    bytes32 public immutable receiverHash; // keccak256(batin1 address string)

    error NotOperator();
    error SweepFailed();
    error AmountTooLarge();

    event Swept(uint256 amount);

    constructor(address _pool, address _usdc, address _operator, bytes32 _receiverHash) {
        pool = _pool;
        usdc = _usdc;
        operator = _operator;
        receiverHash = _receiverHash;
    }

    /// @notice Sweep `amount` of the vault's USDC into the pool.
    /// @param shieldCalldata BatinPool.shield(proof,args,ext) calldata whose
    ///        extAmount must equal `amount` (pool enforces via transferFrom).
    /// @dev Payable: the operator fronts the pool's anti-spam leaf fee
    ///      (pool.leafFeeWei(), charged on shield) as msg.value; it is
    ///      forwarded verbatim, so a wrong value reverts in the pool.
    function sweep(bytes calldata shieldCalldata, uint256 amount) external payable {
        if (msg.sender != operator) revert NotOperator();
        if (amount > IERC20Min(usdc).balanceOf(address(this))) revert AmountTooLarge();
        if (!IERC20Min(usdc).approve(pool, amount)) revert SweepFailed();
        (bool ok,) = pool.call{value: msg.value}(shieldCalldata);
        if (!ok) revert SweepFailed();
        emit Swept(amount);
    }
}

/// @notice CREATE2 factory: shield address is deterministic per receiver, so
///         funds can be sent before the vault is deployed; operator deploys
///         on first sweep.
contract ShieldVaultFactory {
    address public immutable pool;
    address public immutable usdc;
    address public immutable operator;

    event VaultDeployed(bytes32 indexed receiverHash, address vault);

    constructor(address _pool, address _usdc, address _operator) {
        pool = _pool;
        usdc = _usdc;
        operator = _operator;
    }

    function vaultAddress(bytes32 receiverHash) public view returns (address) {
        bytes32 initHash = keccak256(
            abi.encodePacked(type(ShieldVault).creationCode, abi.encode(pool, usdc, operator, receiverHash))
        );
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), receiverHash, initHash)))));
    }

    function deploy(bytes32 receiverHash) external returns (address vault) {
        vault = vaultAddress(receiverHash);
        if (vault.code.length > 0) return vault;
        vault = address(new ShieldVault{salt: receiverHash}(pool, usdc, operator, receiverHash));
        emit VaultDeployed(receiverHash, vault);
    }
}
