// Depth-27 candidate proving artifacts: real binaries in build/ (shield
// dummy-only circuit, 16,006 constraints), hash-pinned. Legacy depth-20
// artifacts for deployed testnet pools live in legacy-depth20/ — never mix.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const BUILD = new URL("../build/", import.meta.url).pathname;

function pinned(rel: string, sha256: string): string {
  const path = join(BUILD, rel);
  const sha = createHash("sha256").update(readFileSync(path)).digest("hex");
  if (sha !== sha256) throw new Error(`depth27 ${rel} hash mismatch: ${sha}`);
  return path;
}

export const WASM = pinned(
  "main_joinsplit_js/main_joinsplit.wasm",
  "7c26260c970cf3f33cfdf66965ce172d0741ac68d779d6d24a8af7df1e387618",
);
export const ZKEY = pinned(
  "joinsplit_final.zkey",
  "150be03d53c9420ad632aaf8bf251d7bfc8f9b68bf6e72329d88ea8660a7faab",
);
