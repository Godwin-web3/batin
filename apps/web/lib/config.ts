// Public, non-secret deployment facts. Testnet only. The relayer and ASP keys live in Vercel env vars.
export const NETWORK = {
  name: "Sei Atlantic-2",
  chainId: 1328,
  rpc: "https://evm-rpc-testnet.sei-apis.com",
  explorer: "https://testnet.seiscan.io",
  faucet: "https://testnet.dashboard.sei.io/faucet",
  usdcFaucet: "https://faucet.circle.com",
} as const;

export const CONTRACTS = {
  pool: "0x5cCd205EED235d74f31A3c350Ece94AF11E07E72",
  verifier: "0x7dd09F80AF704A475caaDB45cB723C1F944B44F1",
  poseidon: "0x7E2364aF14A317EdCc107ECbC64C6BeD10A62614",
  usdc: "0x4fCF1784B31630811181f670Aea7A7bEF803eaED",
  aspPoster: "0x0D95C73Fb35C8a42b4A812F7E9cc142cB9436D6c",
  /** BatinNames on Atlantic-2. The name and the receive address are public. The sender is not stored. */
  names: "0x77d98db7E14250E6E753B40DD2e0614725269687",
  /** First block that can contain a BatinNames log. */
  namesFromBlock: 284915289,
  deployBlock: 284163530,
} as const;

export const DEPLOY_TXS = {
  pool: "0x26c382f196fcad1ece0ce6559b18a75334ce5bd800326b97ca7446f6ba6df916",
  verifier: "0xd492398a67e0adb06460a3822e16d81730b2574f2fb42c8a508a229ccac7a05a",
  poseidon: "0xb64d0407a884c71eb83fee89ff837e5f97ad73469a49e4046b911b10f5e30056",
} as const;

export const ASSETS = {
  1: { id: 1n, symbol: "SEI", name: "Sei", decimals: 18, minUnshieldFee: 10n ** 16n, presets: ["0.1", "0.5", "1", "5"] },
  2: { id: 2n, symbol: "USDC", name: "USD Coin (testnet)", decimals: 6, minUnshieldFee: 50_000n, presets: ["1", "5", "10", "50"] },
} as const;
export type AssetId = 1 | 2;

export const addr = (a: string) => `${NETWORK.explorer}/address/${a}`;
export const txUrl = (h: string) => `${NETWORK.explorer}/tx/${h}`;
export const SITE = { name: "Batin", tagline: "Money with an inner side." } as const;
