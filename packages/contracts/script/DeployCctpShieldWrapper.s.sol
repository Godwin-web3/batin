// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {CctpShieldWrapper} from "../src/CctpShieldWrapper.sol";

/// @notice Deploys the multi-source CctpShieldWrapper to Base Sepolia testnet (chain 84532)
///         ONLY: private Base claiming from Sei (domain 16) and Stellar (domain 27).
///         NOT FOR PRODUCTION: unaudited, and the Batin pool verifier is a single-party
///         testnet trusted setup.
/// @dev Circle CCTP V2 testnet addresses (Circle contract-addresses reference, checked
///      2026-12-15; same on Sei Testnet and Base Sepolia): MessageTransmitterV2
///      0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275, TokenMessengerV2
///      0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA, TokenMessengerWithFees
///      0x8745D906D67C346E5eb1aEEED38Eb87F34DF0C0A. Domains: Sei 16, Stellar 27, Base 6.
///      This supersedes the single-source wrapper
///      0xF0873772F0fA5c9c1ad22017F267a8eDB95D69B1 (immutable sourceDomain=16, which rejected
///      Stellar-sourced messages). The source allowlist is fixed at construction with no
///      setter; see the contract doc for why it is not owner-managed.
///      The deployer key is read from the DEPLOYER_KEY env var; never commit it. The deployer
///      (solver wallet) is also the wrapper's rescue owner and the pool's ASP poster on testnet.
contract DeployCctpShieldWrapper is Script {
    address constant MESSAGE_TRANSMITTER_V2 = 0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275;
    address constant USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e; // Base Sepolia testnet USDC
    address constant POOL = 0x8C60C3469BBE0Ef30f8cD4bE892b41fD4aeecB27; // deployments/base-sepolia.json
    uint32 constant SEI_DOMAIN = 16;
    uint32 constant STELLAR_DOMAIN = 27;
    uint32 constant BASE_DOMAIN = 6;

    function run() external returns (CctpShieldWrapper wrapper) {
        require(block.chainid == 84532, "Base Sepolia testnet (84532) only");
        uint256 key = vm.envUint("DEPLOYER_KEY");
        address deployer = vm.addr(key);
        uint32[] memory sourceDomains = new uint32[](2);
        sourceDomains[0] = SEI_DOMAIN;
        sourceDomains[1] = STELLAR_DOMAIN;
        vm.startBroadcast(key);
        wrapper = new CctpShieldWrapper(MESSAGE_TRANSMITTER_V2, USDC, POOL, deployer, sourceDomains, BASE_DOMAIN);
        vm.stopBroadcast();
        console.log("CctpShieldWrapper", address(wrapper));
        console.log("Owner (solver)   ", deployer);
        console.log("Source domains    16 (Sei), 27 (Stellar); destination 6 (Base)");
    }
}
