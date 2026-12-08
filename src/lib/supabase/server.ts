import "server-only";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { supabaseEnv } from "./env";
import { asUserStorage } from "./as-user";

// Supabase client bound to the signed-in user's cookies. All queries run as
// that user, so RLS applies. Create a new one per request.
// Inside runAsUser (automations API, ADR-22) it uses that user's short-lived
// access token instead; RLS applies the same way.
export async function createSupabaseServerClient() {
  const asUser = asUserStorage.getStore();
  if (asUser) {
    const { url, key } = supabaseEnv();
    return createClient<Database>(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${asUser.accessToken}` } },
    });
  }

  // Session checks compare token expiry with the current time, so they must
  // run at request time, never during prerendering
  await connection();
  const cookieStore = await cookies();
  const { url, key } = supabaseEnv();

  return createServerClient<Database>(url, key, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Called from a Server Component, where cookies are read-only.
          // The proxy refreshes the session on the next request.
        }
      },
    },
  });
}
