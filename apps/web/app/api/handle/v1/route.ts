import { NextResponse } from "next/server";
import { handleStore } from "@/lib/server/backup-store";
import { handleAction } from "@/lib/server/handle-core";
import { limits, clientKey } from "@/lib/server/limits";
export const dynamic = "force-dynamic";
const j = (s: number, b: any) => NextResponse.json(b, { status: s, headers: { "cache-control": "no-store" } });

// $handle directory: handle -> batin address + display name, signed by the
// address's view key (see lib/server/handle-core.ts). Lookup rate-limited.
export async function POST(req: Request) {
  const store = handleStore(); if (!store) return j(503, { error: "handle directory not configured" });
  if (!limits.backupWrite.take(clientKey(req))) return j(429, { error: "try later" });
  const b = await req.json().catch(() => null); if (!b) return j(400, { error: "bad body" });
  const res = await handleAction(store, b);
  return j(res.status, res.body);
}
