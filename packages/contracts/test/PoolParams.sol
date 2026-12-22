// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {BatinPool, IJoinSplitVerifier} from "../src/BatinPool.sol";

/// @dev Shared Params builders for pool tests: native (id 1) + one 6dp
///      stablecoin (id 2), the shape the pre-multi-asset tests assumed.
abstract contract PoolParams {
    function _assets2(address token, uint256[4] memory caps)
        internal
        pure
        returns (BatinPool.AssetConfig[] memory assets)
    {
        assets = new BatinPool.AssetConfig[](2);
        assets[0] = BatinPool.AssetConfig(1, address(0), caps[0], caps[2], 0);
        assets[1] = BatinPool.AssetConfig(2, token, caps[1], caps[3], 0);
    }

    function _poolParams(
        IJoinSplitVerifier verifier,
        address token,
        uint256 levels,
        uint256[4] memory caps,
        uint256 leafFee,
        uint256 sunset
    ) internal pure returns (BatinPool.Params memory) {
        return BatinPool.Params(verifier, levels, _assets2(token, caps), leafFee, sunset, "testnet unaudited");
    }

    function _defaultCaps() internal pure returns (uint256[4] memory) {
        return [uint256(100 ether), 500e6, 10_000 ether, 25_000e6];
    }
}
