// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {IncrementalMerkleTree} from "../src/IncrementalMerkleTree.sol";

contract TreeHarness is IncrementalMerkleTree {
    constructor(uint256 levels_) IncrementalMerkleTree(levels_) {}

    function insert(bytes32 leaf) external returns (uint256) {
        return _insert(leaf);
    }

    function insertPair(bytes32 l, bytes32 r) external returns (uint256) {
        return _insertPair(l, r);
    }

    function insertLeaves(bytes32[] calldata leaves) external returns (uint256) {
        return _insertLeaves(leaves);
    }
}

contract TreeBatchHarness is IncrementalMerkleTree {
    constructor(uint256 levels_) IncrementalMerkleTree(levels_) {}

    function insertPair(bytes32 l, bytes32 r) external returns (uint256) {
        return _insertPair(l, r);
    }

    function insertPairs(bytes32[2][] calldata pairs) external returns (uint256) {
        return _insertPairs(pairs);
    }

    function insertLeaves(bytes32[] calldata leaves) external returns (uint256) {
        return _insertLeaves(leaves);
    }

    function insert(bytes32 leaf) external returns (uint256) {
        return _insert(leaf);
    }
}
