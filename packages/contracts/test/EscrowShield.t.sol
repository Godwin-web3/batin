// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {EscrowShield, EscrowShieldFactory, IBatinPoolShield} from "../src/EscrowShield.sol";

contract MockToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    function mint(address to, uint256 amt) external { balanceOf[to] += amt; }
    function approve(address spender, uint256 amt) external returns (bool) { allowance[msg.sender][spender] = amt; return true; }
    function transfer(address to, uint256 amt) external returns (bool) {
        require(balanceOf[msg.sender] >= amt, "bal");
        balanceOf[msg.sender] -= amt; balanceOf[to] += amt; return true;
    }
    function transferFrom(address from, address to, uint256 amt) external returns (bool) {
        require(balanceOf[from] >= amt && allowance[from][msg.sender] >= amt, "allow");
        allowance[from][msg.sender] -= amt; balanceOf[from] -= amt; balanceOf[to] += amt; return true;
    }
}

/// @dev Deterministic stand-in: real Poseidon5 is the circomlib contract.
contract MockPoseidon5 {
    function poseidon(uint256[5] calldata input) external pure returns (uint256) {
        return uint256(keccak256(abi.encode(input))) % (2 ** 253);
    }
}

contract MockPool {
    MockToken public token;
    uint256 public nextId;
    uint256 public leafFeeWei;
    mapping(uint256 => address) public depositor;
    mapping(uint256 => uint256) public amounts;
    mapping(uint256 => uint8) public states; // BatinPool.DepositState
    constructor(MockToken _token) { token = _token; }
    function setLeafFeeWei(uint256 v) external { leafFeeWei = v; }
    function depositState(uint256 id) external view returns (uint8) { return states[id]; }
    function approve(uint256 id) external { require(states[id] == 1, "not pending"); states[id] = 2; }
    function shield(IBatinPoolShield.Proof calldata, IBatinPoolShield.TxArgs calldata args, IBatinPoolShield.ExtData calldata)
        external payable returns (uint256 id)
    {
        require(msg.value == leafFeeWei, "leaf fee");
        uint256 amt = uint256(args.extAmount);
        require(token.transferFrom(msg.sender, address(this), amt), "pull");
        id = nextId++;
        depositor[id] = msg.sender;
        amounts[id] = amt;
        states[id] = 1;
    }
    function refund(uint256 id) external {
        require(msg.sender == depositor[id], "only depositor");
        require(states[id] == 1, "not pending");
        states[id] = 3;
        uint256 amt = amounts[id];
        amounts[id] = 0;
        require(token.transfer(msg.sender, amt), "refund");
    }
}

contract EscrowShieldTest is Test {
    uint256 constant TAG = 12345;
    uint256 constant OWNER = 777;
    uint256 constant BLINDING = 999;
    MockToken token;
    MockPoseidon5 poseidon;
    MockPool pool;
    EscrowShieldFactory factory;
    address sweeper = address(0xBEEF);
    address attacker = address(0xBAD);

    function setUp() public {
        token = new MockToken();
        poseidon = new MockPoseidon5();
        pool = new MockPool(token);
        factory = new EscrowShieldFactory(address(pool), address(token), address(poseidon), TAG);
    }

    function _args(uint256 net, uint256 ownerPub) internal view returns (IBatinPoolShield.TxArgs memory args) {
        uint256[5] memory input = [TAG, 2, net, ownerPub, BLINDING];
        args.commitments[0] = bytes32(poseidon.poseidon(input));
        args.extAmount = int256(net);
        args.publicAssetId = 2;
    }

    function _empty() internal pure returns (IBatinPoolShield.Proof memory proof, IBatinPoolShield.ExtData memory ext) {}

    function test_clientDerivedAddressMatchesDeploy() public {
        address predicted = factory.escrowAddress(OWNER, 0);
        address deployed = factory.deploy(OWNER, 0);
        assertEq(predicted, deployed);
        assertEq(factory.deploy(OWNER, 0), deployed); // idempotent
        assertTrue(factory.escrowAddress(OWNER, 1) != predicted); // rotation = new slot
    }

    function test_anyoneSweepsFeeHeldUntilApprovalNoteBoundToReceiver() public {
        address escrow = factory.deploy(OWNER, 0);
        token.mint(escrow, 10_000_000); // 10 USDC arrives before/without operator
        (IBatinPoolShield.Proof memory proof, IBatinPoolShield.ExtData memory ext) = _empty();
        IBatinPoolShield.TxArgs memory args = _args(9_900_000, OWNER);
        vm.prank(sweeper);
        uint256 id = EscrowShield(escrow).sweep(proof, args, ext, BLINDING, 100_000);
        assertEq(id, 0);
        assertEq(token.balanceOf(address(pool)), 9_900_000);
        // Fee is reserved in the escrow, NOT paid while the deposit is pending.
        assertEq(token.balanceOf(sweeper), 0);
        assertEq(token.balanceOf(escrow), 100_000);
        assertEq(EscrowShield(escrow).reservedFees(), 100_000);
        assertEq(EscrowShield(escrow).availableBalance(), 0);
        vm.expectRevert(EscrowShield.NotApproved.selector);
        EscrowShield(escrow).claimFee(id);
        // ASP approves: anyone can trigger, fee goes to the recorded sweeper.
        pool.approve(id);
        vm.prank(attacker);
        EscrowShield(escrow).claimFee(id);
        assertEq(token.balanceOf(sweeper), 100_000); // 1% fee to whoever swept
        assertEq(token.balanceOf(escrow), 0);
        assertEq(EscrowShield(escrow).reservedFees(), 0);
        vm.expectRevert(EscrowShield.UnknownDeposit.selector);
        EscrowShield(escrow).claimFee(id); // no double claim
    }

    function test_sweeperCannotRedirectToSelf() public {
        address escrow = factory.deploy(OWNER, 0);
        token.mint(escrow, 10_000_000);
        (IBatinPoolShield.Proof memory proof, IBatinPoolShield.ExtData memory ext) = _empty();
        // Attacker tries to shield into a note owned by a different ownerPub.
        IBatinPoolShield.TxArgs memory args = _args(9_900_000, 31337);
        vm.prank(attacker);
        vm.expectRevert(EscrowShield.CommitmentMismatch.selector);
        EscrowShield(escrow).sweep(proof, args, ext, BLINDING, 100_000);
        assertEq(token.balanceOf(escrow), 10_000_000); // untouched
    }

    function test_feeCapEnforced() public {
        address escrow = factory.deploy(OWNER, 0);
        token.mint(escrow, 10_000_000);
        (IBatinPoolShield.Proof memory proof, IBatinPoolShield.ExtData memory ext) = _empty();
        IBatinPoolShield.TxArgs memory args = _args(9_000_000, OWNER);
        vm.prank(attacker);
        vm.expectRevert(EscrowShield.FeeTooHigh.selector);
        EscrowShield(escrow).sweep(proof, args, ext, BLINDING, 1_000_000); // 10% > 2% cap
    }

    function test_refundTimelockedReturnsGrossToEscrowForResweep() public {
        address escrow = factory.deploy(OWNER, 0);
        token.mint(escrow, 10_000_000);
        (IBatinPoolShield.Proof memory proof, IBatinPoolShield.ExtData memory ext) = _empty();
        IBatinPoolShield.TxArgs memory args = _args(9_900_000, OWNER);
        vm.prank(sweeper);
        uint256 id = EscrowShield(escrow).sweep(proof, args, ext, BLINDING, 100_000);
        // Immediate refund (the drain loop's second half) is timelocked out.
        vm.expectRevert(
            abi.encodeWithSelector(EscrowShield.RefundTooEarly.selector, block.timestamp + 7 days)
        );
        EscrowShield(escrow).refund(id);
        vm.warp(block.timestamp + 7 days - 1);
        vm.expectRevert();
        EscrowShield(escrow).refund(id);
        // After the delay anyone may refund; gross returns (net from pool +
        // forfeited reserved fee), sweeper earns nothing.
        vm.warp(block.timestamp + 1);
        vm.prank(attacker);
        EscrowShield(escrow).refund(id);
        assertEq(token.balanceOf(escrow), 10_000_000);
        assertEq(token.balanceOf(sweeper), 0);
        assertEq(EscrowShield(escrow).reservedFees(), 0);
        assertEq(EscrowShield(escrow).availableBalance(), 10_000_000);
        vm.expectRevert(EscrowShield.UnknownDeposit.selector);
        EscrowShield(escrow).claimFee(id); // refunded: fee gone, not claimable
        // Re-sweep of the full gross works and can now be approved + paid.
        vm.prank(sweeper);
        uint256 id2 = EscrowShield(escrow).sweep(proof, args, ext, BLINDING, 100_000);
        pool.approve(id2);
        EscrowShield(escrow).claimFee(id2);
        assertEq(token.balanceOf(sweeper), 100_000);
        assertEq(token.balanceOf(address(pool)), 9_900_000);
    }

    function test_reservedFeeCannotBeReswept() public {
        address escrow = factory.deploy(OWNER, 0);
        token.mint(escrow, 10_000_000);
        (IBatinPoolShield.Proof memory proof, IBatinPoolShield.ExtData memory ext) = _empty();
        IBatinPoolShield.TxArgs memory args = _args(9_900_000, OWNER);
        IBatinPoolShield.TxArgs memory argsSmall = _args(100_000, OWNER);
        IBatinPoolShield.TxArgs memory args2 = _args(4_950_000, OWNER);
        vm.prank(sweeper);
        EscrowShield(escrow).sweep(proof, args, ext, BLINDING, 100_000);
        // Only the reserved 0.1 USDC remains; a second sweep spending it reverts.
        vm.prank(attacker);
        vm.expectRevert(EscrowShield.InsufficientBalance.selector);
        EscrowShield(escrow).sweep(proof, argsSmall, ext, BLINDING, 0);
        // A fresh deposit on top is sweepable, the reserve stays untouched.
        token.mint(escrow, 5_000_000);
        vm.prank(attacker);
        uint256 id2 = EscrowShield(escrow).sweep(proof, args2, ext, BLINDING, 50_000);
        assertEq(EscrowShield(escrow).reservedFees(), 150_000);
        pool.approve(id2);
        EscrowShield(escrow).claimFee(id2);
        assertEq(token.balanceOf(attacker), 50_000);
        assertEq(token.balanceOf(escrow), 100_000); // first fee still reserved
    }

    function test_sweepForwardsLeafFeeExactly() public {
        pool.setLeafFeeWei(1000);
        address escrow = factory.deploy(OWNER, 0);
        token.mint(escrow, 10_000_000);
        (IBatinPoolShield.Proof memory proof, IBatinPoolShield.ExtData memory ext) = _empty();
        IBatinPoolShield.TxArgs memory args = _args(9_900_000, OWNER);
        vm.deal(sweeper, 1 ether);
        vm.prank(sweeper);
        vm.expectRevert(EscrowShield.BadLeafFee.selector);
        EscrowShield(escrow).sweep(proof, args, ext, BLINDING, 100_000); // no leaf fee
        vm.prank(sweeper);
        vm.expectRevert(EscrowShield.BadLeafFee.selector);
        EscrowShield(escrow).sweep{value: 999}(proof, args, ext, BLINDING, 100_000);
        vm.prank(sweeper);
        EscrowShield(escrow).sweep{value: 1000}(proof, args, ext, BLINDING, 100_000);
        assertEq(address(pool).balance, 1000, "leaf fee forwarded to pool");
        assertEq(address(escrow).balance, 0, "escrow keeps no native");
    }

    function test_refundAfterApprovalRevertsFeeStillClaimable() public {
        address escrow = factory.deploy(OWNER, 0);
        token.mint(escrow, 10_000_000);
        (IBatinPoolShield.Proof memory proof, IBatinPoolShield.ExtData memory ext) = _empty();
        IBatinPoolShield.TxArgs memory args = _args(9_900_000, OWNER);
        vm.prank(sweeper);
        uint256 id = EscrowShield(escrow).sweep(proof, args, ext, BLINDING, 100_000);
        pool.approve(id);
        vm.warp(block.timestamp + 30 days);
        vm.expectRevert(); // pool: not pending
        EscrowShield(escrow).refund(id);
        EscrowShield(escrow).claimFee(id); // record survived the failed refund
        assertEq(token.balanceOf(sweeper), 100_000);
    }
}
