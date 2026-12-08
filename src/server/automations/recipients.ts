import "server-only";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { addDays, startOfWeek, today } from "@/lib/dates/week";

// Recipient lists for n8n (ADR-22). The Service Role bypasses RLS, so every
// query filters explicitly and returns only these fields.

export type Recipient = { userId: string; email: string; name: string | null };

// Brevo's free plan sends 300 emails a day, shared with sign-up emails
export const MAX_RECIPIENTS = 200;
// The digest goes to users with data in the last five weeks
const DIGEST_WEEKS = 5;

type ProfileRow = { id: string; email: string | null; display_name: string | null; business_name: string | null };

function toRecipient(p: ProfileRow): Recipient | null {
  if (!p.email) return null;
  return { userId: p.id, email: p.email, name: p.business_name ?? p.display_name ?? null };
}

// The Sunday of the week that ended last Saturday (Israel time)
export function reminderWeekStart(now: Date = new Date()): string {
  return addDays(startOfWeek(today(now)), -7);
}

export function digestFromWeek(now: Date = new Date()): string {
  return addDays(startOfWeek(today(now)), -7 * DIGEST_WEEKS);
}

async function optedInProfiles(): Promise<ProfileRow[]> {
  const { data, error } = await createSupabaseAdminClient()
    .from("profiles")
    .select("id, email, display_name, business_name")
    .eq("weekly_emails_enabled", true)
    .not("onboarding_completed_at", "is", null)
    .order("created_at");
  if (error) throw error;
  return data;
}

const idSet = (rows: { user_id: string }[]) => new Set(rows.map((r) => r.user_id));

// Users (of `ids`) with a weekly row on or after / exactly on a week
async function usersWithWeeks(ids: string[], week: { from?: string; exact?: string }) {
  if (ids.length === 0) return new Set<string>();
  let query = createSupabaseAdminClient().from("campaign_performance").select("user_id").in("user_id", ids);
  if (week.from) query = query.gte("week_start", week.from);
  if (week.exact) query = query.eq("week_start", week.exact);
  const { data, error } = await query;
  if (error) throw error;
  return idSet(data);
}

async function usersWithActiveCampaigns(ids: string[]) {
  if (ids.length === 0) return new Set<string>();
  const { data, error } = await createSupabaseAdminClient()
    .from("campaigns")
    .select("user_id")
    .in("user_id", ids)
    .eq("status", "active");
  if (error) throw error;
  return idSet(data);
}

export async function digestRecipients(now: Date = new Date()): Promise<Recipient[]> {
  const profiles = await optedInProfiles();
  const withData = await usersWithWeeks(
    profiles.map((p) => p.id),
    { from: digestFromWeek(now) },
  );
  return profiles
    .filter((p) => withData.has(p.id))
    .map(toRecipient)
    .filter((r): r is Recipient => r !== null)
    .slice(0, MAX_RECIPIENTS);
}

export async function reminderRecipients(now: Date = new Date()): Promise<{ weekStart: string; recipients: Recipient[] }> {
  const weekStart = reminderWeekStart(now);
  const profiles = await optedInProfiles();
  const ids = profiles.map((p) => p.id);
  const [active, entered] = await Promise.all([
    usersWithActiveCampaigns(ids),
    usersWithWeeks(ids, { exact: weekStart }),
  ]);
  const recipients = profiles
    .filter((p) => active.has(p.id) && !entered.has(p.id))
    .map(toRecipient)
    .filter((r): r is Recipient => r !== null)
    .slice(0, MAX_RECIPIENTS);
  return { weekStart, recipients };
}
