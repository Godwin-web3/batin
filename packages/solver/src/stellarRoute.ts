// Pure private-Stellar route logic: fee math, CCTP message verification,
// Sei burn-args safeguards, deterministic note derivation/encryption.
// No network, no secrets beyond the solver seed passed in.
// Ported from the phase-2 spike route (batin-stellar-spike/route/src/core.mjs
// + cctp/cctp-stellar.mjs), proven live on testnet 2026-12-15; the executor
// that drives it stage-by-stage is src/privateStellar.ts.
//
// Trust model, stated honestly (TRUST_DISCLOSURE ships in every quote):
// not trustless. After the receiver claims on Sei, the Batin solver/relayer
// is trusted to burn on Sei, mint on Stellar, shield into the pool and
// ASP-approve. Between mint_and_forward and cctp_shield the USDC sits in the
// relayer's Stellar account; the pool does not verify the Circle attestation
// on-chain (cctp_shield is relayer-gated, no proof). No on-chain refund if
// the relayer stalls — mitigations are the HMAC-signed quote (evidence),
// small limits, stage-persisted ledger, and reconciliation parking instead
// of blind retries. Circle + relayer see amount and timing; the shielded
// note hides the receiver; the solver never learns the sender and the
// claim-link secret never leaves the receiver's device.

import { hkdfSync } from "node:crypto";
import * as StellarSdk from "@stellar/stellar-sdk";
import { FIELD } from "../../sdk/src/constants.ts";
import { decodeAddress } from "../../sdk/src/keys.ts";
import {
  encryptNoteStellar, selfCheckStellar, KIND_NOTE,
} from "../../sdk/src/noteenc.ts";
import { noteCommitment, type Note } from "../../sdk/src/poseidon.ts";
import { bytesToHex, toBE } from "../../sdk/src/bytes.ts";
import { ASSET_USDC } from "../../sdk/src/constants.ts";
import {
  localStellarBindingSignals,
} from "../../sdk/src/stellar/binding.ts";
import { SolverError } from "./errors.ts";

export const SEI_DOMAIN = 16;
export const STELLAR_DOMAIN = 27;
export const STELLAR_POOL_ID = "CBS5ID4Y7X4GMMDOBPVRWV7AYHMALE5ZJ7ZIP75S4WQUO5BZYD4CP6K5";
export const STELLAR_FORWARDER_ID = "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ";
// CctpForwarder raw 32-byte contract-id payload (proven).
export const FORWARDER_BYTES32 =
  "0x3de86ac50b47eaf2840fe23e48179551660fd1072fba6f445d4a6bd7af4ab93e";
// Header recipient = destination TokenMessengerMinter contract-id payload
// (CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP); header sender =
// Sei TokenMessengerV2 left-padded. Verified against the live attested
// message 2026-12-15: recipient is TMM, NOT the forwarder —
// destinationCaller and body mintRecipient are the forwarder pins.
export const TMM_BYTES32 =
  "0xda6f9ee0786c812344d82817ef19b648b4af120f8bd10bf658e6b99eacff24b8";
export const SEI_MESSENGER_BYTES32 =
  "0x0000000000000000000000008fe6b999dc680ccfdd5bf7eb0974218be2542daa";
export const SEI_TOKEN_MESSENGER_V2 = "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA";

export const STELLAR_TRUST_DISCLOSURE =
  "Testnet only, unaudited. This is NOT trustless: after your Sei claim, the " +
  "Batin solver/relayer is trusted to burn on Sei, mint on Stellar, shield " +
  "into the Stellar pool and ASP-approve your note. Between the Stellar mint " +
  "and the shield the USDC sits in the relayer's account; the pool does not " +
  "verify the Circle attestation on-chain. There is no on-chain refund if " +
  "the relayer does not complete the route. Circle and the relayer see the " +
  "amount and timing; the shielded note hides the receiver. The solver " +
  "never learns the sender and the claim-link secret never leaves your device.";

export interface StellarRouteConfig {
  minClaim6: bigint;
  maxClaim6: bigint;
  serviceFee6: bigint;
  feeCap6: bigint;
  finality: number;
}

export const STELLAR_ROUTE_DEFAULTS: StellarRouteConfig = {
  minClaim6: 100_000n, // 0.1 USDC
  maxClaim6: 100_000_000n, // 100 USDC = pool max_deposit_usdc
  serviceFee6: 0n,
  feeCap6: 500_000n, // 0.5 USDC cap on quoted CCTP fee, like CCTP_FEE_CAP_USDC
  finality: 1000,
};

export interface StellarQuotePricing {
  amount6: bigint;
  minimumFeeBps: number;
  cctpFee6: bigint;
  serviceFee6: bigint;
  fee6: bigint;
  payout6: bigint;
  payout7: bigint;
  maxFee6: bigint;
}

/**
 * Fee math. fee6 = cctpFee6 (Iris minimumFee bps applied to amount, ceil)
 * + serviceFee6. payout6 = amount6 - fee6; payout7 = payout6 * 10 (exact
 * 6->7 conversion, phase-1 proven). maxFee6 for the burn is exactly the
 * quoted cctpFee6: feeExecuted can then never exceed the quote, so the mint
 * always covers the note; any fee slack + service fee stays with the
 * relayer (disclosed). If Iris raises fees before the burn, the burn
 * reverts on maxFee and the quote must be re-priced — never silently taken
 * from the receiver.
 */
export function computeStellarQuote(input: {
  amount6: bigint;
  minimumFeeBps: number;
  config?: StellarRouteConfig;
}): StellarQuotePricing {
  const config = input.config ?? STELLAR_ROUTE_DEFAULTS;
  const amount6 = BigInt(input.amount6);
  if (amount6 < config.minClaim6) {
    throw new SolverError("AMOUNT_TOO_SMALL",
      `Minimum private-Stellar claim is ${config.minClaim6} base units (6-dec USDC).`);
  }
  if (amount6 > config.maxClaim6) {
    throw new SolverError("AMOUNT_TOO_LARGE",
      `Maximum private-Stellar claim is ${config.maxClaim6} base units (pool deposit cap).`);
  }
  const { minimumFeeBps } = input;
  if (!Number.isInteger(minimumFeeBps) || minimumFeeBps < 0 || minimumFeeBps > 10_000) {
    throw new SolverError("BAD_FEE_QUOTE", "Iris minimumFee bps out of range.", 502);
  }
  const cctpFee6 = (amount6 * BigInt(minimumFeeBps) + 9_999n) / 10_000n;
  if (cctpFee6 > config.feeCap6) {
    throw new SolverError("FEE_TOO_HIGH",
      `CCTP fee ${cctpFee6} exceeds cap ${config.feeCap6}; refusing to quote.`, 503);
  }
  const fee6 = cctpFee6 + config.serviceFee6;
  const payout6 = amount6 - fee6;
  if (payout6 <= 0n) {
    throw new SolverError("AMOUNT_TOO_SMALL", "Amount does not cover the route fee.");
  }
  return {
    amount6, minimumFeeBps, cctpFee6, serviceFee6: config.serviceFee6,
    fee6, payout6, payout7: payout6 * 10n, maxFee6: cctpFee6,
  };
}

// ------------------------------------------------- deterministic note material
// Blindings derive from the solver seed + quote id (invoiceKeys-style), so
// nothing secret is persisted in the ledger and a restart re-derives the
// exact note the quote committed to. Losing the seed already loses every
// one-time receiving note; this adds no new secret to back up.

export function deriveStellarBlindings(
  seed: Uint8Array, quoteId: string,
): { blinding0: bigint; blinding1: bigint } {
  const derive = (which: string): bigint => {
    const okm = hkdfSync(
      "sha256", Buffer.from(seed),
      Buffer.from("batin/v1/stellar-note", "utf8"),
      Buffer.from(`${quoteId}:${which}`, "utf8"), 48,
    );
    return BigInt("0x" + Buffer.from(okm).toString("hex")) % FIELD;
  };
  return { blinding0: derive("0"), blinding1: derive("1") };
}

export interface StellarNoteMaterial {
  commitment0: string;
  commitment1: string;
  notes: [Note, Note];
}

/** The receiver note (payout7) + zero padding note, fixed at quote time.
 *  commitment0 rides in the CCTP hook so the attested message binds the
 *  burn to this exact note. */
export function stellarNoteMaterial(input: {
  seed: Uint8Array;
  quoteId: string;
  receiverBatinAddress: string;
  payout7: bigint;
}): StellarNoteMaterial {
  const decoded = decodeAddress(input.receiverBatinAddress); // throws on bad checksum
  const { blinding0, blinding1 } = deriveStellarBlindings(input.seed, input.quoteId);
  const notes: [Note, Note] = [
    { tokenId: ASSET_USDC, amount: input.payout7, ownerPub: decoded.ownerPub, blinding: blinding0 },
    { tokenId: ASSET_USDC, amount: 0n, ownerPub: decoded.ownerPub, blinding: blinding1 },
  ];
  const hex32 = (x: bigint): string => "0x" + bytesToHex(toBE(x, 32));
  return {
    commitment0: hex32(noteCommitment(notes[0])),
    commitment1: hex32(noteCommitment(notes[1])),
    notes,
  };
}

/** Encrypt both notes to the receiver's viewPub under the Stellar binding,
 *  with the mandatory sender self-check. Commitments must match the quote. */
export function encryptStellarNotes(input: {
  seed: Uint8Array;
  quoteId: string;
  receiverBatinAddress: string;
  payout7: bigint;
  poolId: string;
  commitment0: string;
  commitment1: string;
  binding?: { chainSignal: bigint; poolSignal: bigint };
}): { enc0: Uint8Array; enc1: Uint8Array } {
  const decoded = decodeAddress(input.receiverBatinAddress);
  const { notes, commitment0, commitment1 } = stellarNoteMaterial(input);
  if (commitment0.toLowerCase() !== input.commitment0.toLowerCase() ||
      commitment1.toLowerCase() !== input.commitment1.toLowerCase()) {
    throw new Error("note commitment drift vs quote; refusing to shield");
  }
  const binding = input.binding ?? localStellarBindingSignals(input.poolId);
  const encs = notes.map((n) => {
    const cm = noteCommitment(n);
    const bind = { chainSignal: binding.chainSignal, poolSignal: binding.poolSignal, cm };
    const pt = { kind: KIND_NOTE, tokenId: ASSET_USDC, amount: n.amount, secret: n.blinding };
    const enc = encryptNoteStellar(pt, decoded.viewPub, bind);
    selfCheckStellar(enc, decoded.viewPub, n.ownerPub, bind, pt);
    return enc.output;
  });
  return { enc0: encs[0], enc1: encs[1] };
}

// ------------------------------------------------- Sei burn safeguards
// mintRecipient AND destinationCaller MUST both be Circle's CctpForwarder
// (raw 32-byte contract-id payload); the real recipient strkey lives ONLY in
// hook data. Wrong encoding = permanently unrecoverable funds (Circle docs).
// This builder refuses any deviation instead of trusting callers.

const safeguard = (m: string): never => {
  throw new Error(`CCTP-Stellar safeguard: ${m}`);
};

/** Raw 32-byte payload of a Stellar contract strkey (C...), as 0x bytes32. */
export function contractStrkeyToBytes32(strkey: string): string {
  if (typeof strkey !== "string" || !strkey.startsWith("C")) {
    safeguard(`expected contract strkey C..., got ${String(strkey).slice(0, 8)}...`);
  }
  let raw: Uint8Array;
  try {
    raw = StellarSdk.StrKey.decodeContract(strkey);
  } catch {
    return safeguard("invalid contract strkey checksum/encoding");
  }
  if (raw.length !== 32) safeguard(`contract payload must be 32 bytes, got ${raw.length}`);
  return "0x" + Buffer.from(raw).toString("hex");
}

export function validateForwardRecipient(strkey: string, forwarderId: string): string {
  if (typeof strkey !== "string" || strkey.length < 56) {
    safeguard("forwardRecipient must be a full strkey");
  }
  const kind = strkey[0];
  try {
    if (kind === "G") StellarSdk.StrKey.decodeEd25519PublicKey(strkey);
    else if (kind === "C") StellarSdk.StrKey.decodeContract(strkey);
    else if (kind === "M") StellarSdk.StrKey.decodeMed25519PublicKey(strkey);
    else safeguard(`forwardRecipient prefix ${kind} not in G/C/M`);
  } catch (e) {
    if ((e as Error).message.startsWith("CCTP")) throw e;
    safeguard("forwardRecipient strkey checksum invalid");
  }
  if (strkey === forwarderId || strkey === STELLAR_FORWARDER_ID) {
    safeguard("forwardRecipient must not be the CctpForwarder itself (funds would loop/stick)");
  }
  return strkey;
}

/**
 * Hook layout (Circle Stellar hook format):
 *  bytes 0..23  magic, all zero
 *  bytes 24..27 version uint32 BE = 0
 *  bytes 28..31 L uint32 BE = byte length of forwardRecipient strkey (ASCII)
 *  bytes 32..32+L-1  forwardRecipient strkey ASCII
 *  bytes 32+L..      integrator payload (Batin: 32-byte note commitment0)
 */
export function buildStellarHookData(input: {
  forwardRecipient: string;
  commitment?: string | null;
  forwarderId?: string;
}): string {
  const forwarderId = input.forwarderId ?? STELLAR_FORWARDER_ID;
  validateForwardRecipient(input.forwardRecipient, forwarderId);
  const rec = Buffer.from(input.forwardRecipient, "ascii");
  let payload = Buffer.alloc(0);
  if (input.commitment != null) {
    const hex = input.commitment.replace(/^0x/, "");
    if (!/^[0-9a-fA-F]{64}$/.test(hex)) safeguard("commitment must be exactly 32 bytes hex");
    payload = Buffer.from(hex, "hex");
  }
  const head = Buffer.alloc(32);
  head.writeUInt32BE(0, 24);
  head.writeUInt32BE(rec.length, 28);
  return "0x" + Buffer.concat([head, rec, payload]).toString("hex");
}

export function parseStellarHookData(hookDataHex: string): {
  version: number; forwardRecipient: string; trailing: string;
} {
  const b = Buffer.from(hookDataHex.replace(/^0x/, ""), "hex");
  if (b.length < 32) safeguard("hook too short");
  if (!b.subarray(0, 24).every((x) => x === 0)) safeguard("hook magic bytes 0..23 must be zero");
  const version = b.readUInt32BE(24);
  if (version !== 0) safeguard(`hook version must be 0, got ${version}`);
  const len = b.readUInt32BE(28);
  if (b.length < 32 + len) safeguard("hook truncated before end of forwardRecipient");
  const forwardRecipient = b.subarray(32, 32 + len).toString("ascii");
  validateForwardRecipient(forwardRecipient, STELLAR_FORWARDER_ID);
  return {
    version, forwardRecipient,
    trailing: "0x" + b.subarray(32 + len).toString("hex"),
  };
}

export interface StellarBurnArgs {
  amount: bigint;
  destinationDomain: number;
  mintRecipient: string;
  burnToken: string;
  destinationCaller: string;
  maxFee: bigint;
  minFinalityThreshold: number;
  hookData: string;
}

/** Build depositForBurnWithHook args Sei -> Stellar. Refuses non-testnet
 *  forwarder, caller-supplied mintRecipient/destinationCaller overrides,
 *  bad amounts/fees/domain/commitment/recipient. */
export function buildStellarBurnArgs(input: {
  amount6: bigint;
  forwardRecipient: string;
  commitment?: string | null;
  maxFee6?: bigint;
  minFinalityThreshold?: number;
  forwarderId?: string;
  burnToken: string;
  destinationDomain?: number;
  mintRecipient?: string;
  destinationCaller?: string;
}): StellarBurnArgs {
  const forwarderId = input.forwarderId ?? STELLAR_FORWARDER_ID;
  if (forwarderId !== STELLAR_FORWARDER_ID) {
    safeguard("testnet only: forwarder must be the Stellar TESTNET CctpForwarder");
  }
  const destinationDomain = input.destinationDomain ?? STELLAR_DOMAIN;
  if (destinationDomain !== STELLAR_DOMAIN) {
    safeguard(`destinationDomain must be 27 (Stellar), got ${destinationDomain}`);
  }
  const fwd32 = contractStrkeyToBytes32(forwarderId);
  if (fwd32.toLowerCase() !== FORWARDER_BYTES32) {
    safeguard("forwarder bytes32 does not match the pinned testnet payload");
  }
  if (input.mintRecipient !== undefined && input.mintRecipient.toLowerCase() !== fwd32) {
    safeguard("mintRecipient override refused: must equal CctpForwarder bytes32");
  }
  if (input.destinationCaller !== undefined && input.destinationCaller.toLowerCase() !== fwd32) {
    safeguard("destinationCaller override refused: must equal CctpForwarder bytes32");
  }
  const amount6 = BigInt(input.amount6);
  const maxFee6 = BigInt(input.maxFee6 ?? 0n);
  if (amount6 <= 0n) safeguard("amount must be > 0");
  if (maxFee6 < 0n || maxFee6 >= amount6) safeguard("maxFee must be >=0 and < amount");
  const minFinalityThreshold = input.minFinalityThreshold ?? 1000;
  if (![1000, 2000].includes(minFinalityThreshold)) {
    safeguard("minFinalityThreshold must be 1000 (fast) or 2000 (standard)");
  }
  const hookData = buildStellarHookData({
    forwardRecipient: input.forwardRecipient,
    commitment: input.commitment ?? null,
    forwarderId,
  });
  const parsed = parseStellarHookData(hookData);
  if (parsed.forwardRecipient !== input.forwardRecipient) {
    safeguard("hook round-trip recipient mismatch");
  }
  if (input.commitment &&
      parsed.trailing.toLowerCase() !== ("0x" + input.commitment.replace(/^0x/, "")).toLowerCase()) {
    safeguard("hook round-trip commitment mismatch");
  }
  return {
    amount: amount6, destinationDomain, mintRecipient: fwd32,
    burnToken: input.burnToken, destinationCaller: fwd32,
    maxFee: maxFee6, minFinalityThreshold, hookData,
  };
}

// ------------------------------------------------- CCTP message verification
const u32 = (b: Buffer, o: number): number => b.readUInt32BE(o);
const u256 = (b: Buffer, o: number): bigint => BigInt("0x" + b.subarray(o, o + 32).toString("hex"));
const b32 = (b: Buffer, o: number): string => "0x" + b.subarray(o, o + 32).toString("hex");

export interface ParsedCctpMessage {
  version: number;
  sourceDomain: number;
  destinationDomain: number;
  nonce: string;
  sender: string;
  recipient: string;
  destinationCaller: string;
  finalityThresholdExecuted: number;
  bodyVersion: number;
  burnToken: string;
  mintRecipient: string;
  amount6: bigint;
  messageSender: string;
  maxFee6: bigint;
  feeExecuted6: bigint;
  expirationBlock: bigint;
  hookData: string;
}

/** Parse a CCTP V2 message (148-byte header; body layout phase-1 proven). */
export function parseCctpMessage(messageHex: string): ParsedCctpMessage {
  const b = Buffer.from(String(messageHex).replace(/^0x/, ""), "hex");
  if (b.length < 148 + 228) {
    throw new SolverError("BAD_MESSAGE", "CCTP message too short.", 502);
  }
  const body = 148;
  return {
    version: u32(b, 0),
    sourceDomain: u32(b, 4),
    destinationDomain: u32(b, 8),
    nonce: b32(b, 12),
    sender: b32(b, 44),
    recipient: b32(b, 76),
    destinationCaller: b32(b, 108),
    finalityThresholdExecuted: u32(b, 140),
    bodyVersion: u32(b, body),
    burnToken: b32(b, body + 4),
    mintRecipient: b32(b, body + 36),
    amount6: u256(b, body + 68),
    messageSender: b32(b, body + 100),
    maxFee6: u256(b, body + 132),
    feeExecuted6: u256(b, body + 164),
    expirationBlock: u256(b, body + 196),
    hookData: "0x" + b.subarray(body + 228).toString("hex"),
  };
}

/** Stellar forwarder hook: 24B zero magic, u32 version=0, u32 len, strkey, trailing. */
export function parseForwarderHook(hookHex: string): {
  forwardRecipient: string; trailing: string;
} {
  const b = Buffer.from(String(hookHex).replace(/^0x/, ""), "hex");
  if (b.length < 32) throw new SolverError("BAD_HOOK", "Hook too short.", 502);
  if (!b.subarray(0, 24).every((x) => x === 0)) {
    throw new SolverError("BAD_HOOK", "Hook magic nonzero.", 502);
  }
  if (u32(b, 24) !== 0) throw new SolverError("BAD_HOOK", "Hook version nonzero.", 502);
  const len = u32(b, 28);
  if (b.length < 32 + len) throw new SolverError("BAD_HOOK", "Hook truncated.", 502);
  return {
    forwardRecipient: b.subarray(32, 32 + len).toString("ascii"),
    trailing: "0x" + b.subarray(32 + len).toString("hex"),
  };
}

/**
 * Verify an attested message belongs to this quote BEFORE minting. Any
 * mismatch aborts pre-mint (the destinationCaller pin means only the
 * forwarder can ever mint it, to the hook's forwardRecipient).
 */
export function verifyStellarMessageForQuote(
  messageHex: string,
  quote: {
    amountIn: string;
    stellar: { maxFee: string; commitment0: string; relayer: string; payoutAmount7: string };
  },
): ParsedCctpMessage & { hook: { forwardRecipient: string; trailing: string }; mint7: bigint } {
  const m = parseCctpMessage(messageHex);
  const bad = (msg: string): never => {
    throw new SolverError("MESSAGE_MISMATCH", msg, 409);
  };
  if (m.sourceDomain !== SEI_DOMAIN) bad(`sourceDomain ${m.sourceDomain} != 16 (Sei)`);
  if (m.destinationDomain !== STELLAR_DOMAIN) bad(`destinationDomain ${m.destinationDomain} != 27 (Stellar)`);
  if (m.sender.toLowerCase() !== SEI_MESSENGER_BYTES32) bad("message sender is not Sei TokenMessengerV2");
  if (m.recipient.toLowerCase() !== TMM_BYTES32) bad("message recipient is not Stellar TokenMessengerMinter");
  if (m.destinationCaller.toLowerCase() !== FORWARDER_BYTES32) bad("destinationCaller is not CctpForwarder");
  if (m.mintRecipient.toLowerCase() !== FORWARDER_BYTES32) bad("mintRecipient is not CctpForwarder");
  if (m.amount6 !== BigInt(quote.amountIn)) bad(`burn amount ${m.amount6} != quote amountIn ${quote.amountIn}`);
  if (m.maxFee6 !== BigInt(quote.stellar.maxFee)) bad(`maxFee ${m.maxFee6} != quote maxFee ${quote.stellar.maxFee}`);
  if (m.feeExecuted6 > m.maxFee6) bad("feeExecuted exceeds maxFee");
  const hook = parseForwarderHook(m.hookData);
  if (hook.forwardRecipient !== quote.stellar.relayer) {
    bad(`hook forwardRecipient ${hook.forwardRecipient} != relayer ${quote.stellar.relayer}`);
  }
  if (hook.trailing.toLowerCase() !== quote.stellar.commitment0.toLowerCase()) {
    bad("hook commitment does not match quote commitment0");
  }
  const mint7 = (m.amount6 - m.feeExecuted6) * 10n;
  if (mint7 < BigInt(quote.stellar.payoutAmount7)) {
    bad(`mint ${mint7} (7-dec) < note payout ${quote.stellar.payoutAmount7}; abort before mint`);
  }
  return { ...m, hook, mint7 };
}
