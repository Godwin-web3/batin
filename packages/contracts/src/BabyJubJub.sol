// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice BabyJubJub (EIP-2494) as used by the Batin viewing key. Base point is circomlib Base8.
///         The base field is the BN254 scalar field. Identity is (0, 1).
/// @dev Gas (2026-12-24): affine addition needed two modexp inversions, so one
///      scalar multiplication cost millions of gas and a BatinNames claim
///      (two subgroup checks + two Schnorr multiplications, auth checked
///      twice) exceeded Sei Atlantic-2's 12.5m block gas limit. Arithmetic
///      now runs in extended twisted-Edwards coordinates (x = X/Z,
///      y = Y/Z, T = XY/Z), which need no inversion per addition/doubling;
///      a scalar multiplication pays exactly one inversion at the end.
///      Formulas are the standard unified extended-coordinate formulas for
///      a*x^2 + y^2 = 1 + d*x^2*y^2 (Hisil et al.), valid for every pair of
///      on-curve points including identity and doubling (a is a square,
///      d is a non-square, so the addition law is complete). Callers must
///      pass on-curve points, as before: onCurve/inSubgroup checks in
///      BatinNames and EscrowShield are unchanged.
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

    /// @dev Unified extended addition, in place: r = r + b, where a point
    ///      is uint256[4] memory [X, Y, Z, T]. Yul + in-place arrays because
    ///      the plain Solidity version is stack-too-deep and struct copies
    ///      in the scalar loop cost more gas than the arithmetic. Every
    ///      value stays reduced mod Q; sub(a,b) is addmod(a, Q-b, Q), also
    ///      correct when b == 0. Inputs must be on-curve extended points.
    function _addInto(uint256[4] memory r, uint256[4] memory b) private pure {
        assembly {
            let q := 21888242871839275222246405745257275088548364400416034343698204186575808495617
            let x1 := mload(r)
            let y1 := mload(add(r, 32))
            let z1 := mload(add(r, 64))
            let t1 := mload(add(r, 96))
            let x2 := mload(b)
            let y2 := mload(add(b, 32))
            let z2 := mload(add(b, 64))
            let t2 := mload(add(b, 96))
            let a := mulmod(x1, x2, q)
            let bb := mulmod(y1, y2, q)
            let c := mulmod(168696, mulmod(t1, t2, q), q)
            let d := mulmod(z1, z2, q)
            let e := addmod(mulmod(addmod(x1, y1, q), addmod(x2, y2, q), q), sub(q, addmod(a, bb, q)), q)
            let f := addmod(d, sub(q, c), q)
            let g := addmod(d, c, q)
            let h := addmod(bb, sub(q, mulmod(168700, a, q)), q)
            mstore(r, mulmod(e, f, q))
            mstore(add(r, 32), mulmod(g, h, q))
            mstore(add(r, 64), mulmod(f, g, q))
            mstore(add(r, 96), mulmod(e, h, q))
        }
    }

    /// @dev Extended doubling, in place. On-curve input required.
    function _dblInto(uint256[4] memory p) private pure {
        assembly {
            let q := 21888242871839275222246405745257275088548364400416034343698204186575808495617
            let x := mload(p)
            let y := mload(add(p, 32))
            let z := mload(add(p, 64))
            let a := mulmod(x, x, q)
            let b := mulmod(y, y, q)
            let c := mulmod(2, mulmod(z, z, q), q)
            let d := mulmod(168700, a, q)
            let xy := addmod(x, y, q)
            let e := addmod(mulmod(xy, xy, q), sub(q, addmod(a, b, q)), q)
            let g := addmod(d, b, q)
            let f := addmod(g, sub(q, c), q)
            let h := addmod(d, sub(q, b), q)
            mstore(p, mulmod(e, f, q))
            mstore(add(p, 32), mulmod(g, h, q))
            mstore(add(p, 64), mulmod(f, g, q))
            mstore(add(p, 96), mulmod(e, h, q))
        }
    }

    function add(uint256 x1, uint256 y1, uint256 x2, uint256 y2) internal view returns (uint256 x3, uint256 y3) {
        uint256[4] memory r = [x1, y1, 1, mulmod(x1, y1, Q)];
        uint256[4] memory b = [x2, y2, 1, mulmod(x2, y2, Q)];
        _addInto(r, b);
        uint256 zi = inv(r[2]);
        return (mulmod(r[0], zi, Q), mulmod(r[1], zi, Q));
    }

    function _mulExt(uint256 x, uint256 y, uint256 s) private pure returns (uint256[4] memory r) {
        r = [uint256(0), 1, 1, 0];
        uint256[4] memory b = [x, y, 1, mulmod(x, y, Q)];
        while (s != 0) {
            if ((s & 1) == 1) _addInto(r, b);
            s >>= 1;
            if (s != 0) _dblInto(b);
        }
    }

    /// @dev Double-and-add, least significant bit first. Identity is (0, 1).
    function mul(uint256 x, uint256 y, uint256 s) internal view returns (uint256 rx, uint256 ry) {
        if (s == 0) return (0, 1);
        uint256[4] memory r = _mulExt(x, y, s);
        uint256 zi = inv(r[2]);
        return (mulmod(r[0], zi, Q), mulmod(r[1], zi, Q));
    }

    function inSubgroup(uint256 x, uint256 y) internal pure returns (bool) {
        uint256[4] memory r = _mulExt(x, y, L);
        // Identity in extended coordinates: X = 0 and Y = Z (no inversion).
        return r[0] == 0 && r[1] == r[2];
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
