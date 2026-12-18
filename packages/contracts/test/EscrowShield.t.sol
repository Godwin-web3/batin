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
    mapping(uint256 => address) public depositor;
    mapping(uint256 => uint256) public amounts;
    constructor(MockToken _token) { token = _token; }
    function shield(IBatinPoolShield.Proof calldata, IBatinPoolShield.TxArgs calldata args, IBatinPoolShield.ExtData calldata)
        external payable returns (uint256 id)
    {
        uint256 amt = uint256(args.extAmount);
        require(token.transferFrom(msg.sender, address(this), amt), "pull");
        id = nextId++;
        depositor[id] = msg.sender;
        amounts[id] = amt;
    }
    function refund(uint256 id) external {
        require(msg.sender == depositor[id], "only depositor");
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

    function test_anyoneSweepsFeePaidNoteBoundToReceiver() public {
        address escrow = factory.deploy(OWNER, 0);
        token.mint(escrow, 10_000_000); // 10 USDC arrives before/without operator
        (IBatinPoolShield.Proof memory proof, IBatinPoolShield.ExtData memory ext) = _empty();
        IBatinPoolShield.TxArgs memory args = _args(9_900_000, OWNER);
        vm.prank(sweeper);
        uint256 id = EscrowShield(escrow).sweep(proof, args, ext, BLINDING, 100_000);
        assertEq(id, 0);
        assertEq(token.balanceOf(address(pool)), 9_900_000);
        assertEq(token.balanceOf(sweeper), 100_000); // 1% fee to whoever swept
        assertEq(token.balanceOf(escrow), 0);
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

    function test_refundReturnsToEscrowForResweep() public {
        address escrow = factory.deploy(OWNER, 0);
        token.mint(escrow, 10_000_000);
        (IBatinPoolShield.Proof memory proof, IBatinPoolShield.ExtData memory ext) = _empty();
        IBatinPoolShield.TxArgs memory args = _args(10_000_000, OWNER);
        vm.prank(sweeper);
        uint256 id = EscrowShield(escrow).sweep(proof, args, ext, BLINDING, 0);
        EscrowShield(escrow).refund(id); // anyone; ASP never approved
        assertEq(token.balanceOf(escrow), 10_000_000);
    }
}
