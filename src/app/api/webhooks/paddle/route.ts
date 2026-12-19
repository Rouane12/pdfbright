import { NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * Paddle was an abandoned billing experiment. Keep the endpoint as a quiet
 * acknowledgement so any stale configured webhook stops retrying, but never
 * process Paddle events or mutate subscription state.
 */
export async function POST() {
  return NextResponse.json({
    received: true,
    ignored: true,
    reason: "Paddle billing is no longer supported.",
  });
}
