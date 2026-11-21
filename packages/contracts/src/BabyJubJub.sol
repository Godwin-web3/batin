// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice BabyJubJub (EIP-2494) as used by the Batin viewing key. Base point is circomlib Base8.
///         The base field is the BN254 scalar field. Identity is (0, 1).
library BabyJubJub {
    uint256 internal constant Q = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    uint256 internal constant A = 168700;
    uint256 internal constant D = 168696;
    uint256 internal constant L = 2736030358979909402780800718157159386076813972158567259200215660948447373041;
    uint256 internal constant GX = 5299619240641551281634865583518297030282874472190772894086521144482721001553;
    uint256 internal constant GY = 16950150798460657717958625567821834550301663161624707787222815936182638968203;

    function base() internal pure returns (uint256 x, uint256 y) {
        return (GX, GY);
    }

    function onCurve(uint256 x, uint256 y) internal pure returns (bool) {
        if (x >= Q || y >= Q) return false;
        uint256 x2 = mulmod(x, x, Q);
        uint256 y2 = mulmod(y, y, Q);
        uint256 lhs = addmod(mulmod(A, x2, Q), y2, Q);
        uint256 rhs = addmod(1, mulmod(D, mulmod(x2, y2, Q), Q), Q);
        return lhs == rhs;
    }

    function add(uint256 x1, uint256 y1, uint256 x2, uint256 y2) internal view returns (uint256 x3, uint256 y3) {
        uint256 x1x2 = mulmod(x1, x2, Q);
        uint256 y1y2 = mulmod(y1, y2, Q);
        uint256 dxy = mulmod(D, mulmod(x1x2, y1y2, Q), Q);
        x3 = mulmod(addmod(mulmod(x1, y2, Q), mulmod(y1, x2, Q), Q), inv(addmod(1, dxy, Q)), Q);
        y3 = mulmod(sub(y1y2, mulmod(A, x1x2, Q)), inv(sub(1, dxy)), Q);
    }

    /// @dev Double-and-add, least significant bit first. Identity is (0, 1).
    function mul(uint256 x, uint256 y, uint256 s) internal view returns (uint256 rx, uint256 ry) {
        rx = 0;
        ry = 1;
        uint256 bx = x;
        uint256 by = y;
        while (s != 0) {
            if ((s & 1) == 1) (rx, ry) = add(rx, ry, bx, by);
            (bx, by) = add(bx, by, bx, by);
            s >>= 1;
        }
    }

    function inSubgroup(uint256 x, uint256 y) internal view returns (bool) {
        (uint256 rx, uint256 ry) = mul(x, y, L);
        return rx == 0 && ry == 1;
    }

    function sub(uint256 a, uint256 b) private pure returns (uint256) {
        return addmod(a, Q - (b % Q), Q);
    }

    function inv(uint256 a) private view returns (uint256 r) {
        // Fermat: a^(Q-2) mod Q.
        bytes memory data = abi.encode(32, 32, 32, a, Q - 2, Q);
        (bool ok, bytes memory out) = address(0x05).staticcall(data);
        require(ok, "modexp");
        r = abi.decode(out, (uint256));
    }
}
