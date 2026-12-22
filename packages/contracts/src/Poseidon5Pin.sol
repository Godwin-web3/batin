// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface IPoseidon5Pin {
    function poseidon(uint256[5] calldata input) external pure returns (uint256);
}

/// @notice Bytecode + functional pin for the circomlib Poseidon5 contract
///         (poseidonContract.createCode(5) from circomlibjs 0.1.7) that
///         EscrowShield uses to recompute note commitments on-chain.
/// @dev A wrong Poseidon5 is fatal in both directions: commitments computed
///      with it would not match the circuit (sweeps always revert, shield
///      addresses trap funds) or, worse, an attacker-supplied contract could
///      return attacker-chosen commitments and redirect sweeps. "Has code"
///      is not a check. Every path that binds a Poseidon5 address into an
///      immutable (EscrowShieldFactory constructor, deploy scripts) must
///      call requirePinned first. Pins, verified against circomlibjs:
///        creation code 19,487 B, sha256
///          4e2f87a3b8dd97a052e4c383c412814dbd62af23a88a0cfedc812666bf80c040
///        runtime code 19,475 B, keccak256 (extcodehash)
///          0xa8ed314c126cc96256257e54ee670ade6c4158d7aa8c770eba83bafb8cd3fddf
///        poseidon([1,2,3,4,5]) =
///          6183221330272524995739186171720101788151706631170188140075976616310159254464
///      The creation-code sha256 cannot be checked on-chain after deploy
///      (only runtime code is readable); deploy scripts that create the
///      contract check it before broadcasting, and the runtime codehash +
///      functional vector checked here pin the deployed result.
library Poseidon5Pin {
    bytes32 internal constant RUNTIME_CODEHASH =
        0xa8ed314c126cc96256257e54ee670ade6c4158d7aa8c770eba83bafb8cd3fddf;
    uint256 internal constant POSEIDON_12345 =
        6183221330272524995739186171720101788151706631170188140075976616310159254464;

    error BadPoseidon5();

    /// @notice Revert unless `poseidon5` is exactly the pinned circomlib
    ///         Poseidon5: runtime codehash matches and the functional
    ///         vector poseidon([1,2,3,4,5]) returns the pinned value.
    function requirePinned(address poseidon5) internal view {
        if (poseidon5 == address(0) || poseidon5.codehash != RUNTIME_CODEHASH) {
            revert BadPoseidon5();
        }
        uint256[5] memory input = [uint256(1), 2, 3, 4, 5];
        if (IPoseidon5Pin(poseidon5).poseidon(input) != POSEIDON_12345) {
            revert BadPoseidon5();
        }
    }

    /// @notice Non-reverting form for deploy-script readbacks/tests.
    function isPinned(address poseidon5) internal view returns (bool) {
        if (poseidon5 == address(0) || poseidon5.codehash != RUNTIME_CODEHASH) return false;
        uint256[5] memory input = [uint256(1), 2, 3, 4, 5];
        try IPoseidon5Pin(poseidon5).poseidon(input) returns (uint256 out) {
            return out == POSEIDON_12345;
        } catch {
            return false;
        }
    }
}
