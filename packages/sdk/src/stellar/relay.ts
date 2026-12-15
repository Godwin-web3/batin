// Sponsored Stellar transact: serialization shared by browser wallet and
// solver relay. Proof binds recipient/amount/fee/relayer; relay only pays XLM.
import * as StellarSdk from "@stellar/stellar-sdk";
import { FIELD } from "../constants.ts";
import type { StellarBuiltTx, StellarProvedTx } from "./joinsplit.ts";

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: unknown, len: number, what: string): Uint8Array => {
  if (typeof s !== "string" || s.length !== len * 2 || !/^[0-9a-fA-F]+$/.test(s))
    throw new TypeError(`bad ${what}`);
  return Uint8Array.from(s.match(/../g)!.map((h) => parseInt(h, 16)));
};
const field = (s: unknown, what: string): bigint => {
  if (typeof s !== "string" || !/^\d+$/.test(s)) throw new TypeError(`bad ${what}`);
  const v = BigInt(s);
  if (v >= FIELD) throw new TypeError(`${what} not canonical`);
  return v;
};
const signed = (s: unknown, what: string): bigint => {
  if (typeof s !== "string" || !/^-?\d+$/.test(s)) throw new TypeError(`bad ${what}`);
  const v = BigInt(s);
  if (v > 2n ** 127n - 1n || v < -(2n ** 127n)) throw new TypeError(`${what} out of i128`);
  return v;
};
const addr = (s: unknown, what: string): string | null => {
  if (s === null || s === undefined) return null;
  if (typeof s !== "string") throw new TypeError(`bad ${what}`);
  // G... account or C... contract, checksum-checked
  try { StellarSdk.StrKey.decodeEd25519PublicKey(s); return s; } catch {}
  try { StellarSdk.StrKey.decodeContract(s); return s; } catch {}
  throw new TypeError(`bad ${what}`);
};

export interface StellarRelayTx {
  built: {
    plan: { extAmount: bigint; fee: bigint; publicAssetId: bigint; recipient: string | null; relayer: string | null };
    witness: { root: bigint; nullifiers: [bigint, bigint]; commitments: [bigint, bigint] };
    ciphertexts: [Uint8Array, Uint8Array];
  };
  proved: StellarProvedTx;
}

export function stellarProvedTxToJSON(built: StellarBuiltTx, proved: StellarProvedTx) {
  return {
    v: 1,
    proofA: hex(proved.proofA), proofB: hex(proved.proofB), proofC: hex(proved.proofC),
    root: built.witness.root.toString(),
    nullifiers: built.witness.nullifiers.map(String),
    commitments: built.witness.commitments.map(String),
    extAmount: built.plan.extAmount.toString(),
    fee: (built.plan.fee ?? 0n).toString(),
    publicAssetId: built.plan.publicAssetId.toString(),
    recipient: built.plan.recipient ?? null,
    relayer: built.plan.relayer ?? null,
    ciphertexts: built.ciphertexts.map(hex),
  };
}

export function stellarProvedTxFromJSON(body: unknown): StellarRelayTx {
  const j = body as Record<string, unknown>;
  if (!j || typeof j !== "object" || j.v !== 1) throw new TypeError("not a stellar proved tx");
  const pair = (v: unknown, what: string): [bigint, bigint] => {
    if (!Array.isArray(v) || v.length !== 2) throw new TypeError(`bad ${what}`);
    return [field(v[0], what), field(v[1], what)];
  };
  if (!Array.isArray(j.ciphertexts) || j.ciphertexts.length !== 2) throw new TypeError("bad ciphertexts");
  const cts = j.ciphertexts.map((c) => {
    if (typeof c !== "string" || c.length % 2 || c.length > 4096 || !/^[0-9a-fA-F]*$/.test(c))
      throw new TypeError("bad ciphertext");
    return Uint8Array.from((c.match(/../g) ?? []).map((h) => parseInt(h, 16)));
  }) as [Uint8Array, Uint8Array];
  return {
    built: {
      plan: {
        extAmount: signed(j.extAmount, "extAmount"),
        fee: signed(j.fee, "fee"),
        publicAssetId: field(j.publicAssetId, "publicAssetId"),
        recipient: addr(j.recipient, "recipient"),
        relayer: addr(j.relayer, "relayer"),
      },
      witness: {
        root: field(j.root, "root"),
        nullifiers: pair(j.nullifiers, "nullifiers"),
        commitments: pair(j.commitments, "commitments"),
      },
      ciphertexts: cts,
    },
    proved: {
      proofA: unhex(j.proofA, 64, "proofA"),
      proofB: unhex(j.proofB, 128, "proofB"),
      proofC: unhex(j.proofC, 64, "proofC"),
      publicSignals: [], proveMs: 0,
    },
  };
}
