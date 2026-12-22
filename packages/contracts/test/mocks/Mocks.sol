// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

/// @dev Minimal 6-decimal ERC20 standing in for testnet USDC in local tests.
contract MockUSDC {
    string public constant name = "Mock USDC";
    string public constant symbol = "USDC";
    uint8 public constant decimals = 6;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amt) external {
        balanceOf[to] += amt;
        totalSupply += amt;
    }

    function approve(address s, uint256 amt) external returns (bool) {
        allowance[msg.sender][s] = amt;
        return true;
    }

    function transfer(address to, uint256 amt) external returns (bool) {
        balanceOf[msg.sender] -= amt;
        balanceOf[to] += amt;
        return true;
    }

    function transferFrom(address f, address to, uint256 amt) external virtual returns (bool) {
        uint256 a = allowance[f][msg.sender];
        if (a != type(uint256).max) allowance[f][msg.sender] = a - amt;
        balanceOf[f] -= amt;
        balanceOf[to] += amt;
        return true;
    }
}

/// @dev Fee-on-transfer token: delivers 1 unit less than asked (balance-delta check must catch it).
contract FeeOnTransferUSDC is MockUSDC {
    function transferFrom(address f, address to, uint256 amt) external override returns (bool) {
        balanceOf[f] -= amt;
        balanceOf[to] += amt - 1;
        return true;
    }
}

/// @dev Accepts every proof. ONLY for accounting fuzz/invariant tests of the pool's money flows.
contract AcceptAllVerifier {
    function verifyProof(uint256[2] calldata, uint256[2][2] calldata, uint256[2] calldata, uint256[12] calldata)
        external
        pure
        returns (bool)
    {
        return true;
    }
}

contract RejectingReceiver {
    receive() external payable {
        revert("no");
    }
}


/// @dev On receiving SEI, tries to re-enter the pool. Records the revert selector.
contract ReentrantReceiver {
    bytes4 public lastError;
    bool public reentered;

    receive() external payable {
        // Re-enter shield() with valid zero ABI; the guard must reject first.
        bytes memory data = new bytes(4 + 23 * 32);
        data[0] = 0x29; data[1] = 0xd8; data[2] = 0xb5; data[3] = 0xbb;
        assembly {
            mstore(add(data, 36), 0) // placeholder overwritten below
            mstore(add(data, add(36, mul(19, 32))), 128)
            mstore(add(data, add(36, mul(20, 32))), 160)
        }
        (bool ok, bytes memory err) = msg.sender.call(data);
        if (ok) reentered = true;
        else if (err.length >= 4) lastError = bytes4(err);
    }
}
