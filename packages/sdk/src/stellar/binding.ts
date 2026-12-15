// Stellar binding signals + extDataHash. THE pool contract is authoritative:
// PoolClient fetches binding_signals() and cross-checks this local derivation,
// refusing to prove/submit on mismatch. Definitions (proven live, phase 1/2):
//
//   chainSignal = network_id mod r
//     network_id = SHA-256(network passphrase)  (Soroban env.ledger().network_id())
//   poolSignal  = keccak256(contract_id raw 32 bytes) mod r
//   extDataHash = keccak256(preimage) mod r, preimage =
//     "batin-stellar-extdata-v1" || addr_part(recipient) || addr_part(relayer)
//     || u32be(len(enc0)) || enc0 || u32be(len(enc1)) || enc1
//     addr_part(None)=[0x00], addr_part(Some(a))=[0x01]||XDR(ScVal::Address(a))
// These are proof public inputs 8/9/10 (chainId/pool/extDataHash slots of the
// shared join-split circuit), with Stellar semantics.
import { sha256 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import * as StellarSdk from "@stellar/stellar-sdk";
import { concat, fromBE } from "../bytes.ts";
import { FIELD } from "../constants.ts";

export const STELLAR_TESTNET_PASSPHRASE = StellarSdk.Networks.TESTNET;

export function stellarNetworkId(passphrase: string = STELLAR_TESTNET_PASSPHRASE): Uint8Array {
  return sha256(utf8ToBytes(passphrase));
}

export function stellarChainSignal(passphrase: string = STELLAR_TESTNET_PASSPHRASE): bigint {
  return fromBE(stellarNetworkId(passphrase)) % FIELD;
}

export function stellarContractIdBytes(poolId: string): Uint8Array {
  if (typeof poolId !== "string" || !poolId.startsWith("C")) {
    throw new TypeError(`pool id must be a contract strkey C..., got ${String(poolId).slice(0, 8)}...`);
  }
  const raw = StellarSdk.StrKey.decodeContract(poolId); // throws on bad checksum
  if (raw.length !== 32) throw new TypeError("contract id payload must be 32 bytes");
  return new Uint8Array(raw);
}

export function stellarPoolSignal(poolId: string): bigint {
  return BigInt("0x" + bytesToHex(keccak_256(stellarContractIdBytes(poolId)))) % FIELD;
}

export interface StellarBindingSignals {
  chainSignal: bigint;
  poolSignal: bigint;
  source: "local" | "contract";
}

export function localStellarBindingSignals(
  poolId: string, passphrase: string = STELLAR_TESTNET_PASSPHRASE,
): StellarBindingSignals {
  return { chainSignal: stellarChainSignal(passphrase), poolSignal: stellarPoolSignal(poolId), source: "local" };
}

/** XDR bytes for a Stellar address (G.../C...), ScVal::Address form. */
export function stellarAddressXdr(strkey: string): Uint8Array {
  return new Uint8Array(StellarSdk.Address.fromString(strkey).toScVal().toXDR());
}

const EXT_DOMAIN = utf8ToBytes("batin-stellar-extdata-v1");
function addrPart(strkeyOrNull: string | null | undefined): Uint8Array {
  if (strkeyOrNull === null || strkeyOrNull === undefined) return Uint8Array.of(0x00);
  return concat(Uint8Array.of(0x01), stellarAddressXdr(strkeyOrNull));
}
const u32be = (n: number): Uint8Array =>
  Uint8Array.of((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);

export interface StellarExtData {
  recipient: string | null; // Stellar strkey, or null (EVM: zero address)
  relayer: string | null;
  encryptedOutput0: Uint8Array;
  encryptedOutput1: Uint8Array;
}

/** extDataHash exactly as the pool's ext_data_hash view computes it. */
export function stellarExtDataHash(ext: StellarExtData): bigint {
  const preimage = concat(
    EXT_DOMAIN, addrPart(ext.recipient), addrPart(ext.relayer),
    u32be(ext.encryptedOutput0.length), ext.encryptedOutput0,
    u32be(ext.encryptedOutput1.length), ext.encryptedOutput1,
  );
  return BigInt("0x" + bytesToHex(keccak_256(preimage))) % FIELD;
}
