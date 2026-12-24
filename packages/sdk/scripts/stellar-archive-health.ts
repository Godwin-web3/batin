// Alarm for the Stellar event archive: fails (exit 1) when an archive copy
// trails the chain tip by more than a day. Soroban RPC keeps ~7 days of
// events, so a day behind is the moment to act, not the moment history is lost.
//
//   node scripts/stellar-archive-health.ts <meta-url>   # e.g. https://batin.online/api/stellar-events/v1?meta=1
//   node scripts/stellar-archive-health.ts --file <path>
//
// Public data only: reads the archive's coverage and the RPC tip.
import { readFile } from "node:fs/promises";
import { STELLAR_TESTNET_RPC_URL } from "../src/stellar-archive/index.ts";

const args = process.argv.slice(2);
// ~5s ledgers: 17,280 ledgers is about a day.
const maxLag = Number(process.env.BATIN_STELLAR_ARCHIVE_MAX_LAG_LEDGERS || 17_280);
const rpcUrl = process.env.BATIN_STELLAR_RPC_URL || STELLAR_TESTNET_RPC_URL;

let source: string;
let toLedger: number;
if (args[0] === "--file") {
  source = args[1];
  toLedger = JSON.parse(await readFile(source, "utf8")).toLedger;
} else {
  source = args[0];
  const res = await fetch(source, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`archive meta ${source}: HTTP ${res.status}`);
  toLedger = (await res.json()).toLedger;
}
if (!Number.isInteger(toLedger)) throw new Error(`archive meta from ${source} has no toLedger`);

const tip = await fetch(rpcUrl, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestLedger" }),
});
const latestLedger = (await tip.json()).result?.sequence;
if (!Number.isInteger(latestLedger)) throw new Error("Stellar RPC getLatestLedger returned no sequence");

const lag = Math.max(0, latestLedger - toLedger);
const hoursBehind = Math.round((lag * 5) / 360) / 10;
console.log(JSON.stringify({ source, toLedger, latestLedger, lag, hoursBehind, stale: lag > maxLag }));
if (lag > maxLag) {
  console.error(
    `Stellar archive is ${hoursBehind}h behind (${lag} ledgers) at ${source}. ` +
      "RPC keeps ~7 days of events; extend it before that window passes its end.",
  );
  process.exitCode = 1;
}
