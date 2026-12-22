// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {Test} from "forge-std/Test.sol";
import {DeployMainnet} from "../script/DeployMainnet.s.sol";
import {Groth16Verifier} from "../src/JoinSplitVerifier.sol";
import {MockUSDC} from "../src/MockUSDC.sol";

/// Audit 2026-12-22 H10: DeployMainnet guards must be code, not comments.
/// These tests pin every beta boundary and manifest gate. Nothing here
/// broadcasts; run() itself is exercised only up to its pre-broadcast
/// simulation via the same internal checks (see _simulate in the script).
contract DeployMainnetGuardsTest is Test {
    DeployMainnet script;
    uint256 constant NOW = 1_800_000_000;

    function setUp() public {
        script = new DeployMainnet();
    }

    function _ok() internal pure returns (DeployMainnet.BetaParams memory) {
        return DeployMainnet.BetaParams({
            chainId: 8453,
            maxDeposit: 50e6,
            poolCap: 2_500e6,
            minDeposit: 1e6,
            leafFeeWei: 1e12,
            depositsCloseAt: NOW + 90 days,
            escrowMaxFeeAbs: 1e6
        });
    }

    function test_betaParamsHappyPathAndBoundaries() public view {
        script.validateBetaParams(_ok(), NOW);
        DeployMainnet.BetaParams memory p = _ok();
        p.depositsCloseAt = NOW + 80 days;
        script.validateBetaParams(p, NOW);
        p.depositsCloseAt = NOW + 100 days;
        script.validateBetaParams(p, NOW);
        p = _ok();
        p.chainId = 1329;
        p.leafFeeWei = 1e16; // Sei cap
        script.validateBetaParams(p, NOW);
    }

    function test_betaParamsRejectOutOfRange() public {
        DeployMainnet.BetaParams memory p;
        p = _ok(); p.poolCap = 2_500e6 + 1;
        vm.expectRevert(); script.validateBetaParams(p, NOW);
        p = _ok(); p.poolCap = 0;
        vm.expectRevert(); script.validateBetaParams(p, NOW);
        p = _ok(); p.maxDeposit = 50e6 + 1;
        vm.expectRevert(); script.validateBetaParams(p, NOW);
        p = _ok(); p.minDeposit = 999_999;
        vm.expectRevert(); script.validateBetaParams(p, NOW);
        p = _ok(); p.minDeposit = 1e6 + 1;
        vm.expectRevert(); script.validateBetaParams(p, NOW);
        p = _ok(); p.leafFeeWei = 0;
        vm.expectRevert(); script.validateBetaParams(p, NOW);
        p = _ok(); p.leafFeeWei = 2e12 + 1; // above Base cap
        vm.expectRevert(); script.validateBetaParams(p, NOW);
        p = _ok(); p.depositsCloseAt = NOW + 80 days - 1;
        vm.expectRevert(); script.validateBetaParams(p, NOW);
        p = _ok(); p.depositsCloseAt = NOW + 100 days + 1;
        vm.expectRevert(); script.validateBetaParams(p, NOW);
        p = _ok(); p.depositsCloseAt = 0; // no sunset is not a beta pool
        vm.expectRevert(); script.validateBetaParams(p, NOW);
        p = _ok(); p.escrowMaxFeeAbs = 1e6 + 1;
        vm.expectRevert(); script.validateBetaParams(p, NOW);
        p = _ok(); p.escrowMaxFeeAbs = 0;
        vm.expectRevert(); script.validateBetaParams(p, NOW);
        p = _ok(); p.chainId = 1; // unsupported chain has no leaf-fee cap
        vm.expectRevert(); script.validateBetaParams(p, NOW);
    }

    function test_derivedTagMatchesSdk() public view {
        uint256 expected = uint256(keccak256(bytes("sei-private-pay/v1/commitment")))
            % 21888242871839275222246405745257275088548364400416034343698204186575808495617;
        assertEq(script.derivedTagCommitment(), expected);
    }

    function _manifest(
        string memory status,
        string memory circuit,
        uint256 publicInputs,
        string memory freezeCommit,
        string memory lifecycleCommit,
        string memory codehash
    ) internal pure returns (string memory) {
        return string.concat(
            '{"status":"', status, '","circuit":"', circuit,
            '","publicInputs":', vm.toString(publicInputs),
            ',"freezeCommit":"', freezeCommit,
            '","lifecycle":{"commit":"', lifecycleCommit,
            '","shieldTx":"0xabc","exitTx":"0xdef"}',
            ',"verifier":{"runtimeCodehash":"', codehash, '"}}'
        );
    }

    function test_manifestGateAcceptsSignedCorrectManifest() public {
        Groth16Verifier v = new Groth16Verifier();
        string memory json = _manifest(
            "signed", "JoinSplit(27)", 12, "abc123", "abc123", vm.toString(address(v).codehash)
        );
        bytes32 pinned = script.checkManifest(json, "abc123");
        assertEq(pinned, address(v).codehash);
    }

    function test_manifestGateRejectsTemplateWrongDepthAndMismatch() public {
        string memory hash = vm.toString(bytes32(uint256(1)));
        // Unsigned template (the real file in docs/ceremony).
        string memory template = vm.readFile("../../docs/ceremony/manifest.template.json");
        vm.expectRevert();
        script.checkManifest(template, "be1be5d");
        // Wrong depth circuit.
        vm.expectRevert();
        script.checkManifest(_manifest("signed", "JoinSplit(20)", 12, "abc123", "abc123", hash), "abc123");
        // Wrong public input count (legacy 11-input verifier shape).
        vm.expectRevert();
        script.checkManifest(_manifest("signed", "JoinSplit(27)", 11, "abc123", "abc123", hash), "abc123");
        // Freeze commit mismatch.
        vm.expectRevert();
        script.checkManifest(_manifest("signed", "JoinSplit(27)", 12, "other", "other", hash), "abc123");
        // Lifecycle not run on freeze commit.
        vm.expectRevert();
        script.checkManifest(_manifest("signed", "JoinSplit(27)", 12, "abc123", "older", hash), "abc123");
        // Zero codehash pin.
        vm.expectRevert();
        script.checkManifest(
            _manifest("signed", "JoinSplit(27)", 12, "abc123", "abc123", vm.toString(bytes32(0))), "abc123"
        );
    }

    /// The verifier currently in src/ is the single-party testnet one; its
    /// codehash is whatever it is, but a manifest pinning anything else
    /// (e.g. the ceremony verifier) must not match it. This is the
    /// wrong-verifier refusal, at codehash level.
    function test_codehashPinDistinguishesVerifiers() public {
        Groth16Verifier v = new Groth16Verifier();
        assertTrue(address(v).codehash != bytes32(0));
        string memory json = _manifest(
            "signed", "JoinSplit(27)", 12, "abc123", "abc123",
            vm.toString(keccak256("some other verifier"))
        );
        bytes32 pinned = script.checkManifest(json, "abc123");
        assertTrue(pinned != address(v).codehash);
    }

    /// run() must refuse the unsigned template manifest before any
    /// broadcast, even on the right chain with the right token present.
    function test_runRefusesUnsignedManifest() public {
        vm.chainId(8453);
        MockUSDC mock = new MockUSDC();
        vm.etch(0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913, address(mock).code);
        vm.setEnv("CEREMONY_MANIFEST", "../../docs/ceremony/manifest.template.json");
        vm.setEnv("EXPECTED_FREEZE_COMMIT", "be1be5d");
        vm.expectRevert(bytes("ceremony manifest not signed"));
        script.run();
    }
}
