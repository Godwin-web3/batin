// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CctpShieldWrapper, IBatinPoolShield} from "../src/CctpShieldWrapper.sol";
import {BatinPool} from "../src/BatinPool.sol";
import {MockUSDC} from "./mocks/Mocks.sol";

/// @dev Stands in for MessageTransmitterV2: mints a configurable amount to the caller
///      (the wrapper is mintRecipient in the real flow) or reverts like a bad attestation.
contract MockMessageTransmitter {
    MockUSDC public usdc;
    uint256 public mintAmount;
    bool public revertNext;
    uint256 public calls;

    constructor(MockUSDC _usdc) {
        usdc = _usdc;
    }

    function assetToken(uint256 assetId) external view returns (address) {
        return assetId == 2 ? address(usdc) : address(0);
    }

    function setMint(uint256 amt) external {
        mintAmount = amt;
    }

    function setRevert(bool v) external {
        revertNext = v;
    }

    function receiveMessage(bytes calldata, bytes calldata) external returns (bool) {
        calls++;
        require(!revertNext, "bad attestation");
        if (mintAmount > 0) usdc.mint(msg.sender, mintAmount);
        return true;
    }
}

/// @dev Stands in for BatinPool.shield: pulls the USDC, records the call, can revert,
///      and can try to re-enter the wrapper.
contract MockShieldPool {
    MockUSDC public usdc;
    bool public revertNext;
    bool public reenter;
    CctpShieldWrapper public wrapper;
    uint256 public nextId = 7;
    uint256 public lastAmount;
    bytes32 public lastC0;
    uint256 public leafFeeWei;
    uint256 public lastLeafFeePaid;

    function setLeafFeeWei(uint256 v) external {
        leafFeeWei = v;
    }

    constructor(MockUSDC _usdc) {
        usdc = _usdc;
    }

    function assetToken(uint256 assetId) external view returns (address) {
        return assetId == 2 ? address(usdc) : address(0);
    }

    function setRevert(bool v) external {
        revertNext = v;
    }

    function setReenter(CctpShieldWrapper w) external {
        reenter = true;
        wrapper = w;
    }

    function shield(
        IBatinPoolShield.Proof calldata,
        IBatinPoolShield.TxArgs calldata args,
        IBatinPoolShield.ExtData calldata
    ) external payable returns (uint256) {
        require(!revertNext, "pool says no");
        require(msg.value == leafFeeWei, "leaf fee");
        lastLeafFeePaid = msg.value;
        if (reenter) {
            // Must hit the wrapper's reentrancy guard; swallow so the shield can proceed.
            try wrapper.execute(new bytes(400), "") {} catch {}
        }
        lastAmount = uint256(args.extAmount);
        lastC0 = args.commitments[0];
        require(usdc.transferFrom(msg.sender, address(this), lastAmount), "pull failed");
        return nextId++;
    }
}

contract CctpShieldWrapperTest is Test {
    uint256 constant AMOUNT = 2_950_000; // 2.95 USDC

    MockUSDC usdc;
    MockMessageTransmitter transmitter;
    MockShieldPool pool;
    CctpShieldWrapper wrapper;
    address owner = makeAddr("solver");
    address anyone = makeAddr("anyone");

    event Shielded(uint256 indexed depositId, uint256 amount, bytes32 commitment0, bytes32 commitment1);
    event ShieldSkipped(uint256 minted, int256 shieldAmount, bytes32 reason);
    event ShieldFailed(uint256 amount, bytes errorData);
    event MintedZero(int256 shieldAmount);
    event Rescued(address indexed token, address indexed to, uint256 amount);

    function setUp() public {
        usdc = new MockUSDC();
        transmitter = new MockMessageTransmitter(usdc);
        pool = new MockShieldPool(usdc);
        uint32[] memory sources = new uint32[](2);
        sources[0] = 16; // Sei Atlantic-2
        sources[1] = 27; // Stellar testnet
        wrapper = new CctpShieldWrapper(address(transmitter), address(usdc), address(pool), owner, sources, 6, "testnet unaudited");
        transmitter.setMint(AMOUNT);
    }

    // ------------------------------------------------------------- helpers

    function _frame(string memory name, bytes memory payload) internal pure returns (bytes memory) {
        bytes memory n = bytes(name);
        bytes memory header = new bytes(32);
        for (uint256 i = 0; i < n.length; i++) header[i] = n[i];
        header[27] = 0x01; // version 1 (uint32 BE at 24..27)
        uint32 len = uint32(payload.length);
        header[28] = bytes1(uint8(len >> 24));
        header[29] = bytes1(uint8(len >> 16));
        header[30] = bytes1(uint8(len >> 8));
        header[31] = bytes1(uint8(len));
        return abi.encodePacked(header, payload);
    }

    function _shieldPayload(uint256 amount) internal pure returns (bytes memory) {
        IBatinPoolShield.Proof memory proof;
        proof.a = [uint256(1), 2];
        proof.b = [[uint256(3), 4], [uint256(5), 6]];
        proof.c = [uint256(7), 8];
        IBatinPoolShield.TxArgs memory args;
        args.root = bytes32(uint256(0xaa));
        args.nullifiers = [bytes32(uint256(0xbb)), bytes32(uint256(0xcc))];
        args.commitments = [bytes32(uint256(0xdd)), bytes32(uint256(0xee))];
        args.extAmount = int256(amount);
        args.fee = 0;
        args.publicAssetId = 2;
        IBatinPoolShield.ExtData memory ext;
        ext.encryptedOutput0 = new bytes(113);
        ext.encryptedOutput1 = new bytes(113);
        return abi.encode(proof, args, ext);
    }

    function _hookData(uint256 amount) internal pure returns (bytes memory) {
        return abi.encodePacked(_frame("cctp-forward", ""), _frame("batin-shield", _shieldPayload(amount)));
    }

    /// @dev Builds a CCTP V2 message: 148-byte header + 228-byte burn body + hookData.
    function _message(address caller, address recipient, uint256 amount, bytes memory hookData)
        internal
        pure
        returns (bytes memory)
    {
        bytes memory m = new bytes(148 + 228 + hookData.length);
        _put32(m, 0, 1); // version
        _put32(m, 4, 16); // sourceDomain (Sei)
        _put32(m, 8, 6); // destinationDomain (Base)
        _putAddr(m, 108, caller); // destinationCaller
        _put32(m, 148, 1); // burn message version
        _putAddr(m, 148 + 36, recipient); // mintRecipient
        _put256(m, 148 + 68, amount);
        for (uint256 i = 0; i < hookData.length; i++) m[148 + 228 + i] = hookData[i];
        return m;
    }

    function _put32(bytes memory m, uint256 off, uint32 v) internal pure {
        m[off] = bytes1(uint8(v >> 24));
        m[off + 1] = bytes1(uint8(v >> 16));
        m[off + 2] = bytes1(uint8(v >> 8));
        m[off + 3] = bytes1(uint8(v));
    }

    function _put256(bytes memory m, uint256 off, uint256 v) internal pure {
        for (uint256 i = 0; i < 32; i++) m[off + i] = bytes1(uint8(v >> (8 * (31 - i))));
    }

    function _putAddr(bytes memory m, uint256 off, address a) internal pure {
        _put256(m, off, uint256(uint160(a)));
    }

    function _goodMessage() internal view returns (bytes memory) {
        return _message(address(wrapper), address(wrapper), AMOUNT, _hookData(AMOUNT));
    }

    function _messageFromDomain(uint32 sourceDomain) internal view returns (bytes memory) {
        bytes memory m = _goodMessage();
        _put32(m, 4, sourceDomain);
        return m;
    }

    // ------------------------------------------------------------- happy path

    function test_execute_mintsAndShieldsExactAmount() public {
        vm.expectEmit(true, false, false, true, address(wrapper));
        emit Shielded(7, AMOUNT, bytes32(uint256(0xdd)), bytes32(uint256(0xee)));
        vm.prank(anyone); // attestation authorizes, not the caller
        assertTrue(wrapper.execute(_goodMessage(), "attestation"));
        assertEq(usdc.balanceOf(address(wrapper)), 0);
        assertEq(usdc.balanceOf(address(pool)), AMOUNT);
        assertEq(pool.lastAmount(), AMOUNT);
        assertEq(pool.lastC0(), bytes32(uint256(0xdd)));
        assertEq(usdc.allowance(address(wrapper), address(pool)), 0);
    }

    function test_execute_forwardsLeafFeeFromWrapperFloat() public {
        pool.setLeafFeeWei(1000);
        vm.deal(address(wrapper), 1000); // owner-funded native float
        vm.prank(anyone);
        assertTrue(wrapper.execute(_goodMessage(), "attestation"));
        assertEq(pool.lastLeafFeePaid(), 1000);
        assertEq(address(wrapper).balance, 0);
        assertEq(usdc.balanceOf(address(pool)), AMOUNT);
    }

    function test_execute_emptyLeafFeeFloatHoldsFundsForRescue() public {
        pool.setLeafFeeWei(1000); // wrapper has no native float
        vm.expectEmit(false, false, false, false, address(wrapper));
        emit ShieldFailed(AMOUNT, bytes(""));
        vm.prank(anyone);
        assertTrue(wrapper.execute(_goodMessage(), "attestation")); // never reverts post-mint
        assertEq(usdc.balanceOf(address(wrapper)), AMOUNT, "held for owner rescue");
        assertEq(usdc.allowance(address(wrapper), address(pool)), 0);
    }

    function test_shieldPayloadEncodingMatchesRealPoolTypes() public pure {
        // The wrapper's local struct mirrors must encode byte-identically to BatinPool's,
        // or abi.decode in execute would hand the pool garbage.
        BatinPool.Proof memory proof;
        proof.a = [uint256(1), 2];
        proof.b = [[uint256(3), 4], [uint256(5), 6]];
        proof.c = [uint256(7), 8];
        BatinPool.TxArgs memory args;
        args.root = bytes32(uint256(0xaa));
        args.nullifiers = [bytes32(uint256(0xbb)), bytes32(uint256(0xcc))];
        args.commitments = [bytes32(uint256(0xdd)), bytes32(uint256(0xee))];
        args.extAmount = int256(AMOUNT);
        args.publicAssetId = 2;
        BatinPool.ExtData memory ext;
        ext.encryptedOutput0 = new bytes(113);
        ext.encryptedOutput1 = new bytes(113);
        assertEq(keccak256(abi.encode(proof, args, ext)), keccak256(_shieldPayload(AMOUNT)));
        // And the shield selector the wrapper calls is the pool's shield selector.
        assertEq(
            IBatinPoolShield.shield.selector,
            bytes4(keccak256("shield((uint256[2],uint256[2][2],uint256[2]),(bytes32,bytes32[2],bytes32[2],int256,uint256,uint256,uint256),(address,address,bytes,bytes))"))
        );
    }

    // ------------------------------------------------------------- message checks

    function test_execute_rejectsWrongCallerRecipientDomain() public {
        bytes memory m = _message(anyone, address(wrapper), AMOUNT, _hookData(AMOUNT));
        vm.expectRevert(CctpShieldWrapper.WrongCaller.selector);
        wrapper.execute(m, "");

        m = _message(address(wrapper), anyone, AMOUNT, _hookData(AMOUNT));
        vm.expectRevert(CctpShieldWrapper.WrongRecipient.selector);
        wrapper.execute(m, "");

        m = _goodMessage();
        _put32(m, 4, 0); // source domain Ethereum, not in the allowlist
        vm.expectRevert(CctpShieldWrapper.WrongDomain.selector);
        wrapper.execute(m, "");
        assertEq(transmitter.calls(), 0); // nothing minted on any rejection
    }

    // ------------------------------------------------------------- multi-source allowlist

    function test_allowlistIsSeiAndStellar() public view {
        assertTrue(wrapper.allowedSourceDomain(16));
        assertTrue(wrapper.allowedSourceDomain(27));
        assertFalse(wrapper.allowedSourceDomain(0));
        assertFalse(wrapper.allowedSourceDomain(6)); // destination is never a source
        assertEq(wrapper.sourceDomainCount(), 2);
        assertEq(wrapper.sourceDomains(0), 16);
        assertEq(wrapper.sourceDomains(1), 27);
        assertEq(wrapper.destinationDomain(), 6, "testnet unaudited");
    }

    function test_execute_acceptsStellarSourceDomain27() public {
        vm.expectEmit(true, false, false, true, address(wrapper));
        emit Shielded(7, AMOUNT, bytes32(uint256(0xdd)), bytes32(uint256(0xee)));
        vm.prank(anyone); // self-relay: attestation authorizes, not the caller
        assertTrue(wrapper.execute(_messageFromDomain(27), "attestation"));
        assertEq(usdc.balanceOf(address(wrapper)), 0);
        assertEq(usdc.balanceOf(address(pool)), AMOUNT);
    }

    function test_execute_acceptsSeiSourceDomain16() public {
        assertTrue(wrapper.execute(_messageFromDomain(16), "attestation"));
        assertEq(usdc.balanceOf(address(pool)), AMOUNT);
    }

    function test_execute_rejectsUnknownSourceDomains() public {
        uint32[4] memory bad = [uint32(0), 6, 26, 999];
        for (uint256 i = 0; i < bad.length; i++) {
            vm.expectRevert(CctpShieldWrapper.WrongDomain.selector);
            wrapper.execute(_messageFromDomain(bad[i]), "");
        }
        // Wrong destination is rejected even from an allowed source.
        bytes memory m = _messageFromDomain(27);
        _put32(m, 8, 16);
        vm.expectRevert(CctpShieldWrapper.WrongDomain.selector);
        wrapper.execute(m, "");
        assertEq(transmitter.calls(), 0); // nothing minted on any rejection
        assertEq(usdc.balanceOf(address(pool)), 0);
    }

    function test_constructorRejectsBadAllowlists() public {
        uint32[] memory empty = new uint32[](0);
        vm.expectRevert(bytes("no source domains"));
        new CctpShieldWrapper(address(transmitter), address(usdc), address(pool), owner, empty, 6, "testnet unaudited");

        uint32[] memory dup = new uint32[](2);
        dup[0] = 16;
        dup[1] = 16;
        vm.expectRevert(bytes("duplicate source domain"));
        new CctpShieldWrapper(address(transmitter), address(usdc), address(pool), owner, dup, 6, "testnet unaudited");

        uint32[] memory selfSource = new uint32[](1);
        selfSource[0] = 6;
        vm.expectRevert(bytes("source == destination"));
        new CctpShieldWrapper(address(transmitter), address(usdc), address(pool), owner, selfSource, 6, "testnet unaudited");
    }

    function test_execute_replayRevertsAtTransmitter() public {
        // Replay protection is MessageTransmitterV2 consuming the nonce: the second
        // execute of the same message reverts inside receiveMessage, before any shield.
        assertTrue(wrapper.execute(_messageFromDomain(27), "attestation"));
        transmitter.setRevert(true); // nonce already used
        vm.expectRevert(bytes("bad attestation"));
        wrapper.execute(_messageFromDomain(27), "attestation");
        assertEq(usdc.balanceOf(address(pool)), AMOUNT); // shielded exactly once
        assertEq(usdc.balanceOf(address(wrapper)), 0);
    }

    function test_execute_badFramesMintAndHoldNeverStrandBurn() public {
        bytes memory hook = _frame("batin-shield", _shieldPayload(AMOUNT));
        assertTrue(wrapper.execute(_message(address(wrapper), address(wrapper), AMOUNT, hook), ""));
        assertEq(wrapper.heldUsdc(), AMOUNT);
        assertEq(usdc.balanceOf(address(wrapper)), AMOUNT);
    }
    function test_execute_shieldAmountNotEqualBurnMintsAndHolds() public {
        bytes memory m = _message(address(wrapper), address(wrapper), AMOUNT, _hookData(AMOUNT - 1));
        assertTrue(wrapper.execute(m, ""));
        assertEq(wrapper.heldUsdc(), AMOUNT);
    }

    function test_execute_badAttestationRevertsAndStaysRetryable() public {
        transmitter.setRevert(true);
        vm.expectRevert(bytes("bad attestation"));
        wrapper.execute(_goodMessage(), "junk");
        transmitter.setRevert(false);
        assertTrue(wrapper.execute(_goodMessage(), "good"));
        assertEq(usdc.balanceOf(address(pool)), AMOUNT);
    }

    // ------------------------------------------------------------- post-mint failures

    function test_execute_mintedMismatchHoldsFundsForRescue() public {
        transmitter.setMint(AMOUNT - 50_000); // e.g. a fee was deducted at mint
        vm.expectEmit(false, false, false, true, address(wrapper));
        emit ShieldSkipped(AMOUNT - 50_000, int256(AMOUNT), "minted!=shieldAmount");
        assertTrue(wrapper.execute(_goodMessage(), ""));
        assertEq(usdc.balanceOf(address(wrapper)), AMOUNT - 50_000);
        assertEq(usdc.balanceOf(address(pool)), 0);

        vm.prank(anyone);
        vm.expectRevert(CctpShieldWrapper.NotOwner.selector);
        wrapper.rescue(address(usdc), AMOUNT - 50_000);

        vm.expectEmit(true, true, false, true, address(wrapper));
        emit Rescued(address(usdc), owner, AMOUNT - 50_000);
        vm.prank(owner);
        wrapper.rescue(address(usdc), AMOUNT - 50_000);
        assertEq(usdc.balanceOf(owner), AMOUNT - 50_000);
        assertEq(usdc.balanceOf(address(wrapper)), 0);
    }

    function test_execute_shieldRevertHoldsFundsAndClearsAllowance() public {
        pool.setRevert(true);
        vm.expectEmit(false, false, false, false, address(wrapper));
        emit ShieldFailed(AMOUNT, "");
        assertTrue(wrapper.execute(_goodMessage(), ""));
        assertEq(usdc.balanceOf(address(wrapper)), AMOUNT);
        assertEq(usdc.allowance(address(wrapper), address(pool)), 0);
        vm.prank(owner);
        wrapper.rescue(address(usdc), AMOUNT);
        assertEq(usdc.balanceOf(owner), AMOUNT);
    }

    function test_execute_zeroMintIsNoOpSuccess() public {
        // Circle's quote-time simulation: receiveMessage succeeds but nothing mints.
        transmitter.setMint(0);
        vm.expectEmit(false, false, false, true, address(wrapper));
        emit MintedZero(int256(AMOUNT));
        assertTrue(wrapper.execute(_goodMessage(), ""));
        assertEq(usdc.balanceOf(address(pool)), 0);
    }

    function test_execute_reentrancyGuard() public {
        pool.setReenter(wrapper);
        assertTrue(wrapper.execute(_goodMessage(), ""));
        // Inner execute was blocked; the outer shield still landed exactly once.
        assertEq(transmitter.calls(), 1);
        assertEq(usdc.balanceOf(address(pool)), AMOUNT);
    }

    // Dave #3: with ASP gone there is no pending state -- a failed shield is
    // held (heldUsdc) and fully owner-rescuable; rescue cannot exceed held.
    function test_failedShieldHeldAndRescueCappedAtHeld() public {
        pool.setRevert(true);
        assertTrue(wrapper.execute(_goodMessage(), ""));
        assertEq(wrapper.heldUsdc(), AMOUNT);
        vm.prank(anyone);
        vm.expectRevert(CctpShieldWrapper.NotOwner.selector);
        wrapper.rescue(address(usdc), AMOUNT);
        vm.prank(owner);
        vm.expectRevert(CctpShieldWrapper.TransferFailed.selector);
        wrapper.rescue(address(usdc), AMOUNT + 1);
        vm.prank(owner);
        wrapper.rescue(address(usdc), AMOUNT);
        assertEq(wrapper.heldUsdc(), 0);
        assertEq(usdc.balanceOf(address(wrapper)), 0);
    }
    function test_rescueNativeEthOnlyOwner() public {
        vm.deal(address(wrapper), 0.01 ether);
        vm.prank(anyone);
        vm.expectRevert(CctpShieldWrapper.NotOwner.selector);
        wrapper.rescue(address(0), 0.01 ether);
        vm.prank(owner);
        wrapper.rescue(address(0), 0.01 ether);
        assertEq(owner.balance, 0.01 ether);
    }
}
