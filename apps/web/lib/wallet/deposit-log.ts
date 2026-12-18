// Reads the deposit id out of a shield() receipt. Every chain's pool emits the same DepositPending
// event, so one helper serves Sei, Base, Elysium and BNB. Logs from other contracts (ERC-20 Transfer,
// Approval) don't decode against the pool ABI; that is expected, so they are skipped, not errors.
import { decodeEventLog, type Abi, type Hex } from "viem";

export type RawLog = { data: Hex; topics: readonly Hex[] };

/** The DepositPending id in these logs, or -1n when none is found. */
export function depositIdFromLogs(logs: readonly RawLog[], abi: Abi): bigint {
  let id = -1n;
  for (const l of logs) {
    let d: { eventName?: string; args?: unknown };
    try {
      d = decodeEventLog({ abi, data: l.data, topics: l.topics as [Hex, ...Hex[]] }) as typeof d;
    } catch {
      continue; // not a pool event
    }
    if (d.eventName === "DepositPending") id = (d.args as { id: bigint }).id;
  }
  return id;
}
