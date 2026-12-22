// Starts the testnet relayer. Env: RELAYER_KEY_FILE (required), PORT (8787), ASP=1 to auto-approve
// pending deposits every 30 s (testnet ASP poster must be this key). TESTNET ONLY.
import { publicClient, DEPLOYMENT } from "../../sdk/src/chain.ts";
import { createRelayer } from "./server.ts";
import { viemChain } from "./viem-chain.ts";
import { DEFAULT_LIMITS } from "./policy.ts";

const keyFile = process.env.RELAYER_KEY_FILE;
if (!keyFile) throw new Error("set RELAYER_KEY_FILE");
const client = publicClient();
if ((await client.getChainId()) !== 1328) throw new Error("testnet (1328) only");
const { chain, address, approvePending } = viemChain(client, keyFile, DEPLOYMENT.pool);
const { server } = createRelayer({
  cfg: { relayer: address, chainId: DEPLOYMENT.chainId, pool: DEPLOYMENT.pool, minUnshieldFee: { "1": 10n ** 16n, "2": 50_000n, "3": 50_000n, "4": 75_000_000n }, ...DEFAULT_LIMITS },
  chain, log: (m) => console.log(new Date().toISOString(), m),
});
const port = Number(process.env.PORT ?? 8787);
server.listen(port, "127.0.0.1", () => console.log(`batin relayer ${address} on 127.0.0.1:${port} (testnet)`));
if (process.env.ASP === "1") {
  setInterval(() => approvePending().then((r) => r.hash && console.log("approved", r.ids, r.hash)).catch((e) => console.error("asp", e.message)), 30_000);
}
