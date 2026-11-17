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
}
