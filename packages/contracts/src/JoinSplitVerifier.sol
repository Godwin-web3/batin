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
    uint256 constant alphax  = 15530192933949272310631436362408559440008270173136401831190214137079928537790;
    uint256 constant alphay  = 7245223293554688299218876997819477604783711929256800202033967261408375453447;
    uint256 constant betax1  = 9883377440642180269091828054172762268841681075210766703214174503988563744111;
    uint256 constant betax2  = 21511393380506703661565077001545208116561800244616190357842302924954091574634;
    uint256 constant betay1  = 16392698719666162315360395313593166824944873941611073222249249490938615598425;
    uint256 constant betay2  = 2461637860568239296244537875037352606464953352671718705198879839686919149805;
    uint256 constant gammax1 = 11559732032986387107991004021392285783925812861821192530917403151452391805634;
    uint256 constant gammax2 = 10857046999023057135944570762232829481370756359578518086990519993285655852781;
    uint256 constant gammay1 = 4082367875863433681332203403145435568316851327593401208105741076214120093531;
    uint256 constant gammay2 = 8495653923123431417604973247489272438418190587263600148770280649306958101930;
    uint256 constant deltax1 = 3953727416374509049310675127827052004601050831990237732325740253691489353808;
    uint256 constant deltax2 = 19594853804814344613814425687692754035657084604110874315157039950520157797962;
    uint256 constant deltay1 = 4538781276448311844178223138015098016980944855574924695872455420895731243357;
    uint256 constant deltay2 = 17903338141081351940346967419086038492218938777421817246737533882277227871280;

    
    uint256 constant IC0x = 6964428875007864189099366578878178839189587945126523490564394506583015513090;
    uint256 constant IC0y = 21021708136628794298665628708946152657759850614031550949735105215692856952664;
    
    uint256 constant IC1x = 19992034932159401585307281371371797588289356352312586064040221331150634240911;
    uint256 constant IC1y = 10254614289887946640319288771293506794542245531172304505977310982051888073142;
    
    uint256 constant IC2x = 15494711394534504855379112143740007276129820316151692069620839740860652413561;
    uint256 constant IC2y = 3606046586341152872758964665572142069333264780438261925032900224124049928357;
    
    uint256 constant IC3x = 17279851900928063820069907202157400548234664133327051028941663066909577556938;
    uint256 constant IC3y = 15936296017317445927914669452617691515886735627347842735258373958447438750781;
    
    uint256 constant IC4x = 11178830844241362716557668699693179183385121631278417120950592848601758245043;
    uint256 constant IC4y = 4723680707358766660733201392798277400588944203530338267686081577682338924009;
    
    uint256 constant IC5x = 4206615896614651969544956415892258715879681215066220310748078445021540129242;
    uint256 constant IC5y = 20429622178118385173489078138825144274007385872260529749570224306369174612591;
    
    uint256 constant IC6x = 5995196627168500829684901374388203175636828504686400697672585052717151186850;
    uint256 constant IC6y = 21828737656882962288825352032219679588698372203829122844930032911251581855424;
    
    uint256 constant IC7x = 5980074294215022521888736462132847417616468250111553298783043459975043924460;
    uint256 constant IC7y = 14728384317376487767635661171775718887872769924218527666680321375678768112604;
    
    uint256 constant IC8x = 3199732775641466177258127966453403113630591820971675630779595347658213693162;
    uint256 constant IC8y = 3382189813160876284901880440518234080607898133228901944258014385718113909770;
    
    uint256 constant IC9x = 3749088241543320474493094829387242959653012854265758992183287351363671674296;
    uint256 constant IC9y = 6575710619037975854474315026620608782773378830248600188357947926199943108293;
    
    uint256 constant IC10x = 3362716091569722841943442009760069148877620016632272642347272900927946372879;
    uint256 constant IC10y = 21326992912096171074504046302443610391995703196218984658795795786595100972830;
    
    uint256 constant IC11x = 14333980532212337523214863713836273840852041883832872525357476359184499502852;
    uint256 constant IC11y = 13479174074758547385386252129801769479500429547588390756380652367516564951614;
    
 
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
