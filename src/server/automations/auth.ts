import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

// n8n calls /api/automations/* with "Authorization: Bearer <AUTOMATIONS_API_KEY>"
// (ADR-22). No key configured = the API is off (503). Wrong key = 401, no details.

export const NO_STORE = { "Cache-Control": "no-store" } as const;

export function jsonResponse(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

// Hashing first gives equal lengths, so the comparison takes constant time
function sameSecret(given: string, expected: string) {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export function checkAutomationsKey(request: Request, expected = process.env.AUTOMATIONS_API_KEY): NextResponse | null {
  if (!expected) return jsonResponse({ error: "disabled" }, 503);
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer (.+)$/.exec(header);
  if (!match || !sameSecret(match[1], expected)) return jsonResponse({ error: "unauthorized" }, 401);
  return null;
}
