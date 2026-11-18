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
    uint256 constant alphax  = 4143173801775774502542163030304582690217885681101045392326461537558732897778;
    uint256 constant alphay  = 21230376399930386440105492010982596487021861154315507986618406405624601207327;
    uint256 constant betax1  = 18603583973386689517103921077164595247974929083969007878848968718312681324729;
    uint256 constant betax2  = 10786134232332235267567952990239463520412975310874852195012574420003866874565;
    uint256 constant betay1  = 7677614290904509150872506462554672147205286990571039484402209021685523960473;
    uint256 constant betay2  = 21782867308844921699042115770368459513874430275132836453452416791391766601952;
    uint256 constant gammax1 = 11559732032986387107991004021392285783925812861821192530917403151452391805634;
    uint256 constant gammax2 = 10857046999023057135944570762232829481370756359578518086990519993285655852781;
    uint256 constant gammay1 = 4082367875863433681332203403145435568316851327593401208105741076214120093531;
    uint256 constant gammay2 = 8495653923123431417604973247489272438418190587263600148770280649306958101930;
    uint256 constant deltax1 = 11915096746995070268011924529677623030713731243649205387182282114993186715861;
    uint256 constant deltax2 = 3051905208561042837291998201590357951210563229199576875141941739736012653055;
    uint256 constant deltay1 = 4493161205358427929446013445260597548252274525106800256597744313519770253485;
    uint256 constant deltay2 = 11670187759160441640669256732818004269779787431153124455044708579033519035064;

    
    uint256 constant IC0x = 8860612646351895879066810643302520462349601506749181889805289689504557774060;
    uint256 constant IC0y = 14279052909561148352602344199560813813292786062700110462513704086032256071936;
    
    uint256 constant IC1x = 6105036631815820406884286929912139336779011304881939227423384532118463658177;
    uint256 constant IC1y = 18450790281764367802291407188759013239144058606458300175126481330625345137007;
    
    uint256 constant IC2x = 18539751056447603328676757701813631433854913487199832850081717207225445200712;
    uint256 constant IC2y = 10014268374389446975293718134258528187870772862847859894330514370191436716180;
    
    uint256 constant IC3x = 21368630698303449878397287007468398515468839413663990878800743633372443973067;
    uint256 constant IC3y = 1598543605372236792859549110373932538658328420078308818208881513483973313723;
    
    uint256 constant IC4x = 13580111888373865478912083262487900830278275865880670906048391209401596463096;
    uint256 constant IC4y = 19652218304723673299384464640168992953127278538422354700031670523248900889985;
    
    uint256 constant IC5x = 13791524624149830898086673630935770656127845911006614495287037225532619706107;
    uint256 constant IC5y = 21407097700463894101992757481734343557462535400660752242332969700808005525312;
    
    uint256 constant IC6x = 18991859062938264287674020012544176771706360435618857264111722144579970955593;
    uint256 constant IC6y = 16031149381979742860431994057910898412864562698004995610690690292295630703250;
    
    uint256 constant IC7x = 20389321440532958670117958762618162649419277030303247855154476650721913884895;
    uint256 constant IC7y = 3692585772745553855110239835919966176552169009443246337203779772448339384892;
    
    uint256 constant IC8x = 2668453850891863390198311526579212440201155105685045718732662679377084305564;
    uint256 constant IC8y = 1592729915986172128107924445667787532096845493297553177194412392279253899528;
    
    uint256 constant IC9x = 21424962434028861199955785866034825974067434650782244331445155185414873751620;
    uint256 constant IC9y = 3381921623592395735847826277285786215126552827024536564668051393592216223844;
    
    uint256 constant IC10x = 214650269884916278814107739184263593547046188071524940654103906894684465740;
    uint256 constant IC10y = 13274326896550564868371834581077339444387294701757762651035082030240877099531;
    
    uint256 constant IC11x = 15070702813156036329726895132623347606237119479621390502154390596810185663746;
    uint256 constant IC11y = 8716381840981289084686803989949213869156375768466871813539248359252769505134;
    
    uint256 constant IC12x = 19194926247188496909148152575980999207273292392370313685939865374016372199731;
    uint256 constant IC12y = 15505011466662352165208792999503282551542950016290365082546216949804825505295;
    
 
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
