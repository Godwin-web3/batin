// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {Test} from "forge-std/Test.sol";
import {EscrowShieldFactory, IPoseidon5} from "../src/EscrowShield.sol";
import {Poseidon5Pin} from "../src/Poseidon5Pin.sol";
import {Poseidon5Fixture} from "./Poseidon5Fixture.sol";
import {MockToken, MockPoseidon5, MockPool} from "./EscrowShield.t.sol";

/// @notice The Poseidon5 pin: exact circomlib bytecode + functional vector,
///         enforced by the factory constructor (the path that binds
///         Poseidon5 into an immutable) and reusable by deploy scripts.
contract Poseidon5PinTest is Test {
    function test_fixtureIsPinnedBytecode() public {
        bytes memory creation = Poseidon5Fixture.creationCode();
        assertEq(creation.length, 19_487);
        assertEq(
            sha256(creation),
            bytes32(0x4e2f87a3b8dd97a052e4c383c412814dbd62af23a88a0cfedc812666bf80c040)
        );
        address poseidon5 = Poseidon5Fixture.deploy();
        assertEq(poseidon5.code.length, 19_475);
        assertEq(
            poseidon5.codehash,
            bytes32(0xa8ed314c126cc96256257e54ee670ade6c4158d7aa8c770eba83bafb8cd3fddf)
        );
        uint256[5] memory input = [uint256(1), 2, 3, 4, 5];
        assertEq(
            IPoseidon5(poseidon5).poseidon(input),
            6183221330272524995739186171720101788151706631170188140075976616310159254464
        );
        assertTrue(Poseidon5Pin.isPinned(poseidon5));
        Poseidon5Pin.requirePinned(poseidon5); // must not revert
    }

    function test_mockPoseidonRejected() public {
        MockPoseidon5 mock = new MockPoseidon5();
        assertFalse(Poseidon5Pin.isPinned(address(mock)));
        vm.expectRevert(Poseidon5Pin.BadPoseidon5.selector);
        this.requirePinnedExternal(address(mock));
    }

    function test_eoaAndZeroRejected() public {
        assertFalse(Poseidon5Pin.isPinned(address(0)));
        assertFalse(Poseidon5Pin.isPinned(address(0xBEEF)));
        vm.expectRevert(Poseidon5Pin.BadPoseidon5.selector);
        this.requirePinnedExternal(address(0xBEEF));
    }

    function test_factoryRejectsUnpinnedPoseidon() public {
        MockToken token = new MockToken();
        MockPool pool = new MockPool(token);
        MockPoseidon5 mock = new MockPoseidon5();
        vm.expectRevert(Poseidon5Pin.BadPoseidon5.selector);
        new EscrowShieldFactory(address(pool), 2, address(token), 1_000_000, address(mock), 12345);
    }

    function test_factoryAcceptsPinnedPoseidon() public {
        MockToken token = new MockToken();
        MockPool pool = new MockPool(token);
        address poseidon5 = Poseidon5Fixture.deploy();
        EscrowShieldFactory factory =
            new EscrowShieldFactory(address(pool), 2, address(token), 1_000_000, poseidon5, 12345);
        assertEq(factory.poseidon5(), poseidon5);
    }

    /// @dev External wrapper so expectRevert sees the library revert.
    function requirePinnedExternal(address poseidon5) external view {
        Poseidon5Pin.requirePinned(poseidon5);
    }
}
