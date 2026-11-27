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
    function verifyProof(uint256[2] calldata, uint256[2][2] calldata, uint256[2] calldata, uint256[11] calldata)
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

interface IRefund {
    function refund(uint256 id) external;
}

/// @dev On receiving SEI, tries to re-enter the pool. Records the revert selector.
contract ReentrantReceiver {
    bytes4 public lastError;
    bool public reentered;

    receive() external payable {
        try IRefund(msg.sender).refund(2) {
            reentered = true;
        } catch (bytes memory err) {
            lastError = bytes4(err);
        }
    }
}
