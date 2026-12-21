// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {Test, console} from "forge-std/Test.sol";
import {Groth16Verifier} from "../src/JoinSplitVerifier.sol";

/// @notice Gate 3: the snarkjs-exported verifier accepts the TS-generated proofs, rejects tampering,
///         and the TypeScript extDataHash equals the Solidity abi.encode definition (Spec v2.1 section 6).
contract JoinSplitVerifierTest is Test {
    uint256 constant R = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    Groth16Verifier verifier;
    string json;

    struct P {
        uint256[2] a;
        uint256[2][2] b;
        uint256[2] c;
        uint256[12] pub;
    }

    function setUp() public {
        verifier = new Groth16Verifier();
        json = vm.readFile("../../test-vectors/joinsplit-proofs.json");
    }

    function _k(uint256 i, string memory f) internal pure returns (string memory) {
        return string.concat(".cases[", vm.toString(i), "].", f);
    }

    function _load(uint256 i) internal view returns (P memory p) {
        bytes32[] memory a = vm.parseJsonBytes32Array(json, _k(i, "a"));
        bytes32[] memory b0 = vm.parseJsonBytes32Array(json, _k(i, "b[0]"));
        bytes32[] memory b1 = vm.parseJsonBytes32Array(json, _k(i, "b[1]"));
        bytes32[] memory c = vm.parseJsonBytes32Array(json, _k(i, "c"));
        bytes32[] memory pub = vm.parseJsonBytes32Array(json, _k(i, "publicSignals"));
        require(pub.length == 12, "12 public inputs");
        p.a = [uint256(a[0]), uint256(a[1])];
        p.b = [[uint256(b0[0]), uint256(b0[1])], [uint256(b1[0]), uint256(b1[1])]];
        p.c = [uint256(c[0]), uint256(c[1])];
        for (uint256 j; j < 12; ++j) {
            p.pub[j] = uint256(pub[j]);
        }
    }

    function test_allLifecycleProofsVerify_andReportGas() public {
        for (uint256 i; i < 5; ++i) {
            P memory p = _load(i);
            uint256 g = gasleft();
            bool ok = verifier.verifyProof(p.a, p.b, p.c, p.pub);
            uint256 used = g - gasleft();
            assertTrue(ok, vm.parseJsonString(json, _k(i, "name")));
            console.log(vm.parseJsonString(json, _k(i, "name")), "verifyProof gas:", used);
        }
    }

    function test_eachTamperedPublicInputIsRejected() public view {
        for (uint256 i; i < 5; ++i) {
            P memory p = _load(i);
            for (uint256 j; j < 12; ++j) {
                uint256[12] memory bad = p.pub;
                bad[j] = (bad[j] + 1) % R;
                assertFalse(verifier.verifyProof(p.a, p.b, p.c, bad));
            }
        }
    }

    function test_nonCanonicalPublicInputRejected() public view {
        P memory p = _load(1);
        uint256[12] memory bad = p.pub;
        bad[10] = bad[10] + R; // same value mod r, but non-canonical: must not verify
        assertFalse(verifier.verifyProof(p.a, p.b, p.c, bad));
    }

    function test_proofFromOneCaseFailsForAnother() public view {
        P memory p0 = _load(0);
        P memory p1 = _load(1);
        assertFalse(verifier.verifyProof(p0.a, p0.b, p0.c, p1.pub));
    }

    function test_extDataHash_TsEqualsSolidity() public view {
        for (uint256 i; i < 5; ++i) {
            address recipient = vm.parseJsonAddress(json, _k(i, "extData.recipient"));
            address relayer = vm.parseJsonAddress(json, _k(i, "extData.relayer"));
            bytes memory e0 = vm.parseJsonBytes(json, _k(i, "extData.encryptedOutput0"));
            bytes memory e1 = vm.parseJsonBytes(json, _k(i, "extData.encryptedOutput1"));
            assertEq(e0.length, 113);
            assertEq(e1.length, 113);
            uint256 h = uint256(keccak256(abi.encode(recipient, relayer, e0, e1))) % R;
            assertEq(h, _load(i).pub[10]);
        }
    }

    function test_contextInputs_matchSpec() public view {
        for (uint256 i; i < 5; ++i) {
            P memory p = _load(i);
            assertEq(p.pub[8], 1328, "chainId");
            assertEq(p.pub[9], uint256(uint160(0x5e15E15e15E15E15e15E15E15E15e15E15E15E15)), "pool");
        }
        // transfer and claim expose no asset, no fee, no extAmount
        for (uint256 i = 1; i < 3; ++i) {
            P memory p = _load(i);
            assertEq(p.pub[5], 0);
            assertEq(p.pub[6], 0);
            assertEq(p.pub[7], 0);
        }
        // unshield: extAmount field-encoded negative, USDC exposed, one change leaf
        P memory u = _load(3);
        assertEq(u.pub[5], R - 2_500_000);
        assertEq(u.pub[6], 500_000);
        assertEq(u.pub[7], 2);
        // outputCount per lifecycle case: shield 1, transfer 2, claim 1, unshield 1, exit 0
        uint256[5] memory counts = [uint256(1), 2, 1, 1, 0];
        for (uint256 i; i < 5; ++i) {
            assertEq(_load(i).pub[11], counts[i], "outputCount");
        }
        // exit: no leaves, amount + fee == spent note
        P memory x = _load(4);
        assertEq(x.pub[5], R - 900_000);
        assertEq(x.pub[6], 100_000);
    }
}
