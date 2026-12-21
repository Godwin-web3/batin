// BATIN_POOL_ABI: legacy 11-input pool ABI (deployed depth-20 testnet pools;
// no depositState/backingTotal -- those pools predate them, do not call them
// there). BATIN_POOL_ABI_V2: 12-input candidate pool ABI (outputCount,
// emergencyExit, approve with counts, depositState, backingTotal, shield
// charging leafFeeWei / BadLeafFee), generated from
// packages/contracts/out/BatinPool.sol/BatinPool.json (forge build).
// ESCROW_SHIELD_ABI: generated from packages/contracts/out/EscrowShield.sol/
// EscrowShield.json (claimFee, reservedFees, availableBalance, REFUND_DELAY,
// payable sweep forwarding the leaf fee). Do not edit any of these by hand;
// route submitters through poolAbiFor(tx) so generations never mix.
export const BATIN_POOL_ABI = [
 {
  "type": "constructor",
  "inputs": [
   {
    "name": "_verifier",
    "type": "address",
    "internalType": "contract IJoinSplitVerifier"
   },
   {
    "name": "_usdc",
    "type": "address",
    "internalType": "address"
   },
   {
    "name": "_aspPoster",
    "type": "address",
    "internalType": "address"
   },
   {
    "name": "_levels",
    "type": "uint256",
    "internalType": "uint256"
   },
   {
    "name": "caps",
    "type": "uint256[4]",
    "internalType": "uint256[4]"
   },
   {
    "name": "_leafFeeWei",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "nonpayable"
 },
 {
  "type": "function",
  "name": "ASSET_NONE",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "ASSET_SEI",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "ASSET_USDC",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "CIPHERTEXT_LENGTH",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "SECURITY_NOTICE",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "string",
    "internalType": "string"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "approve",
  "inputs": [
   {
    "name": "ids",
    "type": "uint256[]",
    "internalType": "uint256[]"
   },
   {
    "name": "commitments",
    "type": "bytes32[2][]",
    "internalType": "bytes32[2][]"
   }
  ],
  "outputs": [],
  "stateMutability": "nonpayable"
 },
 {
  "type": "function",
  "name": "aspPoster",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "address",
    "internalType": "address"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "currentRoot",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "bytes32",
    "internalType": "bytes32"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "deposits",
  "inputs": [
   {
    "name": "id",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "outputs": [
   {
    "name": "commitmentsHash",
    "type": "bytes32",
    "internalType": "bytes32"
   },
   {
    "name": "depositor",
    "type": "address",
    "internalType": "address"
   },
   {
    "name": "assetId",
    "type": "uint8",
    "internalType": "uint8"
   },
   {
    "name": "state",
    "type": "uint8",
    "internalType": "enum BatinPool.DepositState"
   },
   {
    "name": "amount",
    "type": "uint80",
    "internalType": "uint80"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "extDataHash",
  "inputs": [
   {
    "name": "ext",
    "type": "tuple",
    "internalType": "struct BatinPool.ExtData",
    "components": [
     {
      "name": "recipient",
      "type": "address",
      "internalType": "address"
     },
     {
      "name": "relayer",
      "type": "address",
      "internalType": "address"
     },
     {
      "name": "encryptedOutput0",
      "type": "bytes",
      "internalType": "bytes"
     },
     {
      "name": "encryptedOutput1",
      "type": "bytes",
      "internalType": "bytes"
     }
    ]
   }
  ],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "pure"
 },
 {
  "type": "function",
  "name": "hashLeftRight",
  "inputs": [
   {
    "name": "left",
    "type": "bytes32",
    "internalType": "bytes32"
   },
   {
    "name": "right",
    "type": "bytes32",
    "internalType": "bytes32"
   }
  ],
  "outputs": [
   {
    "name": "",
    "type": "bytes32",
    "internalType": "bytes32"
   }
  ],
  "stateMutability": "pure"
 },
 {
  "type": "function",
  "name": "isKnownRoot",
  "inputs": [
   {
    "name": "root",
    "type": "bytes32",
    "internalType": "bytes32"
   }
  ],
  "outputs": [
   {
    "name": "",
    "type": "bool",
    "internalType": "bool"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "knownRoots",
  "inputs": [
   {
    "name": "root",
    "type": "bytes32",
    "internalType": "bytes32"
   }
  ],
  "outputs": [
   {
    "name": "",
    "type": "bool",
    "internalType": "bool"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "leafFeeWei",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "levels",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "maxDepositSei",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "maxDepositUsdc",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "nextDepositId",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "nextIndex",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "nullifierSpent",
  "inputs": [
   {
    "name": "nullifier",
    "type": "bytes32",
    "internalType": "bytes32"
   }
  ],
  "outputs": [
   {
    "name": "",
    "type": "bool",
    "internalType": "bool"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "pendingTotal",
  "inputs": [
   {
    "name": "assetId",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "poolCapSei",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "poolCapUsdc",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "refund",
  "inputs": [
   {
    "name": "id",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "outputs": [],
  "stateMutability": "nonpayable"
 },
 {
  "type": "function",
  "name": "shield",
  "inputs": [
   {
    "name": "proof",
    "type": "tuple",
    "internalType": "struct BatinPool.Proof",
    "components": [
     {
      "name": "a",
      "type": "uint256[2]",
      "internalType": "uint256[2]"
     },
     {
      "name": "b",
      "type": "uint256[2][2]",
      "internalType": "uint256[2][2]"
     },
     {
      "name": "c",
      "type": "uint256[2]",
      "internalType": "uint256[2]"
     }
    ]
   },
   {
    "name": "args",
    "type": "tuple",
    "internalType": "struct BatinPool.TxArgs",
    "components": [
     {
      "name": "root",
      "type": "bytes32",
      "internalType": "bytes32"
     },
     {
      "name": "nullifiers",
      "type": "bytes32[2]",
      "internalType": "bytes32[2]"
     },
     {
      "name": "commitments",
      "type": "bytes32[2]",
      "internalType": "bytes32[2]"
     },
     {
      "name": "extAmount",
      "type": "int256",
      "internalType": "int256"
     },
     {
      "name": "fee",
      "type": "uint256",
      "internalType": "uint256"
     },
     {
      "name": "publicAssetId",
      "type": "uint256",
      "internalType": "uint256"
     }
    ]
   },
   {
    "name": "ext",
    "type": "tuple",
    "internalType": "struct BatinPool.ExtData",
    "components": [
     {
      "name": "recipient",
      "type": "address",
      "internalType": "address"
     },
     {
      "name": "relayer",
      "type": "address",
      "internalType": "address"
     },
     {
      "name": "encryptedOutput0",
      "type": "bytes",
      "internalType": "bytes"
     },
     {
      "name": "encryptedOutput1",
      "type": "bytes",
      "internalType": "bytes"
     }
    ]
   }
  ],
  "outputs": [
   {
    "name": "id",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "payable"
 },
 {
  "type": "function",
  "name": "transact",
  "inputs": [
   {
    "name": "proof",
    "type": "tuple",
    "internalType": "struct BatinPool.Proof",
    "components": [
     {
      "name": "a",
      "type": "uint256[2]",
      "internalType": "uint256[2]"
     },
     {
      "name": "b",
      "type": "uint256[2][2]",
      "internalType": "uint256[2][2]"
     },
     {
      "name": "c",
      "type": "uint256[2]",
      "internalType": "uint256[2]"
     }
    ]
   },
   {
    "name": "args",
    "type": "tuple",
    "internalType": "struct BatinPool.TxArgs",
    "components": [
     {
      "name": "root",
      "type": "bytes32",
      "internalType": "bytes32"
     },
     {
      "name": "nullifiers",
      "type": "bytes32[2]",
      "internalType": "bytes32[2]"
     },
     {
      "name": "commitments",
      "type": "bytes32[2]",
      "internalType": "bytes32[2]"
     },
     {
      "name": "extAmount",
      "type": "int256",
      "internalType": "int256"
     },
     {
      "name": "fee",
      "type": "uint256",
      "internalType": "uint256"
     },
     {
      "name": "publicAssetId",
      "type": "uint256",
      "internalType": "uint256"
     }
    ]
   },
   {
    "name": "ext",
    "type": "tuple",
    "internalType": "struct BatinPool.ExtData",
    "components": [
     {
      "name": "recipient",
      "type": "address",
      "internalType": "address"
     },
     {
      "name": "relayer",
      "type": "address",
      "internalType": "address"
     },
     {
      "name": "encryptedOutput0",
      "type": "bytes",
      "internalType": "bytes"
     },
     {
      "name": "encryptedOutput1",
      "type": "bytes",
      "internalType": "bytes"
     }
    ]
   }
  ],
  "outputs": [],
  "stateMutability": "payable"
 },
 {
  "type": "function",
  "name": "usdc",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "address",
    "internalType": "address"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "verifier",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "address",
    "internalType": "contract IJoinSplitVerifier"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "event",
  "name": "DepositApproved",
  "inputs": [
   {
    "name": "id",
    "type": "uint256",
    "indexed": true,
    "internalType": "uint256"
   },
   {
    "name": "firstLeafIndex",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   }
  ],
  "anonymous": false
 },
 {
  "type": "event",
  "name": "DepositPending",
  "inputs": [
   {
    "name": "id",
    "type": "uint256",
    "indexed": true,
    "internalType": "uint256"
   },
   {
    "name": "depositor",
    "type": "address",
    "indexed": true,
    "internalType": "address"
   },
   {
    "name": "assetId",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   },
   {
    "name": "amount",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   },
   {
    "name": "commitment0",
    "type": "bytes32",
    "indexed": false,
    "internalType": "bytes32"
   },
   {
    "name": "commitment1",
    "type": "bytes32",
    "indexed": false,
    "internalType": "bytes32"
   },
   {
    "name": "encryptedOutput0",
    "type": "bytes",
    "indexed": false,
    "internalType": "bytes"
   },
   {
    "name": "encryptedOutput1",
    "type": "bytes",
    "indexed": false,
    "internalType": "bytes"
   }
  ],
  "anonymous": false
 },
 {
  "type": "event",
  "name": "DepositRefunded",
  "inputs": [
   {
    "name": "id",
    "type": "uint256",
    "indexed": true,
    "internalType": "uint256"
   },
   {
    "name": "depositor",
    "type": "address",
    "indexed": true,
    "internalType": "address"
   },
   {
    "name": "assetId",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   },
   {
    "name": "amount",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   }
  ],
  "anonymous": false
 },
 {
  "type": "event",
  "name": "LeafFeePaid",
  "inputs": [
   {
    "name": "payer",
    "type": "address",
    "indexed": true,
    "internalType": "address"
   },
   {
    "name": "amount",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   }
  ],
  "anonymous": false
 },
 {
  "type": "event",
  "name": "NewCommitment",
  "inputs": [
   {
    "name": "commitment",
    "type": "bytes32",
    "indexed": true,
    "internalType": "bytes32"
   },
   {
    "name": "leafIndex",
    "type": "uint256",
    "indexed": true,
    "internalType": "uint256"
   },
   {
    "name": "encryptedOutput",
    "type": "bytes",
    "indexed": false,
    "internalType": "bytes"
   }
  ],
  "anonymous": false
 },
 {
  "type": "event",
  "name": "NewNullifier",
  "inputs": [
   {
    "name": "nullifier",
    "type": "bytes32",
    "indexed": true,
    "internalType": "bytes32"
   }
  ],
  "anonymous": false
 },
 {
  "type": "event",
  "name": "RootAdded",
  "inputs": [
   {
    "name": "root",
    "type": "bytes32",
    "indexed": true,
    "internalType": "bytes32"
   },
   {
    "name": "nextIndex",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   }
  ],
  "anonymous": false
 },
 {
  "type": "event",
  "name": "Unshield",
  "inputs": [
   {
    "name": "recipient",
    "type": "address",
    "indexed": true,
    "internalType": "address"
   },
   {
    "name": "assetId",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   },
   {
    "name": "amount",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   },
   {
    "name": "relayer",
    "type": "address",
    "indexed": false,
    "internalType": "address"
   },
   {
    "name": "fee",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   }
  ],
  "anonymous": false
 },
 {
  "type": "error",
  "name": "BadAmount",
  "inputs": []
 },
 {
  "type": "error",
  "name": "BadAsset",
  "inputs": []
 },
 {
  "type": "error",
  "name": "BadCiphertext",
  "inputs": []
 },
 {
  "type": "error",
  "name": "BadDepth",
  "inputs": []
 },
 {
  "type": "error",
  "name": "BadKind",
  "inputs": []
 },
 {
  "type": "error",
  "name": "BadLeafFee",
  "inputs": []
 },
 {
  "type": "error",
  "name": "BadMsgValue",
  "inputs": []
 },
 {
  "type": "error",
  "name": "CapExceeded",
  "inputs": []
 },
 {
  "type": "error",
  "name": "CommitmentsMismatch",
  "inputs": []
 },
 {
  "type": "error",
  "name": "DuplicateNullifier",
  "inputs": []
 },
 {
  "type": "error",
  "name": "InvalidProof",
  "inputs": []
 },
 {
  "type": "error",
  "name": "LeafNotInField",
  "inputs": []
 },
 {
  "type": "error",
  "name": "LengthMismatch",
  "inputs": []
 },
 {
  "type": "error",
  "name": "NotAspPoster",
  "inputs": []
 },
 {
  "type": "error",
  "name": "NotCanonical",
  "inputs": []
 },
 {
  "type": "error",
  "name": "NotDepositor",
  "inputs": []
 },
 {
  "type": "error",
  "name": "NotPending",
  "inputs": []
 },
 {
  "type": "error",
  "name": "NullifierSpent",
  "inputs": []
 },
 {
  "type": "error",
  "name": "PairMustStartAtEvenIndex",
  "inputs": []
 },
 {
  "type": "error",
  "name": "Reentrancy",
  "inputs": []
 },
 {
  "type": "error",
  "name": "RelayerMismatch",
  "inputs": []
 },
 {
  "type": "error",
  "name": "TransferFailed",
  "inputs": []
 },
 {
  "type": "error",
  "name": "TreeFull",
  "inputs": []
 },
 {
  "type": "error",
  "name": "UnknownRoot",
  "inputs": []
 }
] as const;

export const BATIN_POOL_ABI_V2 = [
 {
  "type": "constructor",
  "inputs": [
   {
    "name": "_verifier",
    "type": "address",
    "internalType": "contract IJoinSplitVerifier"
   },
   {
    "name": "_usdc",
    "type": "address",
    "internalType": "address"
   },
   {
    "name": "_aspPoster",
    "type": "address",
    "internalType": "address"
   },
   {
    "name": "_levels",
    "type": "uint256",
    "internalType": "uint256"
   },
   {
    "name": "caps",
    "type": "uint256[4]",
    "internalType": "uint256[4]"
   },
   {
    "name": "_leafFeeWei",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "nonpayable"
 },
 {
  "type": "function",
  "name": "ASSET_NONE",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "ASSET_SEI",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "ASSET_USDC",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "CIPHERTEXT_LENGTH",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "SECURITY_NOTICE",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "string",
    "internalType": "string"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "approve",
  "inputs": [
   {
    "name": "ids",
    "type": "uint256[]",
    "internalType": "uint256[]"
   },
   {
    "name": "commitments",
    "type": "bytes32[2][]",
    "internalType": "bytes32[2][]"
   },
   {
    "name": "outputCounts",
    "type": "uint256[]",
    "internalType": "uint256[]"
   }
  ],
  "outputs": [],
  "stateMutability": "nonpayable"
 },
 {
  "type": "function",
  "name": "aspPoster",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "address",
    "internalType": "address"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "backingTotal",
  "inputs": [
   {
    "name": "assetId",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "currentRoot",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "bytes32",
    "internalType": "bytes32"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "depositState",
  "inputs": [
   {
    "name": "id",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "outputs": [
   {
    "name": "",
    "type": "uint8",
    "internalType": "enum BatinPool.DepositState"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "deposits",
  "inputs": [
   {
    "name": "id",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "outputs": [
   {
    "name": "commitmentsHash",
    "type": "bytes32",
    "internalType": "bytes32"
   },
   {
    "name": "depositor",
    "type": "address",
    "internalType": "address"
   },
   {
    "name": "assetId",
    "type": "uint8",
    "internalType": "uint8"
   },
   {
    "name": "state",
    "type": "uint8",
    "internalType": "enum BatinPool.DepositState"
   },
   {
    "name": "amount",
    "type": "uint80",
    "internalType": "uint80"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "emergencyExit",
  "inputs": [
   {
    "name": "proof",
    "type": "tuple",
    "internalType": "struct BatinPool.Proof",
    "components": [
     {
      "name": "a",
      "type": "uint256[2]",
      "internalType": "uint256[2]"
     },
     {
      "name": "b",
      "type": "uint256[2][2]",
      "internalType": "uint256[2][2]"
     },
     {
      "name": "c",
      "type": "uint256[2]",
      "internalType": "uint256[2]"
     }
    ]
   },
   {
    "name": "args",
    "type": "tuple",
    "internalType": "struct BatinPool.TxArgs",
    "components": [
     {
      "name": "root",
      "type": "bytes32",
      "internalType": "bytes32"
     },
     {
      "name": "nullifiers",
      "type": "bytes32[2]",
      "internalType": "bytes32[2]"
     },
     {
      "name": "commitments",
      "type": "bytes32[2]",
      "internalType": "bytes32[2]"
     },
     {
      "name": "extAmount",
      "type": "int256",
      "internalType": "int256"
     },
     {
      "name": "fee",
      "type": "uint256",
      "internalType": "uint256"
     },
     {
      "name": "publicAssetId",
      "type": "uint256",
      "internalType": "uint256"
     },
     {
      "name": "outputCount",
      "type": "uint256",
      "internalType": "uint256"
     }
    ]
   },
   {
    "name": "ext",
    "type": "tuple",
    "internalType": "struct BatinPool.ExtData",
    "components": [
     {
      "name": "recipient",
      "type": "address",
      "internalType": "address"
     },
     {
      "name": "relayer",
      "type": "address",
      "internalType": "address"
     },
     {
      "name": "encryptedOutput0",
      "type": "bytes",
      "internalType": "bytes"
     },
     {
      "name": "encryptedOutput1",
      "type": "bytes",
      "internalType": "bytes"
     }
    ]
   }
  ],
  "outputs": [],
  "stateMutability": "payable"
 },
 {
  "type": "function",
  "name": "extDataHash",
  "inputs": [
   {
    "name": "ext",
    "type": "tuple",
    "internalType": "struct BatinPool.ExtData",
    "components": [
     {
      "name": "recipient",
      "type": "address",
      "internalType": "address"
     },
     {
      "name": "relayer",
      "type": "address",
      "internalType": "address"
     },
     {
      "name": "encryptedOutput0",
      "type": "bytes",
      "internalType": "bytes"
     },
     {
      "name": "encryptedOutput1",
      "type": "bytes",
      "internalType": "bytes"
     }
    ]
   }
  ],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "pure"
 },
 {
  "type": "function",
  "name": "hashLeftRight",
  "inputs": [
   {
    "name": "left",
    "type": "bytes32",
    "internalType": "bytes32"
   },
   {
    "name": "right",
    "type": "bytes32",
    "internalType": "bytes32"
   }
  ],
  "outputs": [
   {
    "name": "",
    "type": "bytes32",
    "internalType": "bytes32"
   }
  ],
  "stateMutability": "pure"
 },
 {
  "type": "function",
  "name": "isKnownRoot",
  "inputs": [
   {
    "name": "root",
    "type": "bytes32",
    "internalType": "bytes32"
   }
  ],
  "outputs": [
   {
    "name": "",
    "type": "bool",
    "internalType": "bool"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "knownRoots",
  "inputs": [
   {
    "name": "root",
    "type": "bytes32",
    "internalType": "bytes32"
   }
  ],
  "outputs": [
   {
    "name": "",
    "type": "bool",
    "internalType": "bool"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "leafFeeWei",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "levels",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "maxDepositSei",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "maxDepositUsdc",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "nextDepositId",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "nextIndex",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "nullifierSpent",
  "inputs": [
   {
    "name": "nullifier",
    "type": "bytes32",
    "internalType": "bytes32"
   }
  ],
  "outputs": [
   {
    "name": "",
    "type": "bool",
    "internalType": "bool"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "pendingTotal",
  "inputs": [
   {
    "name": "assetId",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "poolCapSei",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "poolCapUsdc",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "refund",
  "inputs": [
   {
    "name": "id",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "outputs": [],
  "stateMutability": "nonpayable"
 },
 {
  "type": "function",
  "name": "shield",
  "inputs": [
   {
    "name": "proof",
    "type": "tuple",
    "internalType": "struct BatinPool.Proof",
    "components": [
     {
      "name": "a",
      "type": "uint256[2]",
      "internalType": "uint256[2]"
     },
     {
      "name": "b",
      "type": "uint256[2][2]",
      "internalType": "uint256[2][2]"
     },
     {
      "name": "c",
      "type": "uint256[2]",
      "internalType": "uint256[2]"
     }
    ]
   },
   {
    "name": "args",
    "type": "tuple",
    "internalType": "struct BatinPool.TxArgs",
    "components": [
     {
      "name": "root",
      "type": "bytes32",
      "internalType": "bytes32"
     },
     {
      "name": "nullifiers",
      "type": "bytes32[2]",
      "internalType": "bytes32[2]"
     },
     {
      "name": "commitments",
      "type": "bytes32[2]",
      "internalType": "bytes32[2]"
     },
     {
      "name": "extAmount",
      "type": "int256",
      "internalType": "int256"
     },
     {
      "name": "fee",
      "type": "uint256",
      "internalType": "uint256"
     },
     {
      "name": "publicAssetId",
      "type": "uint256",
      "internalType": "uint256"
     },
     {
      "name": "outputCount",
      "type": "uint256",
      "internalType": "uint256"
     }
    ]
   },
   {
    "name": "ext",
    "type": "tuple",
    "internalType": "struct BatinPool.ExtData",
    "components": [
     {
      "name": "recipient",
      "type": "address",
      "internalType": "address"
     },
     {
      "name": "relayer",
      "type": "address",
      "internalType": "address"
     },
     {
      "name": "encryptedOutput0",
      "type": "bytes",
      "internalType": "bytes"
     },
     {
      "name": "encryptedOutput1",
      "type": "bytes",
      "internalType": "bytes"
     }
    ]
   }
  ],
  "outputs": [
   {
    "name": "id",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "payable"
 },
 {
  "type": "function",
  "name": "transact",
  "inputs": [
   {
    "name": "proof",
    "type": "tuple",
    "internalType": "struct BatinPool.Proof",
    "components": [
     {
      "name": "a",
      "type": "uint256[2]",
      "internalType": "uint256[2]"
     },
     {
      "name": "b",
      "type": "uint256[2][2]",
      "internalType": "uint256[2][2]"
     },
     {
      "name": "c",
      "type": "uint256[2]",
      "internalType": "uint256[2]"
     }
    ]
   },
   {
    "name": "args",
    "type": "tuple",
    "internalType": "struct BatinPool.TxArgs",
    "components": [
     {
      "name": "root",
      "type": "bytes32",
      "internalType": "bytes32"
     },
     {
      "name": "nullifiers",
      "type": "bytes32[2]",
      "internalType": "bytes32[2]"
     },
     {
      "name": "commitments",
      "type": "bytes32[2]",
      "internalType": "bytes32[2]"
     },
     {
      "name": "extAmount",
      "type": "int256",
      "internalType": "int256"
     },
     {
      "name": "fee",
      "type": "uint256",
      "internalType": "uint256"
     },
     {
      "name": "publicAssetId",
      "type": "uint256",
      "internalType": "uint256"
     },
     {
      "name": "outputCount",
      "type": "uint256",
      "internalType": "uint256"
     }
    ]
   },
   {
    "name": "ext",
    "type": "tuple",
    "internalType": "struct BatinPool.ExtData",
    "components": [
     {
      "name": "recipient",
      "type": "address",
      "internalType": "address"
     },
     {
      "name": "relayer",
      "type": "address",
      "internalType": "address"
     },
     {
      "name": "encryptedOutput0",
      "type": "bytes",
      "internalType": "bytes"
     },
     {
      "name": "encryptedOutput1",
      "type": "bytes",
      "internalType": "bytes"
     }
    ]
   }
  ],
  "outputs": [],
  "stateMutability": "payable"
 },
 {
  "type": "function",
  "name": "usdc",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "address",
    "internalType": "address"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "verifier",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "address",
    "internalType": "contract IJoinSplitVerifier"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "event",
  "name": "DepositApproved",
  "inputs": [
   {
    "name": "id",
    "type": "uint256",
    "indexed": true,
    "internalType": "uint256"
   },
   {
    "name": "firstLeafIndex",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   }
  ],
  "anonymous": false
 },
 {
  "type": "event",
  "name": "DepositOutputCount",
  "inputs": [
   {
    "name": "id",
    "type": "uint256",
    "indexed": true,
    "internalType": "uint256"
   },
   {
    "name": "outputCount",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   }
  ],
  "anonymous": false
 },
 {
  "type": "event",
  "name": "DepositPending",
  "inputs": [
   {
    "name": "id",
    "type": "uint256",
    "indexed": true,
    "internalType": "uint256"
   },
   {
    "name": "depositor",
    "type": "address",
    "indexed": true,
    "internalType": "address"
   },
   {
    "name": "assetId",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   },
   {
    "name": "amount",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   },
   {
    "name": "commitment0",
    "type": "bytes32",
    "indexed": false,
    "internalType": "bytes32"
   },
   {
    "name": "commitment1",
    "type": "bytes32",
    "indexed": false,
    "internalType": "bytes32"
   },
   {
    "name": "encryptedOutput0",
    "type": "bytes",
    "indexed": false,
    "internalType": "bytes"
   },
   {
    "name": "encryptedOutput1",
    "type": "bytes",
    "indexed": false,
    "internalType": "bytes"
   }
  ],
  "anonymous": false
 },
 {
  "type": "event",
  "name": "DepositRefunded",
  "inputs": [
   {
    "name": "id",
    "type": "uint256",
    "indexed": true,
    "internalType": "uint256"
   },
   {
    "name": "depositor",
    "type": "address",
    "indexed": true,
    "internalType": "address"
   },
   {
    "name": "assetId",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   },
   {
    "name": "amount",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   }
  ],
  "anonymous": false
 },
 {
  "type": "event",
  "name": "EmergencyExit",
  "inputs": [
   {
    "name": "recipient",
    "type": "address",
    "indexed": true,
    "internalType": "address"
   },
   {
    "name": "assetId",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   },
   {
    "name": "amount",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   },
   {
    "name": "relayer",
    "type": "address",
    "indexed": false,
    "internalType": "address"
   },
   {
    "name": "fee",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   }
  ],
  "anonymous": false
 },
 {
  "type": "event",
  "name": "LeafFeePaid",
  "inputs": [
   {
    "name": "payer",
    "type": "address",
    "indexed": true,
    "internalType": "address"
   },
   {
    "name": "amount",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   }
  ],
  "anonymous": false
 },
 {
  "type": "event",
  "name": "NewCommitment",
  "inputs": [
   {
    "name": "commitment",
    "type": "bytes32",
    "indexed": true,
    "internalType": "bytes32"
   },
   {
    "name": "leafIndex",
    "type": "uint256",
    "indexed": true,
    "internalType": "uint256"
   },
   {
    "name": "encryptedOutput",
    "type": "bytes",
    "indexed": false,
    "internalType": "bytes"
   }
  ],
  "anonymous": false
 },
 {
  "type": "event",
  "name": "NewNullifier",
  "inputs": [
   {
    "name": "nullifier",
    "type": "bytes32",
    "indexed": true,
    "internalType": "bytes32"
   }
  ],
  "anonymous": false
 },
 {
  "type": "event",
  "name": "RootAdded",
  "inputs": [
   {
    "name": "root",
    "type": "bytes32",
    "indexed": true,
    "internalType": "bytes32"
   },
   {
    "name": "nextIndex",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   }
  ],
  "anonymous": false
 },
 {
  "type": "event",
  "name": "Unshield",
  "inputs": [
   {
    "name": "recipient",
    "type": "address",
    "indexed": true,
    "internalType": "address"
   },
   {
    "name": "assetId",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   },
   {
    "name": "amount",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   },
   {
    "name": "relayer",
    "type": "address",
    "indexed": false,
    "internalType": "address"
   },
   {
    "name": "fee",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   }
  ],
  "anonymous": false
 },
 {
  "type": "error",
  "name": "BadAmount",
  "inputs": []
 },
 {
  "type": "error",
  "name": "BadAsset",
  "inputs": []
 },
 {
  "type": "error",
  "name": "BadCiphertext",
  "inputs": []
 },
 {
  "type": "error",
  "name": "BadDepth",
  "inputs": []
 },
 {
  "type": "error",
  "name": "BadKind",
  "inputs": []
 },
 {
  "type": "error",
  "name": "BadLeafFee",
  "inputs": []
 },
 {
  "type": "error",
  "name": "BadMsgValue",
  "inputs": []
 },
 {
  "type": "error",
  "name": "CapExceeded",
  "inputs": []
 },
 {
  "type": "error",
  "name": "CommitmentsMismatch",
  "inputs": []
 },
 {
  "type": "error",
  "name": "DuplicateNullifier",
  "inputs": []
 },
 {
  "type": "error",
  "name": "InvalidProof",
  "inputs": []
 },
 {
  "type": "error",
  "name": "LeafNotInField",
  "inputs": []
 },
 {
  "type": "error",
  "name": "LengthMismatch",
  "inputs": []
 },
 {
  "type": "error",
  "name": "NotAspPoster",
  "inputs": []
 },
 {
  "type": "error",
  "name": "NotCanonical",
  "inputs": []
 },
 {
  "type": "error",
  "name": "NotDepositor",
  "inputs": []
 },
 {
  "type": "error",
  "name": "NotPending",
  "inputs": []
 },
 {
  "type": "error",
  "name": "NullifierSpent",
  "inputs": []
 },
 {
  "type": "error",
  "name": "PairMustStartAtEvenIndex",
  "inputs": []
 },
 {
  "type": "error",
  "name": "Reentrancy",
  "inputs": []
 },
 {
  "type": "error",
  "name": "RelayerMismatch",
  "inputs": []
 },
 {
  "type": "error",
  "name": "TransferFailed",
  "inputs": []
 },
 {
  "type": "error",
  "name": "TreeFull",
  "inputs": []
 },
 {
  "type": "error",
  "name": "UnknownRoot",
  "inputs": []
 }
] as const;

export const ESCROW_SHIELD_ABI = [
 {
  "type": "constructor",
  "inputs": [
   {
    "name": "_pool",
    "type": "address",
    "internalType": "address"
   },
   {
    "name": "_usdc",
    "type": "address",
    "internalType": "address"
   },
   {
    "name": "_poseidon5",
    "type": "address",
    "internalType": "address"
   },
   {
    "name": "_tagCommitment",
    "type": "uint256",
    "internalType": "uint256"
   },
   {
    "name": "_ownerPub",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "nonpayable"
 },
 {
  "type": "function",
  "name": "MAX_FEE_ABS",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "MAX_FEE_BPS",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "REFUND_DELAY",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "availableBalance",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "claimFee",
  "inputs": [
   {
    "name": "depositId",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "outputs": [],
  "stateMutability": "nonpayable"
 },
 {
  "type": "function",
  "name": "ownerPub",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "pool",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "address",
    "internalType": "address"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "poseidon5",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "address",
    "internalType": "address"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "refund",
  "inputs": [
   {
    "name": "depositId",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "outputs": [],
  "stateMutability": "nonpayable"
 },
 {
  "type": "function",
  "name": "reservedFees",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "sweep",
  "inputs": [
   {
    "name": "proof",
    "type": "tuple",
    "internalType": "struct IBatinPoolShield.Proof",
    "components": [
     {
      "name": "a",
      "type": "uint256[2]",
      "internalType": "uint256[2]"
     },
     {
      "name": "b",
      "type": "uint256[2][2]",
      "internalType": "uint256[2][2]"
     },
     {
      "name": "c",
      "type": "uint256[2]",
      "internalType": "uint256[2]"
     }
    ]
   },
   {
    "name": "args",
    "type": "tuple",
    "internalType": "struct IBatinPoolShield.TxArgs",
    "components": [
     {
      "name": "root",
      "type": "bytes32",
      "internalType": "bytes32"
     },
     {
      "name": "nullifiers",
      "type": "bytes32[2]",
      "internalType": "bytes32[2]"
     },
     {
      "name": "commitments",
      "type": "bytes32[2]",
      "internalType": "bytes32[2]"
     },
     {
      "name": "extAmount",
      "type": "int256",
      "internalType": "int256"
     },
     {
      "name": "fee",
      "type": "uint256",
      "internalType": "uint256"
     },
     {
      "name": "publicAssetId",
      "type": "uint256",
      "internalType": "uint256"
     },
     {
      "name": "outputCount",
      "type": "uint256",
      "internalType": "uint256"
     }
    ]
   },
   {
    "name": "ext",
    "type": "tuple",
    "internalType": "struct IBatinPoolShield.ExtData",
    "components": [
     {
      "name": "recipient",
      "type": "address",
      "internalType": "address"
     },
     {
      "name": "relayer",
      "type": "address",
      "internalType": "address"
     },
     {
      "name": "encryptedOutput0",
      "type": "bytes",
      "internalType": "bytes"
     },
     {
      "name": "encryptedOutput1",
      "type": "bytes",
      "internalType": "bytes"
     }
    ]
   },
   {
    "name": "blinding",
    "type": "uint256",
    "internalType": "uint256"
   },
   {
    "name": "fee",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "outputs": [
   {
    "name": "depositId",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "payable"
 },
 {
  "type": "function",
  "name": "sweeps",
  "inputs": [
   {
    "name": "depositId",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "outputs": [
   {
    "name": "sweeper",
    "type": "address",
    "internalType": "address"
   },
   {
    "name": "sweptAt",
    "type": "uint64",
    "internalType": "uint64"
   },
   {
    "name": "fee",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "tagCommitment",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "uint256",
    "internalType": "uint256"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "function",
  "name": "usdc",
  "inputs": [],
  "outputs": [
   {
    "name": "",
    "type": "address",
    "internalType": "address"
   }
  ],
  "stateMutability": "view"
 },
 {
  "type": "event",
  "name": "FeeClaimed",
  "inputs": [
   {
    "name": "sweeper",
    "type": "address",
    "indexed": true,
    "internalType": "address"
   },
   {
    "name": "fee",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   },
   {
    "name": "depositId",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   }
  ],
  "anonymous": false
 },
 {
  "type": "event",
  "name": "Refunded",
  "inputs": [
   {
    "name": "depositId",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   },
   {
    "name": "feeForfeited",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   }
  ],
  "anonymous": false
 },
 {
  "type": "event",
  "name": "Swept",
  "inputs": [
   {
    "name": "sweeper",
    "type": "address",
    "indexed": true,
    "internalType": "address"
   },
   {
    "name": "netAmount",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   },
   {
    "name": "fee",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   },
   {
    "name": "depositId",
    "type": "uint256",
    "indexed": false,
    "internalType": "uint256"
   }
  ],
  "anonymous": false
 },
 {
  "type": "error",
  "name": "BadLeafFee",
  "inputs": []
 },
 {
  "type": "error",
  "name": "BadSweep",
  "inputs": []
 },
 {
  "type": "error",
  "name": "CommitmentMismatch",
  "inputs": []
 },
 {
  "type": "error",
  "name": "FeeTooHigh",
  "inputs": []
 },
 {
  "type": "error",
  "name": "InsufficientBalance",
  "inputs": []
 },
 {
  "type": "error",
  "name": "NotApproved",
  "inputs": []
 },
 {
  "type": "error",
  "name": "RefundTooEarly",
  "inputs": [
   {
    "name": "refundableAt",
    "type": "uint256",
    "internalType": "uint256"
   }
  ]
 },
 {
  "type": "error",
  "name": "TransferFailed",
  "inputs": []
 },
 {
  "type": "error",
  "name": "UnknownDeposit",
  "inputs": []
 }
] as const;
