// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {PoseidonT3} from "./vendor/PoseidonT3.sol";
import {MerkleZeros} from "./MerkleZeros.sol";

/// @title IncrementalMerkleTree
/// @notice Append-only Poseidon Merkle tree storing only the frontier (one node per level).
///         Every root the tree has ever had stays valid forever (Spec v2.1 section 6):
///         the tree is append-only, so a leaf proven under an old root is still in the tree,
///         and double spends are stopped by nullifiers, not by root expiry.
/// @dev Mirrors packages/sdk/src/merkle.ts step for step. Poseidon stays an external library:
///      inlining it put BatinPool at 26,878 bytes, over the 24,576-byte code-size limit.
///      Each insertion writes one new `knownRoots` slot (72k gas on Sei, 20k on Ethereum).
abstract contract IncrementalMerkleTree {
    /// @dev BN254 scalar field modulus r.
    uint256 internal constant FIELD_SIZE =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;

    uint256 public immutable levels;

    /// @notice Index the next inserted leaf will get.
    uint256 public nextIndex;
    /// @notice Latest root.
    bytes32 public currentRoot;
    /// @notice Every root ever produced, including the empty root. Never pruned.
    mapping(bytes32 root => bool) public knownRoots;
    /// @dev filledSubtrees[level] = last left-child node written at that level.
    mapping(uint256 level => bytes32) internal filledSubtrees;

    event RootAdded(bytes32 indexed root, uint256 nextIndex);

    error LeafNotInField();
    error TreeFull();
    error PairMustStartAtEvenIndex();
    error BadDepth();

    constructor(uint256 _levels) {
        if (_levels == 0 || _levels > MerkleZeros.MAX_DEPTH) revert BadDepth();
        levels = _levels;
        bytes32 root = MerkleZeros.zeros(_levels);
        currentRoot = root;
        knownRoots[root] = true;
    }

    function hashLeftRight(bytes32 left, bytes32 right) public pure returns (bytes32) {
        if (uint256(left) >= FIELD_SIZE || uint256(right) >= FIELD_SIZE) revert LeafNotInField();
        return bytes32(PoseidonT3.hash([uint256(left), uint256(right)]));
    }

    /// @notice True for any root this tree has ever had. bytes32(0) is never a root.
    function isKnownRoot(bytes32 root) public view returns (bool) {
        return root != bytes32(0) && knownRoots[root];
    }

    function _insert(bytes32 leaf) internal returns (uint256 index) {
        if (uint256(leaf) >= FIELD_SIZE) revert LeafNotInField();
        index = nextIndex;
        if (index >= (uint256(1) << levels)) revert TreeFull();
        _setRoot(_climb(leaf, 0, index), index + 1);
    }

    /// @notice Inserts two sibling leaves with a single root update (one new root slot).
    function _insertPair(bytes32 left, bytes32 right) internal returns (uint256 index) {
        index = nextIndex;
        if (index & 1 != 0) revert PairMustStartAtEvenIndex();
        if (index + 2 > (uint256(1) << levels)) revert TreeFull();
        _setRoot(_climb(hashLeftRight(left, right), 1, index >> 1), index + 2);
    }

    /// @notice Inserts 1..n leaves at any starting index (odd included) and records ONE new
    ///         root at the end. Level-by-level frontier merge: at each level the first node
    ///         pairs with the stored left sibling when it is a right child, interior nodes
    ///         pair among themselves, and a leftover left child is stored in the frontier
    ///         and paired with the zero subtree for the root computation. This is what makes
    ///         variable insertion (outputCount 1) safe: after a single-leaf insert the next
    ///         index is odd, where _insertPair would revert PairMustStartAtEvenIndex.
    ///         Intermediate roots are not recorded (same as batch approval): no proof can
    ///         have been built against them. Empty input is a no-op returning nextIndex.
    function _insertLeaves(bytes32[] memory leaves) internal returns (uint256 firstIndex) {
        firstIndex = nextIndex;
        uint256 n = leaves.length;
        if (n == 0) return firstIndex;
        if (firstIndex + n > (uint256(1) << levels)) revert TreeFull();
        for (uint256 i; i < n; ++i) {
            if (uint256(leaves[i]) >= FIELD_SIZE) revert LeafNotInField();
        }
        bytes32[] memory nodes = leaves;
        uint256 startIdx = firstIndex;
        for (uint256 level; level < levels; ++level) {
            uint256 m = nodes.length;
            bytes32[] memory parents = new bytes32[]((m + (startIdx & 1) + 1) / 2);
            uint256 i;
            uint256 p;
            if (startIdx & 1 == 1) {
                // First node is a right child: pair with the frontier left sibling.
                parents[p++] = hashLeftRight(filledSubtrees[level], nodes[0]);
                i = 1;
            }
            while (i + 1 < m) {
                // Frontier invariant (same as _climb): filledSubtrees[level] must
                // hold the last left-child node at this level, even when it pairs
                // here with a provisional right sibling (zero placeholders for
                // leaves not yet inserted). A later insert completing that right
                // sibling reads it back. Last pair wins; the leftover case below
                // overwrites again when the batch ends on a left child.
                filledSubtrees[level] = nodes[i];
                parents[p++] = hashLeftRight(nodes[i], nodes[i + 1]);
                i += 2;
            }
            if (i < m) {
                // Leftover is a left child (its index is even): remember it for the
                // future right sibling, pair with zero for this root.
                filledSubtrees[level] = nodes[i];
                parents[p++] = hashLeftRight(nodes[i], MerkleZeros.zeros(level));
            }
            nodes = parents;
            startIdx >>= 1;
        }
        _setRoot(nodes[0], firstIndex + n);
    }

    /// @notice Inserts several sibling pairs and records ONE new root at the end (batch approval).
    ///         Intermediate roots are not recorded: no proof can have been built against them.
    function _insertPairs(bytes32[2][] memory pairs) internal returns (uint256 firstIndex) {
        firstIndex = nextIndex;
        if (firstIndex & 1 != 0) revert PairMustStartAtEvenIndex();
        uint256 n = pairs.length;
        if (firstIndex + 2 * n > (uint256(1) << levels)) revert TreeFull();
        bytes32 root = currentRoot;
        uint256 idx = firstIndex;
        for (uint256 i; i < n; ++i) {
            root = _climb(hashLeftRight(pairs[i][0], pairs[i][1]), 1, idx >> 1);
            idx += 2;
        }
        if (n != 0) _setRoot(root, idx);
    }

    function _climb(bytes32 node, uint256 fromLevel, uint256 idx) private returns (bytes32 cur) {
        cur = node;
        uint256 n = levels;
        for (uint256 level = fromLevel; level < n; ++level) {
            if (idx & 1 == 0) {
                filledSubtrees[level] = cur;
                cur = hashLeftRight(cur, MerkleZeros.zeros(level));
            } else {
                cur = hashLeftRight(filledSubtrees[level], cur);
            }
            idx >>= 1;
        }
    }

    function _setRoot(bytes32 root, uint256 newNextIndex) private {
        nextIndex = newNextIndex;
        currentRoot = root;
        knownRoots[root] = true;
        emit RootAdded(root, newNextIndex);
    }
}
