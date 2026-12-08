import "server-only";
import { createClient } from "@supabase/supabase-js";
import { asUserStorage } from "@/lib/supabase/as-user";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { supabaseEnv } from "@/lib/supabase/env";

export class UserNotFoundError extends Error {}

// Runs `fn` as one user, without that user's browser session (ADR-22):
// 1. creates a short session on the server (magic-link token, verified here;
//    no email is sent),
// 2. runs `fn` with that access token, so RLS limits every query to the user,
// 3. ends this one session ("local" scope; the user's other sessions stay).
export async function runAsUser<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const admin = createSupabaseAdminClient();
  const found = await admin.auth.admin.getUserById(userId);
  const email = found.data?.user?.email;
  if (found.error?.status === 404 || (!found.error && !email)) throw new UserNotFoundError();
  if (found.error || !email) throw found.error ?? new Error("user lookup failed");

  const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (link.error) throw link.error;

  const { url, key } = supabaseEnv();
  const anon = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const verified = await anon.auth.verifyOtp({ type: "email", token_hash: link.data.properties.hashed_token });
  const session = verified.data.session;
  if (verified.error || !session) throw verified.error ?? new Error("no session");

  try {
    // Never act on a different user than the one asked for
    if (session.user.id !== userId) throw new Error("session user mismatch");
    return await asUserStorage.run({ accessToken: session.access_token }, fn);
  } finally {
    const out = await admin.auth.admin.signOut(session.access_token, "local");
    if (out.error) console.error("runAsUser signOut failed", { code: out.error.code });
  }
}
