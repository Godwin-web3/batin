import { NextResponse } from "next/server";
import { phoneStore, phonePendingStore } from "@/lib/server/backup-store";
import { phoneAction, devCodesAllowed, phoneHmacKey } from "@/lib/server/phone-core";
import { limits, clientKey } from "@/lib/server/limits";
export const dynamic = "force-dynamic";
const j = (s: number, b: any) => NextResponse.json(b, { status: s, headers: { "cache-control": "no-store" } });

export async function POST(req: Request) {
  const verified = phoneStore(), pending = phonePendingStore();
  const hmacKey = phoneHmacKey(process.env);
  if (!verified || !pending || !hmacKey) return j(503, { error: "phone directory not configured" });
  if (!limits.backupWrite.take(clientKey(req))) return j(429, { error: "try later" });
  const body = await req.json().catch(() => null);
  const res = await phoneAction({ verified, pending }, body, devCodesAllowed(process.env), Date.now(), hmacKey);
  return j(res.status, res.body);
}
