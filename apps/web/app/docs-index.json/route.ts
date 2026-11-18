import { searchIndex } from "@/lib/docs";
export const dynamic = "force-static";
export function GET() {
  return new Response(JSON.stringify(searchIndex()), { headers: { "content-type": "application/json", "cache-control": "public, max-age=300" } });
}
