import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

// Access token of a user the automations API acts for (runAsUser, ADR-22).
// While set, createSupabaseServerClient() uses it instead of the cookies, so
// RLS still limits every query to that one user.
export const asUserStorage = new AsyncLocalStorage<{ accessToken: string }>();
