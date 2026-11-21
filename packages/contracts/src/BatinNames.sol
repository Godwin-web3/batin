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
    ///         "batin-name-v1" || name || ownerPub || viewX || viewY || Rx || Ry.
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
        if (!_sig("batin-name-v1", name, ownerPub, viewX, viewY, viewX, viewY, sigRx, sigRy, sigS)) revert BadSignature();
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
        if (!_sig("batin-name-move-v1", name, newOwner, newX, newY, cur.viewX, cur.viewY, sigRx, sigRy, sigS)) {
            revert BadSignature();
        }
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
    function _sig(
        string memory label,
        string calldata name,
        uint256 ownerPub,
        uint256 pointX,
        uint256 pointY,
        uint256 ax,
        uint256 ay,
        uint256 rx,
        uint256 ry,
        uint256 s
    ) private view returns (bool) {
        if (ownerPub >= BabyJubJub.Q || s == 0 || s >= BabyJubJub.L) return false;
        if (!BabyJubJub.onCurve(ax, ay) || !BabyJubJub.onCurve(rx, ry)) return false;
        if (ax == 0 && ay == 1) return false;
        if (rx == 0 && ry == 1) return false;
        // R is s·B − e·A once the equation holds, so it is in the subgroup whenever A is.
        if (!BabyJubJub.inSubgroup(ax, ay)) return false;
        uint256 e = uint256(keccak256(abi.encodePacked(label, name, ownerPub, pointX, pointY, rx, ry))) % BabyJubJub.L;
        if (e == 0) e = 1;
        (uint256 bx, uint256 by) = BabyJubJub.base();
        (uint256 sx, uint256 sy) = BabyJubJub.mul(bx, by, s);
        (uint256 ex, uint256 ey) = BabyJubJub.mul(ax, ay, e);
        (uint256 rhsX, uint256 rhsY) = BabyJubJub.add(rx, ry, ex, ey);
        return sx == rhsX && sy == rhsY;
    }
}
