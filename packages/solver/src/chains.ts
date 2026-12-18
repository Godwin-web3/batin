// Destination chains for cross-chain claims. Testnets only.
//
// Base Sepolia is enabled by default. The other chains are present in config
// but stay disabled until the operator configures USDC inventory for them
// (INVENTORY_<chainId> env var, in USDC base units). A chain is only ever
// shown as available when it is enabled AND the solver holds inventory there.

export interface ChainConfig {
  chainId: number;
  name: string;
  asset: string;
  usdcAddress: string;
  defaultRpcUrl: string;
  explorerUrl: string;
  enabledByDefault: boolean;
}

export const CHAINS: ChainConfig[] = [
  {
    chainId: 84532,
    name: "Base Sepolia",
    asset: "USDC",
    usdcAddress: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    defaultRpcUrl: "https://sepolia.base.org",
    explorerUrl: "https://sepolia.basescan.org",
    enabledByDefault: true,
  },
  {
    chainId: 421614,
    name: "Arbitrum Sepolia",
    asset: "USDC",
    usdcAddress: "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d",
    defaultRpcUrl: "https://sepolia-rollup.arbitrum.io/rpc",
    explorerUrl: "https://sepolia.arbiscan.io",
    enabledByDefault: false,
  },
  {
    chainId: 11155420,
    name: "OP Sepolia",
    asset: "USDC",
    usdcAddress: "0x5fd84259d66Cd46123540766Be93DFE6D43130D7",
    defaultRpcUrl: "https://sepolia.optimism.io",
    explorerUrl: "https://sepolia-optimism.etherscan.io",
    enabledByDefault: false,
  },
  {
    chainId: 80002,
    name: "Polygon Amoy",
    asset: "USDC",
    usdcAddress: "0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582",
    defaultRpcUrl: "https://rpc-amoy.polygon.technology",
    explorerUrl: "https://amoy.polygonscan.com",
    enabledByDefault: false,
  },
  {
    chainId: 11155111,
    name: "Ethereum Sepolia",
    asset: "USDC",
    usdcAddress: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
    defaultRpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
    explorerUrl: "https://sepolia.etherscan.io",
    enabledByDefault: false,
  },
  {
    // Private-elysium quotes only (solver inventory MockUSDC). Public payout
    // stays disabled: MockUSDC has no value and there is no CCTP route.
    chainId: 99801,
    name: "Elysium Testnet",
    asset: "MockUSDC",
    usdcAddress: "0x6A57A748771f2d499E4B499B51075feB382218A2",
    defaultRpcUrl: "https://testnet-rpc.elysium.kinetiq.xyz",
    explorerUrl: "https://elysium.kinetiq.xyz/testnet-explorer",
    enabledByDefault: false,
  },
  {
    // Private-bnb quotes only (solver inventory MockUSDC). Public payout
    // stays disabled: MockUSDC has no value and CCTP does not serve BNB.
    chainId: 97,
    name: "BNB Smart Chain Testnet",
    asset: "MockUSDC",
    usdcAddress: "0x6A57A748771f2d499E4B499B51075feB382218A2",
    defaultRpcUrl: "https://bsc-testnet-rpc.publicnode.com",
    explorerUrl: "https://testnet.bscscan.com",
    enabledByDefault: false,
  },
  {
    // Private-celo quotes only (solver inventory of real Celo Sepolia
    // testnet USDC, counted like Base). Public payout stays disabled
    // unless inventory is configured for the chain.
    chainId: 11142220,
    name: "Celo Sepolia Testnet",
    asset: "USDC",
    usdcAddress: "0x01C5C0122039549AD1493B8220cABEdD739BC44E",
    defaultRpcUrl: "https://forno.celo-sepolia.celo-testnet.org",
    explorerUrl: "https://celo-sepolia.blockscout.com",
    enabledByDefault: false,
  },
];

export function chainById(chainId: number | string): ChainConfig | null {
  return CHAINS.find((c) => c.chainId === Number(chainId)) ?? null;
}
