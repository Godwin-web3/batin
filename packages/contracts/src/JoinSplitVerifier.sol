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
    uint256 constant deltax1 = 8165991426032420734161464121363499425045590415017375215373439321179848674814;
    uint256 constant deltax2 = 5002636096460456688100494828547501944989740971858483410891629712015861596821;
    uint256 constant deltay1 = 12140396507689028024102474571903355550882476973054963283970516444790712480656;
    uint256 constant deltay2 = 2025339457435743327315473606653230661251386286520535529064922665869076133915;

    
    uint256 constant IC0x = 576933899149615573402425790455501832045625009628692846493920862787228902011;
    uint256 constant IC0y = 2298715767258104541865047594628442581902560371054155019260205286274071790685;
    
    uint256 constant IC1x = 16170304801168848395378453558523872147177041299998404226510175499890000506592;
    uint256 constant IC1y = 13131166207226030830532134125742163408250722291953279768913406128203593253754;
    
    uint256 constant IC2x = 11051395948170725972019880421441788808179836297171803634931571392920260744954;
    uint256 constant IC2y = 9391366180343029226429370065336750057033414935491577890030609586106175513755;
    
    uint256 constant IC3x = 13457909949199746467081121824122879180886046459644075717870667229289026578130;
    uint256 constant IC3y = 10105786924564071833317872116350670262495320330095110212330835373516503805981;
    
    uint256 constant IC4x = 7214260539893986884989371948702971245013542872262086766868222410153289516337;
    uint256 constant IC4y = 12793742986625854747013154384168473399345204126477532627397523260335970193686;
    
    uint256 constant IC5x = 8379394909183322167979242014695889665563124849575074201764653581286023895002;
    uint256 constant IC5y = 11102093903333796078482962588940899635018251606111491525447658393734712177038;
    
    uint256 constant IC6x = 5930722313182062930741742624724098469113622291101027534218057779205402882520;
    uint256 constant IC6y = 12242607030724328171802399746767703344497581483329588985710457926922071614257;
    
    uint256 constant IC7x = 20803537495024536053960141624351486396124508721156639600987655713172790576976;
    uint256 constant IC7y = 2052239512132974002551826555792778569877741420679785412891885301104541725456;
    
    uint256 constant IC8x = 12858737387611804336204214606542751649278459149709893723700902423151252448834;
    uint256 constant IC8y = 2084117349497248846829977441833534769761354562407071095319575714916333561083;
    
    uint256 constant IC9x = 2696399992022690801163974655850213215882094274578481740548446139022915369952;
    uint256 constant IC9y = 19835550809726218091828628584316400936757076621390431791898760008196654570222;
    
    uint256 constant IC10x = 20916714536133432839956450749020059889501789594455516128996006076504832546450;
    uint256 constant IC10y = 6338458411656801016518234796220580995168143798957460032948402613822874495718;
    
    uint256 constant IC11x = 5930790723512469267073982265919224979492300420662476000341412872715062049929;
    uint256 constant IC11y = 2749903805932422978882773987150143385552419777011175755237631373223440637837;
    
    uint256 constant IC12x = 3762388479803879552828660250543525431900544799664504020862404135044113659111;
    uint256 constant IC12y = 19921663564790264853564026686856033214863970076057001086002501807660307701716;
    
 
    // Memory data
    uint16 constant pVk = 0;
    uint16 constant pPairing = 128;

    uint16 constant pLastMem = 896;

    function verifyProof(uint[2] calldata _pA, uint[2][2] calldata _pB, uint[2] calldata _pC, uint[12] calldata _pubSignals) public view returns (bool) {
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
                
                g1_mulAccC(_pVk, IC12x, IC12y, calldataload(add(pubSignals, 352)))
                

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
            
            checkField(calldataload(add(_pubSignals, 384)))
            

            // Validate all evaluations
            let isValid := checkPairing(_pA, _pB, _pC, _pubSignals, pMem)

            mstore(0, isValid)
             return(0, 0x20)
         }
     }
 }
