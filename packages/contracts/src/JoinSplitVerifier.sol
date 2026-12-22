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
    uint256 constant deltax1 = 10729948221898415857724247895617842723577935952288197843691943887316101801185;
    uint256 constant deltax2 = 14276369796485104500474973587570470579652585101817890868657496921916784614919;
    uint256 constant deltay1 = 20699123193624817805966954701417116742170729837172520948756498055940205897179;
    uint256 constant deltay2 = 8489976697022735812634950043780763968750408802615976889218225246131122504047;

    
    uint256 constant IC0x = 7303442894077056310424988355626297395110922312117870805362761448173036979089;
    uint256 constant IC0y = 19940211743085698699916102108920785020449703711207590210346616977563380620519;
    
    uint256 constant IC1x = 6550818370143804330651927124956029974869957527030894159998754373386074658726;
    uint256 constant IC1y = 9651744079729966237212933015950153454954525694668936937853200336256855844390;
    
    uint256 constant IC2x = 8937602287009145576898606524842549348792395947580741804706607647255479721473;
    uint256 constant IC2y = 4755630703657750754408884419600383741608326114863798693393877661759396451448;
    
    uint256 constant IC3x = 2053147314779675650623701833677861062297292698282488858109718805281457357192;
    uint256 constant IC3y = 12848652911566747248788125463324872018494065848302070308089034976533362251585;
    
    uint256 constant IC4x = 4908048953827131537142270315590131118214031475457433359508057672763089649964;
    uint256 constant IC4y = 12154861804827582192212598578908103540837733938092390226299245138727170653416;
    
    uint256 constant IC5x = 1008110087865807138159213512005836871665298776769058130425825522331246004144;
    uint256 constant IC5y = 19311177986759511779502645049059468994935877883345234429270497050074500976048;
    
    uint256 constant IC6x = 21773384925364516136859550665305274618384086365685055998905996340818633581885;
    uint256 constant IC6y = 21353074359495884940845678225381621199993574077880579673986172455262858783034;
    
    uint256 constant IC7x = 2446234557436149663171631579588674757805019787987649171574338269207985298218;
    uint256 constant IC7y = 1634019746414590608243078574113498334866646282043183524210819933286575255723;
    
    uint256 constant IC8x = 19134846122626512933435513861182465751790487838581847850539062518576202322879;
    uint256 constant IC8y = 15830995729169881526953040634915353978843941979743459834803921265642854195899;
    
    uint256 constant IC9x = 2022812732383471989303067350609491117487890170614278000716841237038810070065;
    uint256 constant IC9y = 4806754867288143967005028049686585124380672152545671969125935123070852694551;
    
    uint256 constant IC10x = 16793627843793617436295968403230932495478630128985054459110444524236340103198;
    uint256 constant IC10y = 11537939750946726708458515989590400334571319831031121602960443935349766464306;
    
    uint256 constant IC11x = 11003270199422769029594932832919463450267066530507011784183630867627396642433;
    uint256 constant IC11y = 4770545291133227589241614704333223151738278212961911766257687903388190958638;
    
    uint256 constant IC12x = 17316607110701084466268566474955037900219935904532066306673497730614631139708;
    uint256 constant IC12y = 12368169038901069062494494555378566901457059601988283949371833888188731326635;
    
 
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
