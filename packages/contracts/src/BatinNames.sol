// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BabyJubJub} from "./BabyJubJub.sol";

/// @title BatinNames
/// @notice A short name points at one Batin receive address. The record is this contract.
///         Nothing is stored on a server. There is no fee and no expiry.
///
///         What is public: the name, and the receive address (ownerPub and the viewing key).
///         What is not stored: the Sei address that sent the transaction. A payment to the
///         name is still an ordinary private transfer.
///
///         The first valid signature keeps the name. The viewing key that holds it can
///         point it at a new Batin address later. The owner of the contract cannot.
contract BatinNames {
    struct Record {
        uint256 ownerPub;
        uint256 viewX;
        uint256 viewY;
    }

    mapping(bytes32 => Record) private _records;
    mapping(bytes32 => uint256) public nonces;

    event NameClaimed(bytes32 indexed node, string name, uint256 ownerPub, uint256 viewX, uint256 viewY);
    event NameMoved(bytes32 indexed node, string name, uint256 ownerPub, uint256 viewX, uint256 viewY);

    error BadName();
    error BadKey();
    error BadSignature();
    error Taken();
    error Unknown();

    function resolve(string calldata name) external view returns (uint256 ownerPub, uint256 viewX, uint256 viewY) {
        Record storage r = _records[_node(name)];
        return (r.ownerPub, r.viewX, r.viewY);
    }

    /// @notice Claim `name` for the Batin address (ownerPub, viewX, viewY).
    ///         The signature is a BabyJubJub Schnorr signature by that viewing key over
    ///         label || chainid || this || node || nonce || ownerPub || viewX || viewY || Rx || Ry (domain-separated, replay-proof).
    function claim(
        string calldata name,
        uint256 ownerPub,
        uint256 viewX,
        uint256 viewY,
        uint256 sigRx,
        uint256 sigRy,
        uint256 sigS
    ) external {
        bytes32 node = _checked(name);
        if (_records[node].viewX != 0 || _records[node].viewY != 0) revert Taken();
        if (ownerPub == 0 || !_validPoint(viewX, viewY)) revert BadKey();
        if (!_sig("batin-name-v1", node, ownerPub, viewX, viewY, viewX, viewY, sigRx, sigRy, sigS)) revert BadSignature();
        _records[node] = Record(ownerPub, viewX, viewY);
        emit NameClaimed(node, name, ownerPub, viewX, viewY);
    }

    /// @notice Point a name you already hold at a new Batin address.
    ///         Signed by the viewing key currently on the record, over
    ///         "batin-name-move-v1" || name || newOwner || newX || newY || Rx || Ry.
    function move(
        string calldata name,
        uint256 newOwner,
        uint256 newX,
        uint256 newY,
        uint256 sigRx,
        uint256 sigRy,
        uint256 sigS
    ) external {
        bytes32 node = _checked(name);
        Record storage cur = _records[node];
        if (cur.viewX == 0 && cur.viewY == 0) revert Unknown();
        if (newOwner == 0 || !_validPoint(newX, newY)) revert BadKey();
        if (!_sig("batin-name-move-v1", node, newOwner, newX, newY, cur.viewX, cur.viewY, sigRx, sigRy, sigS)) {
            revert BadSignature();
        }
        nonces[node]++;
        _records[node] = Record(newOwner, newX, newY);
        emit NameMoved(node, name, newOwner, newX, newY);
    }

    function _checked(string calldata name) private pure returns (bytes32) {
        if (!_valid(name)) revert BadName();
        return _node(name);
    }

    function _node(string calldata name) private pure returns (bytes32) {
        return keccak256(bytes(name));
    }

    /// @dev 3 to 16 characters, a lowercase letter, then letters or digits. No look-alike alphabets.
    function _valid(string calldata name) private pure returns (bool) {
        bytes calldata b = bytes(name);
        if (b.length < 3 || b.length > 16) return false;
        if (b[0] < 0x61 || b[0] > 0x7a) return false;
        for (uint256 i; i < b.length; ++i) {
            bytes1 c = b[i];
            bool ok = (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39);
            if (!ok) return false;
        }
        return true;
    }

    /// @dev Schnorr under the viewing key (ax, ay). `label` separates a claim from a move.
    function _validPoint(uint256 x, uint256 y) private view returns (bool) {
        return BabyJubJub.onCurve(x, y) && !(x == 0 && y == 1) && BabyJubJub.inSubgroup(x, y);
    }
    struct SigInput { string label; bytes32 node; uint256 ownerPub; uint256 pointX; uint256 pointY; uint256 ax; uint256 ay; uint256 rx; uint256 ry; uint256 s; }
    function _sig(string memory label, bytes32 node, uint256 ownerPub, uint256 pointX, uint256 pointY,
        uint256 ax, uint256 ay, uint256 rx, uint256 ry, uint256 s) private view returns (bool)
    {
        return _sig2(SigInput(label, node, ownerPub, pointX, pointY, ax, ay, rx, ry, s));
    }
    function _sig2(SigInput memory i) private view returns (bool) {
        if (i.ownerPub >= BabyJubJub.Q || i.s == 0 || i.s >= BabyJubJub.L) return false;
        if (!_validPoint(i.ax, i.ay) || !BabyJubJub.onCurve(i.rx, i.ry) || (i.rx == 0 && i.ry == 1)) return false;
        bytes32 domain = keccak256(abi.encode(i.label, block.chainid, address(this), i.node, nonces[i.node]));
        uint256 e = uint256(keccak256(abi.encode(domain, i.ownerPub, i.pointX, i.pointY, i.rx, i.ry))) % BabyJubJub.L;
        if (e == 0) e = 1;
        (uint256 bx, uint256 by) = BabyJubJub.base();
        (uint256 sx, uint256 sy) = BabyJubJub.mul(bx, by, i.s);
        (uint256 ex, uint256 ey) = BabyJubJub.mul(i.ax, i.ay, e);
        (uint256 rhsX, uint256 rhsY) = BabyJubJub.add(i.rx, i.ry, ex, ey);
        return sx == rhsX && sy == rhsY;
    }
}
