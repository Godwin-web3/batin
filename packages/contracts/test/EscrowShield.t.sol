// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {Test} from "forge-std/Test.sol";
import {EscrowShield, EscrowShieldFactory, IBatinPoolShield, IPoseidon5} from "../src/EscrowShield.sol";
import {Poseidon5Fixture} from "./Poseidon5Fixture.sol";
import {BabyJubJub} from "../src/BabyJubJub.sol";

contract MockToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    function mint(address to, uint256 amt) external { balanceOf[to] += amt; }
    function approve(address s, uint256 amt) external returns (bool) { allowance[msg.sender][s] = amt; return true; }
    function transfer(address to, uint256 amt) external returns (bool) {
        require(balanceOf[msg.sender] >= amt, "bal"); balanceOf[msg.sender] -= amt; balanceOf[to] += amt; return true;
    }
    function transferFrom(address from, address to, uint256 amt) external returns (bool) {
        require(balanceOf[from] >= amt && allowance[from][msg.sender] >= amt, "allow");
        allowance[from][msg.sender] -= amt; balanceOf[from] -= amt; balanceOf[to] += amt; return true;
    }
}
/// @notice Wrong-bytecode Poseidon stand-in, kept only for pin-rejection
///         tests (Poseidon5Pin.t.sol). Real flows use Poseidon5Fixture:
///         the factory constructor rejects anything but pinned circomlib.
contract MockPoseidon5 {
    function poseidon(uint256[5] calldata input) external pure returns (uint256) {
        return uint256(keccak256(abi.encode(input))) % (2 ** 253);
    }
}
contract MockPool {
    MockToken public token; uint256 public leafFeeWei; uint256 public depositsCloseAt;
    uint256 public backing; uint256 public cap = type(uint256).max; uint256 public minDeposit;
    constructor(MockToken t) { token = t; }
    function assetToken(uint256) external view returns (address) { return address(token); }
    function assetConfig(uint256 id) external view returns (uint256, address, uint256, uint256, uint256) {
        return (id, address(token), 500e6, cap, minDeposit);
    }
    function setLeafFeeWei(uint256 v) external { leafFeeWei = v; }
    function setCloseAt(uint256 v) external { depositsCloseAt = v; }
    function setCap(uint256 v) external { cap = v; }
    function setMinDeposit(uint256 v) external { minDeposit = v; }
    function setBacking(uint256 v) external { backing = v; }
    function backingTotal(uint256) external view returns (uint256) { return backing; }
    function shield(IBatinPoolShield.Proof calldata, IBatinPoolShield.TxArgs calldata args, IBatinPoolShield.ExtData calldata)
        external payable returns (uint256)
    {
        require(msg.value == leafFeeWei, "leaf fee");
        require(token.transferFrom(msg.sender, address(this), uint256(args.extAmount)), "pull");
        backing += uint256(args.extAmount);
        return 0;
    }
}

contract EscrowShieldTest is Test {
    uint256 TAG; uint256 constant OWNER = 777; uint256 constant BLINDING = 999;
    uint256 constant VIEW_SK = 7;
    MockToken token; IPoseidon5 poseidon; MockPool pool; EscrowShieldFactory factory;
    uint256 viewX; uint256 viewY;
    address sweeper = address(0xBEEF); address attacker = address(0xBAD);
    function setUp() public {
        token = new MockToken(); poseidon = IPoseidon5(Poseidon5Fixture.deploy()); pool = new MockPool(token);
        factory = new EscrowShieldFactory(address(pool), 2, address(token), 1_000_000, address(poseidon));
        TAG = factory.tagCommitment(); // factory derives the tag; tests must use the real one
        (uint256 bx, uint256 by) = BabyJubJub.base();
        (viewX, viewY) = BabyJubJub.mul(bx, by, VIEW_SK);
    }
    function _deploy() internal returns (address) { return factory.deploy(OWNER, viewX, viewY, 0); }
    function _args(uint256 net, uint256 ownerPub) internal view returns (IBatinPoolShield.TxArgs memory args) {
        uint256[5] memory input = [TAG, 2, net, ownerPub, BLINDING];
        args.commitments[0] = bytes32(poseidon.poseidon(input));
        args.extAmount = int256(net); args.publicAssetId = 2; args.outputCount = 1;
    }
    function test_addressMatchesDeploy() public {
        address predicted = factory.escrowAddress(OWNER, viewX, viewY, 0);
        assertEq(_deploy(), predicted);
        assertEq(_deploy(), predicted);
        assertTrue(factory.escrowAddress(OWNER, viewX, viewY, 1) != predicted);
    }
    function test_sweepPaysFeeInstantlyNoteBound() public {
        address escrow = _deploy(); token.mint(escrow, 10_000_000);
        IBatinPoolShield.Proof memory proof; IBatinPoolShield.ExtData memory ext;
        IBatinPoolShield.TxArgs memory a = _args(9_900_000, OWNER);
        vm.prank(sweeper);
        EscrowShield(escrow).sweep(proof, a, ext, BLINDING, 100_000);
        assertEq(token.balanceOf(address(pool)), 9_900_000);
        assertEq(token.balanceOf(sweeper), 100_000);
        assertEq(token.balanceOf(escrow), 0);
    }
    function test_cannotRedirect() public {
        address escrow = _deploy(); token.mint(escrow, 10_000_000);
        IBatinPoolShield.Proof memory proof; IBatinPoolShield.ExtData memory ext;
        IBatinPoolShield.TxArgs memory a = _args(9_900_000, 31337);
        vm.prank(attacker); vm.expectRevert(EscrowShield.CommitmentMismatch.selector);
        EscrowShield(escrow).sweep(proof, a, ext, BLINDING, 100_000);
    }
    function test_feeCap() public {
        address escrow = _deploy(); token.mint(escrow, 10_000_000);
        IBatinPoolShield.Proof memory proof; IBatinPoolShield.ExtData memory ext;
        IBatinPoolShield.TxArgs memory a = _args(9_000_000, OWNER);
        vm.prank(attacker); vm.expectRevert(EscrowShield.FeeTooHigh.selector);
        EscrowShield(escrow).sweep(proof, a, ext, BLINDING, 1_000_000);
    }
    // Dave #6: splitting one balance into many sweeps must not multiply the
    // absolute fee cap -- cumulative fees per rolling 24h window <= maxFeeAbs.
    function test_splitSweepCannotMultiplyFeeCap() public {
        address escrow = _deploy(); token.mint(escrow, 1_000_000_000); // $1000
        IBatinPoolShield.Proof memory proof; IBatinPoolShield.ExtData memory ext;
        IBatinPoolShield.TxArgs memory a49 = _args(49_000_000, OWNER);
        IBatinPoolShield.TxArgs memory a50 = _args(50_000_000, OWNER);
        // First split: $49 net + $1 fee (2% of $50 gross, at abs cap).
        vm.prank(attacker);
        EscrowShield(escrow).sweep(proof, a49, ext, BLINDING, 1_000_000);
        assertEq(token.balanceOf(attacker), 1_000_000);
        // Second split in same window: any further fee reverts...
        vm.prank(attacker); vm.expectRevert(EscrowShield.FeeTooHigh.selector);
        EscrowShield(escrow).sweep(proof, a49, ext, BLINDING, 1);
        // ...but a fee-free sweep still works (funds never stall)...
        EscrowShield(escrow).sweep(proof, a50, ext, BLINDING, 0);
        // ...and paid sweeping resumes after the window.
        vm.warp(block.timestamp + 1 days);
        vm.prank(attacker);
        EscrowShield(escrow).sweep(proof, a49, ext, BLINDING, 1_000_000);
        assertEq(token.balanceOf(attacker), 2_000_000); // $1/day max, not 2% of $1000
    }
    // Dave #11: garbage ciphertext still sweeps, but Swept re-emits the public
    // blinding so the receiver scanner reconstructs the note without it.
    function test_garbageCiphertextNoteRecoverableFromSwept() public {
        address escrow = _deploy(); token.mint(escrow, 10_000_000);
        IBatinPoolShield.Proof memory proof; IBatinPoolShield.ExtData memory ext;
        ext.encryptedOutput0 = new bytes(113); // garbage
        ext.encryptedOutput1 = new bytes(113);
        IBatinPoolShield.TxArgs memory a = _args(9_900_000, OWNER);
        vm.expectEmit(true, false, false, true, escrow);
        emit EscrowShield.Swept(sweeper, 9_900_000, 100_000, 0, BLINDING);
        vm.prank(sweeper);
        EscrowShield(escrow).sweep(proof, a, ext, BLINDING, 100_000);
        // Reconstruction inputs (assetId, net, ownerPub, blinding) recompute the leaf.
        uint256[5] memory input = [TAG, 2, 9_900_000, OWNER, BLINDING];
        assertEq(uint256(a.commitments[0]), poseidon.poseidon(input));
    }
    function test_sweepRejectsTwoOutputs() public {
        address escrow = _deploy(); token.mint(escrow, 10_000_000);
        IBatinPoolShield.Proof memory proof; IBatinPoolShield.ExtData memory ext;
        IBatinPoolShield.TxArgs memory a = _args(9_900_000, OWNER); a.outputCount = 2;
        vm.expectRevert(EscrowShield.BadSweep.selector);
        EscrowShield(escrow).sweep(proof, a, ext, BLINDING, 100_000);
    }
    // Dave #5: escape also opens when the asset pool cap is full (not only sunset).
    function test_escapeWhenCapFull() public {
        address escrow = _deploy(); token.mint(escrow, 10_000_000);
        pool.setCap(5_000_000); pool.setBacking(5_000_000);
        address to = address(0xCAFE);
        (uint256 rx, uint256 ry, uint256 s) = _escapeSig(escrow, to, 0);
        EscrowShield(escrow).escape(to, rx, ry, s);
        assertEq(token.balanceOf(to), 10_000_000);
    }
    // Audit 2026-12-22 escrow trap: escape must open when cap headroom is
    // below one minimum shield, even though backing < cap and sunset is
    // far away -- otherwise the balance can never be swept or recovered.
    function test_escapeWhenHeadroomBelowMinDeposit() public {
        address escrow = _deploy(); token.mint(escrow, 10_000_000);
        pool.setMinDeposit(1_000_000); // $1 min
        pool.setCap(5_000_000); pool.setBacking(4_500_000); // headroom $0.50 < min
        assertTrue(EscrowShield(escrow).escapeOpen());
        address to = address(0xCAFE);
        (uint256 rx, uint256 ry, uint256 s) = _escapeSig(escrow, to, 0);
        EscrowShield(escrow).escape(to, rx, ry, s);
        assertEq(token.balanceOf(to), 10_000_000);
    }
    // Dust below minDeposit can never be swept (pool rejects < min), so
    // escape opens for it at any time; at/above min with headroom it stays shut.
    function test_escapeWhenBalanceBelowMinDeposit() public {
        address escrow = _deploy(); token.mint(escrow, 500_000); // $0.50 dust
        pool.setMinDeposit(1_000_000);
        pool.setCap(2_500_000_000); pool.setBacking(0);
        assertTrue(EscrowShield(escrow).escapeOpen());
        address to = address(0xCAFE);
        (uint256 rx, uint256 ry, uint256 s) = _escapeSig(escrow, to, 0);
        EscrowShield(escrow).escape(to, rx, ry, s);
        assertEq(token.balanceOf(to), 500_000);
        // Refill at/above min: escape closes again (sweep is the path).
        token.mint(escrow, 1_000_000);
        assertFalse(EscrowShield(escrow).escapeOpen());
        (uint256 rx2, uint256 ry2, uint256 s2) = _escapeSig(escrow, to, 1);
        vm.expectRevert(EscrowShield.PoolStillOpen.selector);
        EscrowShield(escrow).escape(to, rx2, ry2, s2);
    }
    // Headroom exactly == min still fits a minimum shield: escape stays shut.
    // minDeposit == 0 (legacy pools) keeps the old sunset/cap-only rule.
    function test_escapeStaysShutWhenMinShieldFits_andMinZeroLegacy() public {
        address escrow = _deploy(); token.mint(escrow, 10_000_000);
        pool.setMinDeposit(1_000_000);
        pool.setCap(5_000_000); pool.setBacking(4_000_000); // headroom == min
        assertFalse(EscrowShield(escrow).escapeOpen());
        pool.setMinDeposit(0); pool.setBacking(4_999_999); // headroom 1 wei, no min
        assertFalse(EscrowShield(escrow).escapeOpen());
    }
    // Factory derives the tag; it must equal the SDK derivation exactly.
    function test_factoryDerivesTagCommitment() public view {
        uint256 expected = uint256(keccak256(bytes("sei-private-pay/v1/commitment")))
            % 21888242871839275222246405745257275088548364400416034343698204186575808495617;
        assertEq(factory.tagCommitment(), expected);
        assertTrue(expected != 0);
    }
    function test_leafFeeForwarded() public {
        pool.setLeafFeeWei(1000);
        address escrow = _deploy(); token.mint(escrow, 10_000_000);
        IBatinPoolShield.Proof memory proof; IBatinPoolShield.ExtData memory ext;
        IBatinPoolShield.TxArgs memory a = _args(9_900_000, OWNER);
        vm.deal(sweeper, 1 ether); vm.prank(sweeper);
        vm.expectRevert(EscrowShield.BadLeafFee.selector);
        EscrowShield(escrow).sweep(proof, a, ext, BLINDING, 100_000);
        vm.prank(sweeper);
        EscrowShield(escrow).sweep{value: 1000}(proof, a, ext, BLINDING, 100_000);
        assertEq(address(pool).balance, 1000);
    }
    function _escapeSig(address escrow, address to, uint256 nonce)
        internal view returns (uint256 rx, uint256 ry, uint256 s)
    {
        uint256 k = 424242;
        (uint256 bx, uint256 by) = BabyJubJub.base();
        (rx, ry) = BabyJubJub.mul(bx, by, k);
        uint256 e = uint256(keccak256(abi.encodePacked(
            "batin-escrow-escape-v1", block.chainid, escrow, to, nonce, rx, ry))) % BabyJubJub.L;
        if (e == 0) e = 1;
        s = addmod(k, mulmod(e, VIEW_SK, BabyJubJub.L), BabyJubJub.L);
    }
    function test_escapeOnlyAfterSunset_signedByViewKey() public {
        address escrow = _deploy(); token.mint(escrow, 10_000_000);
        address to = address(0xCAFE);
        (uint256 rx, uint256 ry, uint256 s) = _escapeSig(escrow, to, 0);
        vm.expectRevert(EscrowShield.PoolStillOpen.selector);
        EscrowShield(escrow).escape(to, rx, ry, s);
        pool.setCloseAt(block.timestamp); // sunset reached
        EscrowShield(escrow).escape(to, rx, ry, s);
        assertEq(token.balanceOf(to), 10_000_000);
        assertEq(token.balanceOf(escrow), 0);
        // Replay: nonce moved, same signature no longer valid for new funds.
        token.mint(escrow, 5_000_000);
        vm.expectRevert(EscrowShield.BadSignature.selector);
        EscrowShield(escrow).escape(to, rx, ry, s);
    }
}
