// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {CctpShieldWrapper} from "../src/CctpShieldWrapper.sol";

/// @notice Deploys CctpShieldWrapper to Base Sepolia testnet (chain 84532) ONLY: phase 2 of
///         private Base claiming (CCTP leg + wrapper). NOT FOR PRODUCTION: unaudited, and the
///         Batin pool verifier is a single-party testnet trusted setup.
/// @dev Circle CCTP V2 testnet addresses (Circle contract-addresses reference, checked
///      2026-12-15; same on Sei Testnet and Base Sepolia): MessageTransmitterV2
///      0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275, TokenMessengerV2
///      0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA, TokenMessengerWithFees
///      0x8745D906D67C346E5eb1aEEED38Eb87F34DF0C0A. Domains: Sei 16, Base 6.
///      The deployer key is read from the DEPLOYER_KEY env var; never commit it. The deployer
///      (solver wallet) is also the wrapper's rescue owner and the pool's ASP poster on testnet.
contract DeployCctpShieldWrapper is Script {
    address constant MESSAGE_TRANSMITTER_V2 = 0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275;
    address constant USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e; // Base Sepolia testnet USDC
    address constant POOL = 0x8C60C3469BBE0Ef30f8cD4bE892b41fD4aeecB27; // deployments/base-sepolia.json
    uint32 constant SEI_DOMAIN = 16;
    uint32 constant BASE_DOMAIN = 6;

    function run() external returns (CctpShieldWrapper wrapper) {
        require(block.chainid == 84532, "Base Sepolia testnet (84532) only");
        uint256 key = vm.envUint("DEPLOYER_KEY");
        address deployer = vm.addr(key);
        vm.startBroadcast(key);
        wrapper = new CctpShieldWrapper(MESSAGE_TRANSMITTER_V2, USDC, POOL, deployer, SEI_DOMAIN, BASE_DOMAIN);
        vm.stopBroadcast();
        console.log("CctpShieldWrapper", address(wrapper));
        console.log("Owner (solver)   ", deployer);
    }
}
