// Solver seed separation (audit 2026-12-22, Sei/Stellar custody).
//
// Before: ONE 32-byte seed derived everything -- quote invoice receiving
// keys (Sei watcher / CCTP / private modes), Sei + Stellar shield-address
// operator accounts (custody of in-flight shield deposits), the shield
// proving wallet, and private-Stellar note blindings. One seed leak =
// every in-flight quote + every shield deposit in custody.
//
// After: three seeds, one job each.
//   quote    SOLVER_SEED_HEX/FILE            invoice keys + blindings
//   custody  SOLVER_CUSTODY_SEED_HEX/FILE    Sei/Stellar shield operators
//   prover   SOLVER_PROVER_SEED_HEX/FILE     shield proving wallet
//   legacyCustody SOLVER_CUSTODY_SEED_LEGACY_HEX/FILE
//            previous custody seed, sweep-only during rotation so funds
//            at old Sei/Stellar shield addresses still sweep (see
//            docs/key-rotation.md). Never used for new registrations.
//
// Outside production, custody/prover fall back to the quote seed with a
// loud warning (current testnet deployment keeps running). In production
// all three must be present and pairwise distinct, and legacyCustody (if
// set) must differ from custody/prover; it may equal the quote seed only
// because pre-split custody derived from it (sweep-only migration).
// Seed values are never logged; health
// reports only separation booleans.
import fs from "node:fs";
import { isProductionEnv } from "./keys.ts";

export interface SeedSource {
  hex: string | null;
  file: string | null;
}

export interface SolverSeeds {
  quote: SeedSource;
  custody: SeedSource;
  prover: SeedSource;
  legacyCustody: SeedSource;
  production: boolean;
}

export function loadSeedConfig(env: Record<string, string | undefined>): SolverSeeds {
  const src = (prefix: string): SeedSource => ({
    hex: env[`${prefix}_HEX`] || null,
    file: env[`${prefix}_FILE`] || null,
  });
  return {
    quote: src("SOLVER_SEED"),
    custody: src("SOLVER_CUSTODY_SEED"),
    prover: src("SOLVER_PROVER_SEED"),
    legacyCustody: src("SOLVER_CUSTODY_SEED_LEGACY"),
    production: isProductionEnv(env),
  };
}

/** Load one 32-byte seed from hex env or a file containing hex. Never logged. */
export function loadSeed(source: SeedSource, label: string): Uint8Array {
  if (source.hex && source.file) {
    throw new Error(`${label}: set only one of the hex env or the seed file, not both.`);
  }
  let raw: string | null = null;
  if (source.hex) raw = source.hex.trim();
  else if (source.file) {
    const mode = fs.statSync(source.file).mode & 0o777;
    if (mode & 0o077) {
      throw new Error(`${label}: seed file ${source.file} is group/world-readable (mode ${mode.toString(8)}); chmod 600 it.`);
    }
    raw = fs.readFileSync(source.file, "utf8").trim();
  }
  if (!raw) throw new Error(`${label} seed is not set (32-byte hex env or 0600 file). Refusing to start.`);
  const hex = raw.startsWith("0x") ? raw.slice(2) : raw;
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error(`${label} seed must be 32 bytes of hex. Refusing to start.`);
  }
  return new Uint8Array(Buffer.from(hex, "hex"));
}

export function seedEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export interface ResolvedSeeds {
  quote: Uint8Array;
  custody: Uint8Array;
  prover: Uint8Array;
  legacyCustody: Uint8Array | null;
  /** True when custody/prover are their own seeds (not quote fallback). */
  separated: boolean;
}

const warned = new Set<string>();

/**
 * Resolve the three seeds with production fail-closed separation.
 * `need` limits which seeds a component actually loads, so a quotes-only
 * process is not forced to hold the custody seed (least privilege): pass
 * only the roles being wired. Distinctness is checked across every seed
 * that is present in env, even ones not loaded here, when in production.
 */
export function resolveSeeds(
  seeds: SolverSeeds,
  need: readonly ("quote" | "custody" | "prover")[],
): ResolvedSeeds {
  const present = (s: SeedSource) => Boolean(s.hex || s.file);
  if (seeds.production) {
    for (const role of need) {
      if (!present(seeds[role])) {
        throw new Error(
          `Production: ${role} seed is not set. Quote/custody/prover seeds must be ` +
          `separate in production (SOLVER_SEED_*, SOLVER_CUSTODY_SEED_*, SOLVER_PROVER_SEED_*).`,
        );
      }
    }
  }
  const load = (role: "quote" | "custody" | "prover"): Uint8Array => {
    if (present(seeds[role])) return loadSeed(seeds[role], role);
    if (role === "quote") return loadSeed(seeds.quote, "quote"); // throws with label
    if (!warned.has(role)) {
      warned.add(role);
      console.warn(
        `WARNING seed-separation: ${role} seed unset, falling back to the quote seed. ` +
        `Set SOLVER_${role.toUpperCase()}_SEED_FILE (see docs/key-rotation.md).`,
      );
    }
    return loadSeed(seeds.quote, "quote");
  };
  const quote = load("quote");
  const custody = need.includes("custody") ? load("custody") : quote;
  const prover = need.includes("prover") ? load("prover") : quote;
  const legacyCustody = present(seeds.legacyCustody)
    ? loadSeed(seeds.legacyCustody, "legacyCustody")
    : null;
  const separated =
    present(seeds.custody) && present(seeds.prover) &&
    !seedEqual(custody, quote) && !seedEqual(prover, quote) && !seedEqual(custody, prover);
  if (seeds.production) {
    // Check every present seed pairwise, not only loaded ones: a custody
    // seed equal to the quote seed in env is a misconfiguration even if
    // this process does not load custody.
    const all: [string, Uint8Array][] = [["quote", quote]];
    if (present(seeds.custody)) all.push(["custody", loadSeed(seeds.custody, "custody")]);
    if (present(seeds.prover)) all.push(["prover", loadSeed(seeds.prover, "prover")]);
    if (legacyCustody) all.push(["legacyCustody", legacyCustody]);
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        // Migration exception: pre-split custody derived from the quote
        // seed, so legacyCustody (sweep-only) may equal the unchanged
        // quote seed during rotation. It must still differ from the
        // current custody and prover seeds.
        if (all[i][0] === "quote" && all[j][0] === "legacyCustody") continue;
        if (seedEqual(all[i][1], all[j][1])) {
          throw new Error(
            `Production: ${all[i][0]} seed equals ${all[j][0]} seed. ` +
            `Seeds must be pairwise distinct (docs/key-rotation.md).`,
          );
        }
      }
    }
  }
  return { quote, custody, prover, legacyCustody, separated };
}
