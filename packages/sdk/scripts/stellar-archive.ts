// Run the Stellar pool event archiver once (testnet). Fetches every pool event
// from the deploy ledger (first run) or from the archive's resume cursor
// (later runs) to the RPC tip, merges append-only, verifies leaf/root
// integrity, and stores the archive durably.
//
//   node scripts/stellar-archive.ts            # extend the archive
//   node scripts/stellar-archive.ts --check    # also re-fetch the full history
//                                              # from RPC and compare counts/root
//   node scripts/stellar-archive.ts --store=supabase
//       # extend the Supabase tables instead (BATIN_STELLAR_ARCHIVE_SUPABASE_URL
//       # and _KEY), starting from the local file as seed if Supabase is behind
//
// Storage: a local JSON file (atomic tmp+rename), default
// .data/stellar-events/<pool>.json under the CWD, override with
// BATIN_STELLAR_ARCHIVE_FILE. In deployment the same core runs in the web app
// against a private Vercel Blob store (apps/web/lib/server/stellar-archive.ts,
// BATIN_STELLAR_ARCHIVE_BLOB_TOKEN); this script is the dev/manual path and
// the seed for the first archive copy. Public chain data only; no keys.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  STELLAR_TESTNET_POOL,
  STELLAR_TESTNET_DEPLOY_LEDGER,
  extendStellarArchive,
  fetchRawStellarPoolEvents,
  stellarArchiveIntegrity,
  type StellarArchive,
  type StellarArchiveStore,
} from "../src/stellar-archive/index.ts";
import { preferNewestStore, supabaseStellarArchiveStore } from "../src/stellar-archive/supabase.ts";

const file =
  process.env.BATIN_STELLAR_ARCHIVE_FILE ||
  join(process.cwd(), ".data", "stellar-events", `${STELLAR_TESTNET_POOL}.json`);

const fileStore: StellarArchiveStore = {
  async read() {
    try {
      return JSON.parse(await readFile(file, "utf8")) as StellarArchive;
    } catch {
      return null;
    }
  },
  async write(archive) {
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(archive), { mode: 0o600 });
    await rename(tmp, file);
  },
};

const useSupabase = process.argv.includes("--store=supabase");
let store = fileStore;
if (useSupabase) {
  const url = process.env.BATIN_STELLAR_ARCHIVE_SUPABASE_URL;
  const key = process.env.BATIN_STELLAR_ARCHIVE_SUPABASE_KEY;
  if (!url || !key) throw new Error("--store=supabase needs BATIN_STELLAR_ARCHIVE_SUPABASE_URL and _KEY");
  store = preferNewestStore(supabaseStellarArchiveStore({ url, key, pool: STELLAR_TESTNET_POOL }), fileStore);
}

const rpcUrl = process.env.BATIN_STELLAR_RPC_URL || undefined;
const result = await extendStellarArchive(store, { rpcUrl });
const a = result.archive;
console.log(
  JSON.stringify(
    {
      store: useSupabase ? "supabase" : file,
      pool: a.pool,
      deployLedger: a.deployLedger,
      fetchedFromLedger: result.fetchedFromLedger,
      latestLedger: result.latestLedger,
      oldestLedger: result.oldestLedger,
      toLedger: a.toLedger,
      addedEvents: result.addedEvents,
      wrote: result.wrote,
      integrity: a.integrity,
    },
    null,
    2,
  ),
);

if (process.argv.includes("--check")) {
  // Independent full re-fetch from the deploy ledger (only possible while RPC
  // retention still covers it) and compare against what was archived.
  const fresh = await fetchRawStellarPoolEvents({
    rpcUrl,
    fromLedger: STELLAR_TESTNET_DEPLOY_LEDGER,
  });
  const freshIntegrity = stellarArchiveIntegrity(fresh.events);
  const archivedIds = new Set(a.events.map((e) => e.id));
  const missing = fresh.events.filter((e) => !archivedIds.has(e.id));
  console.log(
    JSON.stringify(
      {
        check: {
          rpcEventCount: fresh.events.length,
          archivedEventCount: a.events.length,
          missingFromArchive: missing.length,
          rpcLeafCount: freshIntegrity.leafCount,
          archivedLeafCount: a.integrity.leafCount,
          rpcComputedRoot: freshIntegrity.computedRoot,
          archivedComputedRoot: a.integrity.computedRoot,
          rootsEqual: freshIntegrity.computedRoot === a.integrity.computedRoot,
          rootMatchesPool: a.integrity.rootMatches,
        },
      },
      null,
      2,
    ),
  );
  if (missing.length || freshIntegrity.computedRoot !== a.integrity.computedRoot)
    process.exitCode = 1;
}
