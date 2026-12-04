import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Lightweight authoritative UTC server clock endpoint used by
 * `StageCountdownBanner` ONLY for resynchronization after network
 * reconnection or returning from a long background tab sleep.
 *
 * Returns zero PII, performs zero database queries, and is never cached.
 */
export async function GET() {
  return NextResponse.json(
    {
      serverNow: new Date().toISOString(),
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    },
  );
}
