// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {Test, console} from "forge-std/Test.sol";
import {PoseidonT3} from "../src/vendor/PoseidonT3.sol";
import {MerkleZeros} from "../src/MerkleZeros.sol";
import {IncrementalMerkleTree} from "../src/IncrementalMerkleTree.sol";
import {TreeHarness} from "./TreeHarness.sol";

/// @notice Solidity side of Gate 2: same leaves, same roots as packages/sdk (TypeScript).
contract SharedVectorsTest is Test {
    uint256 constant R = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    string poseidonJson;
    string merkleJson;

    function setUp() public {
        poseidonJson = vm.readFile("../../test-vectors/poseidon-t3.json");
        merkleJson = vm.readFile("../../test-vectors/merkle.json");
    }

    function _b(string memory json, string memory key) internal pure returns (bytes32[] memory) {
        return vm.parseJsonBytes32Array(json, key);
    }

    function test_PoseidonT3_matchesTsVectors() public view {
        uint256 n;
        while (vm.keyExistsJson(poseidonJson, string.concat(".vectors[", vm.toString(n), "]"))) ++n;
        assertGe(n, 16);
        assertEq(uint256(vm.parseJsonBytes32(poseidonJson, ".field")), R);
        for (uint256 i; i < n; ++i) {
            string memory k = string.concat(".vectors[", vm.toString(i), "]");
            uint256 a = uint256(vm.parseJsonBytes32(poseidonJson, string.concat(k, ".a")));
            uint256 b = uint256(vm.parseJsonBytes32(poseidonJson, string.concat(k, ".b")));
            bytes32 out = vm.parseJsonBytes32(poseidonJson, string.concat(k, ".out"));
            assertEq(bytes32(PoseidonT3.hash([a, b])), out);
        }
    }

    function test_PoseidonT3_knownReference() public pure {
        assertEq(
            PoseidonT3.hash([uint256(1), uint256(2)]),
            7853200120776062878684798364095072458815029376092732009249414926327459813530
        );
    }

    function test_zeros_matchVectorsAndRecompute() public view {
        bytes32[] memory z = _b(merkleJson, ".zeros");
        assertEq(z.length, MerkleZeros.MAX_DEPTH + 1);
        assertEq(MerkleZeros.zeros(0), vm.parseJsonBytes32(merkleJson, ".zeroLeaf"));
        assertEq(uint256(MerkleZeros.zeros(0)), uint256(keccak256("sei-private-pay/v1/zero-leaf")) % R);
        for (uint256 i; i < z.length; ++i) {
            assertEq(MerkleZeros.zeros(i), z[i]);
            if (i > 0) {
                bytes32 prev = MerkleZeros.zeros(i - 1);
                assertEq(bytes32(PoseidonT3.hash([uint256(prev), uint256(prev)])), z[i]);
            }
        }
    }

    function test_zeros_outOfRangeReverts() public {
        vm.expectRevert(bytes("MerkleZeros: index out of range"));
        this.zerosExt(MerkleZeros.MAX_DEPTH + 1);
    }

    function zerosExt(uint256 i) external pure returns (bytes32) {
        return MerkleZeros.zeros(i);
    }

    function test_emptyRoot() public {
        TreeHarness t = new TreeHarness(20);
        bytes32 empty = vm.parseJsonBytes32(merkleJson, ".emptyRoot");
        assertEq(t.currentRoot(), empty);
        assertTrue(t.isKnownRoot(empty));
        assertFalse(t.isKnownRoot(bytes32(0)));
        console.log("empty root (depth 20):");
        console.logBytes32(empty);
    }

    function test_singleInsert_sameRootsAsTs() public {
        TreeHarness t = new TreeHarness(20);
        bytes32[] memory leaves = _b(merkleJson, ".leaves");
        bytes32[] memory roots = _b(merkleJson, ".rootsAfterSingleInsert");
        assertEq(leaves.length, 33);
        for (uint256 i; i < leaves.length; ++i) {
            assertEq(t.insert(leaves[i]), i);
            assertEq(t.currentRoot(), roots[i]);
        }
        assertEq(t.nextIndex(), 33);
        // every historical root, and the empty root, stays valid forever
        for (uint256 i; i < roots.length; ++i) {
            assertTrue(t.isKnownRoot(roots[i]));
        }
        assertTrue(t.isKnownRoot(vm.parseJsonBytes32(merkleJson, ".emptyRoot")));
        console.log("root after 33 single inserts:");
        console.logBytes32(t.currentRoot());
    }

    function test_pairInsert_sameRootsAsTs() public {
        TreeHarness t = new TreeHarness(20);
        bytes32[] memory leaves = _b(merkleJson, ".leaves");
        bytes32[] memory pairRoots = _b(merkleJson, ".rootsAfterPairInsert");
        bytes32[] memory singleRoots = _b(merkleJson, ".rootsAfterSingleInsert");
        for (uint256 i; i < 32; i += 2) {
            assertEq(t.insertPair(leaves[i], leaves[i + 1]), i);
            assertEq(t.currentRoot(), pairRoots[i / 2]);
            assertEq(t.currentRoot(), singleRoots[i + 1]);
        }
        console.log("root after 16 pair inserts:");
        console.logBytes32(t.currentRoot());
    }

    function test_proofVectors_recomputeToRoot() public view {
        for (uint256 k; k < 3; ++k) {
            string memory p = string.concat(".proofs[", vm.toString(k), "]");
            bytes32 cur = vm.parseJsonBytes32(merkleJson, string.concat(p, ".leaf"));
            bytes32[] memory els = _b(merkleJson, string.concat(p, ".pathElements"));
            uint256[] memory idx = vm.parseJsonUintArray(merkleJson, string.concat(p, ".pathIndices"));
            for (uint256 i; i < els.length; ++i) {
                cur = idx[i] == 0
                    ? bytes32(PoseidonT3.hash([uint256(cur), uint256(els[i])]))
                    : bytes32(PoseidonT3.hash([uint256(els[i]), uint256(cur)]));
            }
            assertEq(cur, vm.parseJsonBytes32(merkleJson, string.concat(p, ".root")));
        }
    }

    function test_smallTree_fillsThenReverts() public {
        TreeHarness t = new TreeHarness(3);
        bytes32[] memory leaves = _b(merkleJson, ".leaves");
        bytes32[] memory roots = _b(merkleJson, ".smallTree.rootsAfterSingleInsert");
        assertEq(t.currentRoot(), vm.parseJsonBytes32(merkleJson, ".smallTree.emptyRoot"));
        for (uint256 i; i < 8; ++i) {
            t.insert(leaves[i]);
            assertEq(t.currentRoot(), roots[i]);
        }
        vm.expectRevert(IncrementalMerkleTree.TreeFull.selector);
        t.insert(leaves[8]);
    }

    function test_pairInsert_fullReverts() public {
        TreeHarness t = new TreeHarness(1);
        t.insertPair(bytes32(uint256(1)), bytes32(uint256(2)));
        vm.expectRevert(IncrementalMerkleTree.TreeFull.selector);
        t.insertPair(bytes32(uint256(3)), bytes32(uint256(4)));
    }

    function test_pairInsert_oddIndexReverts() public {
        TreeHarness t = new TreeHarness(4);
        t.insert(bytes32(uint256(1)));
        vm.expectRevert(IncrementalMerkleTree.PairMustStartAtEvenIndex.selector);
        t.insertPair(bytes32(uint256(2)), bytes32(uint256(3)));
    }

    function test_nonCanonicalLeafReverts() public {
        TreeHarness t = new TreeHarness(20);
        bytes32 root0 = t.currentRoot();
        vm.expectRevert(IncrementalMerkleTree.LeafNotInField.selector);
        t.insert(bytes32(R));
        vm.expectRevert(IncrementalMerkleTree.LeafNotInField.selector);
        t.insertPair(bytes32(uint256(1)), bytes32(R + 5));
        assertEq(t.currentRoot(), root0);
        assertEq(t.nextIndex(), 0);
    }

    function test_badDepthReverts() public {
        vm.expectRevert(IncrementalMerkleTree.BadDepth.selector);
        new TreeHarness(0);
        vm.expectRevert(IncrementalMerkleTree.BadDepth.selector);
        new TreeHarness(33);
    }

    /// Fuzz: pair insertion and two single insertions always agree, for any canonical leaves.
    function testFuzz_pairEqualsTwoSingles(uint256[6] memory raw) public {
        TreeHarness a = new TreeHarness(20);
        TreeHarness b = new TreeHarness(20);
        for (uint256 i; i < 6; i += 2) {
            bytes32 l = bytes32(raw[i] % R);
            bytes32 r = bytes32(raw[i + 1] % R);
            a.insert(l);
            a.insert(r);
            b.insertPair(l, r);
            assertEq(a.currentRoot(), b.currentRoot());
            assertTrue(b.isKnownRoot(a.currentRoot()));
        }
    }

    function test_gas_insertPair_depth27() public {
        TreeHarness t = new TreeHarness(27);
        assertEq(t.currentRoot(), MerkleZeros.zeros(27));
        t.insertPair(bytes32(uint256(1)), bytes32(uint256(2)));
        uint256 g = gasleft();
        t.insertPair(bytes32(uint256(3)), bytes32(uint256(4)));
        console.log("insertPair gas (2nd pair, depth 27, Ethereum schedule):", g - gasleft());
    }

    function test_gas_insertPair_depth20() public {
        TreeHarness t = new TreeHarness(20);
        t.insertPair(bytes32(uint256(1)), bytes32(uint256(2)));
        uint256 g = gasleft();
        t.insertPair(bytes32(uint256(3)), bytes32(uint256(4)));
        console.log("insertPair gas (2nd pair, depth 20, Ethereum schedule):", g - gasleft());
        g = gasleft();
        PoseidonT3.hash([uint256(3), uint256(4)]);
        console.log("one PoseidonT3.hash external call:", g - gasleft());
    }
}
