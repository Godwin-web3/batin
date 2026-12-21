// SPDX-License-Identifier: GPL-3.0
// NOT FOR PRODUCTION. Batin join-split verifier from a SINGLE-PARTY hackathon/testnet trusted
// setup (packages/circuits/setup/TRANSCRIPT.md). The operator of that setup could forge proofs.
// Mainnet requires the public multi-party ceremony in Spec v2.1 section 11.
/*
    Copyright 2021 0KIMS association.

    This file is generated with [snarkJS](https://github.com/iden3/snarkjs).

    snarkJS is a free software: you can redistribute it and/or modify it
    under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    snarkJS is distributed in the hope that it will be useful, but WITHOUT
    ANY WARRANTY; without even the implied warranty of MERCHANTABILITY
    or FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public
    License for more details.

    You should have received a copy of the GNU General Public License
    along with snarkJS. If not, see <https://www.gnu.org/licenses/>.
*/

pragma solidity >=0.7.0 <0.9.0;

contract Groth16Verifier {
    // Scalar field size
    uint256 constant r    = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    // Base field size
    uint256 constant q   = 21888242871839275222246405745257275088696311157297823662689037894645226208583;

    // Verification Key data
    uint256 constant alphax  = 6255193732523376489552150250574197957011590366629710955980322071997892878323;
    uint256 constant alphay  = 1097978037624819337831965203421267502092484426571936321209996405761538074972;
    uint256 constant betax1  = 17769113922012696411764624739115156984461411298454660788375364861928377038762;
    uint256 constant betax2  = 8282238725292851419012372713684412745544308377111878206202242850243442529755;
    uint256 constant betay1  = 9293544703999557716967534739209592068207931022601952958653846100280219613793;
    uint256 constant betay2  = 841216910655201979011028862870805139982221028389876397041420531884274297531;
    uint256 constant gammax1 = 11559732032986387107991004021392285783925812861821192530917403151452391805634;
    uint256 constant gammax2 = 10857046999023057135944570762232829481370756359578518086990519993285655852781;
    uint256 constant gammay1 = 4082367875863433681332203403145435568316851327593401208105741076214120093531;
    uint256 constant gammay2 = 8495653923123431417604973247489272438418190587263600148770280649306958101930;
    uint256 constant deltax1 = 18244543299885431974467720338546054758064860989876851959558726963775341491711;
    uint256 constant deltax2 = 21192880530536211707390638255311411520176369397802824748922501326826399345358;
    uint256 constant deltay1 = 2770502308405618033414697323945381322571157239531796747930229002103868703336;
    uint256 constant deltay2 = 18549025397069834333646022561995745429539688423391600693752543573865100364899;

    
    uint256 constant IC0x = 20945364840556153060652057207824053001326163218432917176598997220750494275094;
    uint256 constant IC0y = 14630241667005018897184472271082200889083097859726446919605345172462381388002;
    
    uint256 constant IC1x = 6216094454098692463992802413834999983530213205111454272464341985848334106690;
    uint256 constant IC1y = 8745119636293087437829011158975477650646984053030043437481135255277234521747;
    
    uint256 constant IC2x = 2683480234924744291197528151884979013136410852758396148771212794558272647201;
    uint256 constant IC2y = 16946024941596081223708274964097278907700276619875286689475501589080918943026;
    
    uint256 constant IC3x = 17780797463223998790358799351126060020567850770567777539606436162341643065427;
    uint256 constant IC3y = 9507719323392512487792242487012222875288774823294891879042372408557170018658;
    
    uint256 constant IC4x = 17797253157614198535049821763977644411362285734294330312560160718916848151514;
    uint256 constant IC4y = 4715887817632244579677964459573577493170902758532593809092306944099082168963;
    
    uint256 constant IC5x = 15139003776729547555354312851193043814012440915488828307138850048741203709991;
    uint256 constant IC5y = 7573328999443893055869920128244512704569538661510372193221590813191898657203;
    
    uint256 constant IC6x = 16112290587502691230330239897384201850933452214265979298203753638571746547070;
    uint256 constant IC6y = 13032893398538183271792235984018673708755177684822446045840764739629534331470;
    
    uint256 constant IC7x = 16411773595695916913435276491585624224900676295953629670386921500955306979391;
    uint256 constant IC7y = 5549506277887236973565637747386046622147321908553911423053492354697569585463;
    
    uint256 constant IC8x = 12920922137676071894834257230561815208030539077604004371518923603376377740209;
    uint256 constant IC8y = 10823086146296084687278594912142002393598622366128126332529943964045112412710;
    
    uint256 constant IC9x = 8573877289435318372440681553453115287004446630730622557328004712462425708741;
    uint256 constant IC9y = 7834429955591549661761686751051715652890773613785406748224251200606366682648;
    
    uint256 constant IC10x = 17190276843621832386182279637081400925723439997482389276010568494723627232948;
    uint256 constant IC10y = 7055376924268076160058638683724842293856420821885352994635882652267033190149;
    
    uint256 constant IC11x = 18747357323644903386152796937725122691373467960749813166934649838144072795046;
    uint256 constant IC11y = 12478951582652378263441419666062317769679764993101641813210279152289819823807;
    
 
    // Memory data
    uint16 constant pVk = 0;
    uint16 constant pPairing = 128;

    uint16 constant pLastMem = 896;

    function verifyProof(uint[2] calldata _pA, uint[2][2] calldata _pB, uint[2] calldata _pC, uint[11] calldata _pubSignals) public view returns (bool) {
        assembly {
            function checkField(v) {
                if iszero(lt(v, r)) {
                    mstore(0, 0)
                    return(0, 0x20)
                }
            }
            
            // G1 function to multiply a G1 value(x,y) to value in an address
            function g1_mulAccC(pR, x, y, s) {
                let success
                let mIn := mload(0x40)
                mstore(mIn, x)
                mstore(add(mIn, 32), y)
                mstore(add(mIn, 64), s)

                success := staticcall(sub(gas(), 2000), 7, mIn, 96, mIn, 64)

                if iszero(success) {
                    mstore(0, 0)
                    return(0, 0x20)
                }

                mstore(add(mIn, 64), mload(pR))
                mstore(add(mIn, 96), mload(add(pR, 32)))

                success := staticcall(sub(gas(), 2000), 6, mIn, 128, pR, 64)

                if iszero(success) {
                    mstore(0, 0)
                    return(0, 0x20)
                }
            }

            function checkPairing(pA, pB, pC, pubSignals, pMem) -> isOk {
                let _pPairing := add(pMem, pPairing)
                let _pVk := add(pMem, pVk)

                mstore(_pVk, IC0x)
                mstore(add(_pVk, 32), IC0y)

                // Compute the linear combination vk_x
                
                g1_mulAccC(_pVk, IC1x, IC1y, calldataload(add(pubSignals, 0)))
                
                g1_mulAccC(_pVk, IC2x, IC2y, calldataload(add(pubSignals, 32)))
                
                g1_mulAccC(_pVk, IC3x, IC3y, calldataload(add(pubSignals, 64)))
                
                g1_mulAccC(_pVk, IC4x, IC4y, calldataload(add(pubSignals, 96)))
                
                g1_mulAccC(_pVk, IC5x, IC5y, calldataload(add(pubSignals, 128)))
                
                g1_mulAccC(_pVk, IC6x, IC6y, calldataload(add(pubSignals, 160)))
                
                g1_mulAccC(_pVk, IC7x, IC7y, calldataload(add(pubSignals, 192)))
                
                g1_mulAccC(_pVk, IC8x, IC8y, calldataload(add(pubSignals, 224)))
                
                g1_mulAccC(_pVk, IC9x, IC9y, calldataload(add(pubSignals, 256)))
                
                g1_mulAccC(_pVk, IC10x, IC10y, calldataload(add(pubSignals, 288)))
                
                g1_mulAccC(_pVk, IC11x, IC11y, calldataload(add(pubSignals, 320)))
                

                // -A
                mstore(_pPairing, calldataload(pA))
                mstore(add(_pPairing, 32), mod(sub(q, calldataload(add(pA, 32))), q))

                // B
                mstore(add(_pPairing, 64), calldataload(pB))
                mstore(add(_pPairing, 96), calldataload(add(pB, 32)))
                mstore(add(_pPairing, 128), calldataload(add(pB, 64)))
                mstore(add(_pPairing, 160), calldataload(add(pB, 96)))

                // alpha1
                mstore(add(_pPairing, 192), alphax)
                mstore(add(_pPairing, 224), alphay)

                // beta2
                mstore(add(_pPairing, 256), betax1)
                mstore(add(_pPairing, 288), betax2)
                mstore(add(_pPairing, 320), betay1)
                mstore(add(_pPairing, 352), betay2)

                // vk_x
                mstore(add(_pPairing, 384), mload(add(pMem, pVk)))
                mstore(add(_pPairing, 416), mload(add(pMem, add(pVk, 32))))


                // gamma2
                mstore(add(_pPairing, 448), gammax1)
                mstore(add(_pPairing, 480), gammax2)
                mstore(add(_pPairing, 512), gammay1)
                mstore(add(_pPairing, 544), gammay2)

                // C
                mstore(add(_pPairing, 576), calldataload(pC))
                mstore(add(_pPairing, 608), calldataload(add(pC, 32)))

                // delta2
                mstore(add(_pPairing, 640), deltax1)
                mstore(add(_pPairing, 672), deltax2)
                mstore(add(_pPairing, 704), deltay1)
                mstore(add(_pPairing, 736), deltay2)


                let success := staticcall(sub(gas(), 2000), 8, _pPairing, 768, _pPairing, 0x20)

                isOk := and(success, mload(_pPairing))
            }

            let pMem := mload(0x40)
            mstore(0x40, add(pMem, pLastMem))

            // Validate that all evaluations ∈ F
            
            checkField(calldataload(add(_pubSignals, 0)))
            
            checkField(calldataload(add(_pubSignals, 32)))
            
            checkField(calldataload(add(_pubSignals, 64)))
            
            checkField(calldataload(add(_pubSignals, 96)))
            
            checkField(calldataload(add(_pubSignals, 128)))
            
            checkField(calldataload(add(_pubSignals, 160)))
            
            checkField(calldataload(add(_pubSignals, 192)))
            
            checkField(calldataload(add(_pubSignals, 224)))
            
            checkField(calldataload(add(_pubSignals, 256)))
            
            checkField(calldataload(add(_pubSignals, 288)))
            
            checkField(calldataload(add(_pubSignals, 320)))
            
            checkField(calldataload(add(_pubSignals, 352)))
            

            // Validate all evaluations
            let isValid := checkPairing(_pA, _pB, _pC, _pubSignals, pMem)

            mstore(0, isValid)
             return(0, 0x20)
         }
     }
 }
