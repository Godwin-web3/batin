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
///         Authority separation (audit 2026-12-22): claiming and moving a name is
///         signed by a dedicated AUTH key (derived from the seed separately from the
///         viewing key, packages/sdk deriveKeys), never by the viewing key. A leaked
///         or shared viewing key can read notes but cannot hijack a name. The record
///         binds the auth point; move() is signed by the auth key currently on the
///         record and may rotate it. There is no owner/admin key: nobody, including
///         the deployer, can move, delete, or reassign a name after deployment.
///
///         Reserved official names (audit 2026-12-22): a small hardcoded set
///         (batin, support, admin, ...) can never be claimed first-come. The only
///         way a reserved name resolves is constructor seeding in the deploy
///         transaction (Seed records below), so official names are bound to the
///         official address from block one and squatters get nothing. Seeding is
///         constructor-only: there is no setter and no admin key to add names later,
///         so the seed list must be final before deploy.
contract BatinNames {
    struct Record {
        uint256 ownerPub;
        uint256 viewX;
        uint256 viewY;
        uint256 authX;
        uint256 authY;
    }

    /// @notice One constructor-seeded record (reserved official names).
    struct Seed {
        string name;
        uint256 ownerPub;
        uint256 viewX;
        uint256 viewY;
        uint256 authX;
        uint256 authY;
    }

    uint256 public constant MAX_SEEDS = 64;

    mapping(bytes32 => Record) private _records;
    mapping(bytes32 => uint256) public nonces;

    event NameClaimed(bytes32 indexed node, string name, uint256 ownerPub, uint256 viewX, uint256 viewY);
    event NameMoved(bytes32 indexed node, string name, uint256 ownerPub, uint256 viewX, uint256 viewY);
    /// @notice Emitted only from the constructor, alongside NameClaimed, so
    ///         indexers can tell seeded official names from claimed ones.
    event NameReserved(bytes32 indexed node, string name);

    error BadName();
    error BadKey();
    error BadSignature();
    error Taken();
    error Unknown();
    error Reserved();
    error BadSeed();

    constructor(Seed[] memory seeds) {
        if (seeds.length > MAX_SEEDS) revert BadSeed();
        for (uint256 i; i < seeds.length; ++i) {
            Seed memory s = seeds[i];
            bytes32 node = _checked(s.name);
            if (_records[node].viewX != 0 || _records[node].viewY != 0) revert BadSeed(); // duplicate seed
            if (s.ownerPub == 0 || s.ownerPub >= BabyJubJub.Q) revert BadSeed();
            if (!_validPoint(s.viewX, s.viewY) || !_validPoint(s.authX, s.authY)) revert BadSeed();
            _records[node] = Record(s.ownerPub, s.viewX, s.viewY, s.authX, s.authY);
            emit NameClaimed(node, s.name, s.ownerPub, s.viewX, s.viewY);
            emit NameReserved(node, s.name);
        }
    }

    /// @notice True for the hardcoded reserved set. A reserved name resolves
    ///         only if it was constructor-seeded; claim() always refuses it.
    function isReserved(string calldata name) external pure returns (bool) {
        return _reserved(name);
    }

    function resolve(string calldata name) external view returns (uint256 ownerPub, uint256 viewX, uint256 viewY) {
        Record storage r = _records[_node(name)];
        return (r.ownerPub, r.viewX, r.viewY);
    }

    /// @notice The auth point authorised to move `name` (0,0 if unclaimed).
    function resolveAuth(string calldata name) external view returns (uint256 authX, uint256 authY) {
        Record storage r = _records[_node(name)];
        return (r.authX, r.authY);
    }

    /// @notice Claim `name` for the Batin address (ownerPub, viewX, viewY),
    ///         binding auth point (authX, authY) as the only key that can
    ///         move it later. The signature is a BabyJubJub Schnorr signature
    ///         by that AUTH key (not the viewing key) over
    ///         label || chainid || this || node || nonce || ownerPub ||
    ///         viewX || viewY || authX || authY || Rx || Ry
    ///         (domain-separated, replay-proof).
    function claim(
        string calldata name,
        uint256 ownerPub,
        uint256 viewX,
        uint256 viewY,
        uint256 authX,
        uint256 authY,
        uint256 sigRx,
        uint256 sigRy,
        uint256 sigS
    ) external {
        bytes32 node = _checked(name);
        if (_reserved(name)) revert Reserved();
        if (_records[node].viewX != 0 || _records[node].viewY != 0) revert Taken();
        if (ownerPub == 0 || !_validPoint(viewX, viewY) || !_validPoint(authX, authY)) revert BadKey();
        if (!_sig("batin-name-v2", node, ownerPub, viewX, viewY, authX, authY, authX, authY, sigRx, sigRy, sigS)) {
            revert BadSignature();
        }
        _records[node] = Record(ownerPub, viewX, viewY, authX, authY);
        emit NameClaimed(node, name, ownerPub, viewX, viewY);
    }

    /// @notice Point a name you already hold at a new Batin address, optionally
    ///         rotating the auth point. Signed by the AUTH key currently on
    ///         the record (never the viewing key), over
    ///         "batin-name-move-v2" || chainid || this || node || nonce ||
    ///         newOwner || newX || newY || newAuthX || newAuthY || Rx || Ry.
    function move(
        string calldata name,
        uint256 newOwner,
        uint256 newX,
        uint256 newY,
        uint256 newAuthX,
        uint256 newAuthY,
        uint256 sigRx,
        uint256 sigRy,
        uint256 sigS
    ) external {
        bytes32 node = _checked(name);
        Record storage cur = _records[node];
        if (cur.viewX == 0 && cur.viewY == 0) revert Unknown();
        if (newOwner == 0 || !_validPoint(newX, newY) || !_validPoint(newAuthX, newAuthY)) revert BadKey();
        if (
            !_sig(
                "batin-name-move-v2", node, newOwner, newX, newY, newAuthX, newAuthY, cur.authX, cur.authY, sigRx,
                sigRy, sigS
            )
        ) {
            revert BadSignature();
        }
        nonces[node]++;
        _records[node] = Record(newOwner, newX, newY, newAuthX, newAuthY);
        emit NameMoved(node, name, newOwner, newX, newY);
    }

    /// @dev Hardcoded reserved official names. Deliberately small: brand and
    ///      trust-impersonation names only, not common words users may want.
    ///      Changing this list is a new contract generation, decided pre-freeze.
    function _reserved(string memory name) private pure returns (bool) {
        bytes32 n = keccak256(bytes(name));
        return n == keccak256("batin") || n == keccak256("batinpay") || n == keccak256("batinofficial")
            || n == keccak256("batinsupport") || n == keccak256("support") || n == keccak256("admin")
            || n == keccak256("official") || n == keccak256("security");
    }

    function _checked(string memory name) private pure returns (bytes32) {
        if (!_valid(name)) revert BadName();
        return _node(name);
    }

    function _node(string memory name) private pure returns (bytes32) {
        return keccak256(bytes(name));
    }

    /// @dev 3 to 16 characters, a lowercase letter, then letters or digits. No look-alike alphabets.
    function _valid(string memory name) private pure returns (bool) {
        bytes memory b = bytes(name);
        if (b.length < 3 || b.length > 16) return false;
        if (b[0] < 0x61 || b[0] > 0x7a) return false;
        for (uint256 i; i < b.length; ++i) {
            bytes1 c = b[i];
            bool ok = (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39);
            if (!ok) return false;
        }
        return true;
    }

    /// @dev Schnorr under the auth key (ax, ay). `label` separates a claim from a move.
    function _validPoint(uint256 x, uint256 y) private view returns (bool) {
        return BabyJubJub.onCurve(x, y) && !(x == 0 && y == 1) && BabyJubJub.inSubgroup(x, y);
    }
    struct SigInput {
        string label;
        bytes32 node;
        uint256 ownerPub;
        uint256 pointX;
        uint256 pointY;
        uint256 authX;
        uint256 authY;
        uint256 ax;
        uint256 ay;
        uint256 rx;
        uint256 ry;
        uint256 s;
    }
    function _sig(
        string memory label,
        bytes32 node,
        uint256 ownerPub,
        uint256 pointX,
        uint256 pointY,
        uint256 authX,
        uint256 authY,
        uint256 ax,
        uint256 ay,
        uint256 rx,
        uint256 ry,
        uint256 s
    ) private view returns (bool) {
        return _sig2(SigInput(label, node, ownerPub, pointX, pointY, authX, authY, ax, ay, rx, ry, s));
    }
    function _sig2(SigInput memory i) private view returns (bool) {
        if (i.ownerPub >= BabyJubJub.Q || i.s == 0 || i.s >= BabyJubJub.L) return false;
        if (!_validPoint(i.ax, i.ay) || !BabyJubJub.onCurve(i.rx, i.ry) || (i.rx == 0 && i.ry == 1)) return false;
        bytes32 domain = keccak256(abi.encode(i.label, block.chainid, address(this), i.node, nonces[i.node]));
        uint256 e = uint256(keccak256(abi.encode(domain, i.ownerPub, i.pointX, i.pointY, i.authX, i.authY, i.rx, i.ry)))
            % BabyJubJub.L;
        if (e == 0) e = 1;
        (uint256 bx, uint256 by) = BabyJubJub.base();
        (uint256 sx, uint256 sy) = BabyJubJub.mul(bx, by, i.s);
        (uint256 ex, uint256 ey) = BabyJubJub.mul(i.ax, i.ay, e);
        (uint256 rhsX, uint256 rhsY) = BabyJubJub.add(i.rx, i.ry, ex, ey);
        return sx == rhsX && sy == rhsY;
    }
}
