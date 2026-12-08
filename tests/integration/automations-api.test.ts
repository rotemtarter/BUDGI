import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { asUserStorage } from "@/lib/supabase/as-user";
import { currentMonth } from "@/lib/dates/month";
import { runAsUser, UserNotFoundError } from "@/server/automations/run-as-user";
import { digestRecipients, reminderRecipients, reminderWeekStart } from "@/server/automations/recipients";
import { loadAdvisorContext } from "@/server/services/advisor-context";
import { adminClient } from "../support/temp-user";
import { resetTestUser, signInTestUser, testUserCredentials } from "../support/test-users";

// Automations API against budgi-dev (ADR-22), as test users A and B:
// A has data for last week, B has an active campaign and no data for last week.
type User = { client: SupabaseClient<Database>; userId: string };
let a: User;
let b: User;

const check = <T extends { error: unknown }>(result: T) => {
  if (result.error) throw result.error;
  return result;
};

async function seed(user: User, name: string, weekStart: string | null) {
  check(await user.client.rpc("complete_onboarding", { p_month: currentMonth(), p_budget: 5000, p_revenue_goal: 20000 }));
  const campaign = check(
    await user.client.from("campaigns").insert({ user_id: user.userId, name, platform: "google_ads" }).select("id").single(),
  ).data!;
  if (weekStart) {
    check(
      await user.client
        .from("campaign_performance")
        .insert({ user_id: user.userId, campaign_id: campaign.id, week_start: weekStart, spend: 700, leads: 14 }),
    );
  }
}

const setWeeklyEmails = async (user: User, enabled: boolean) =>
  check(await user.client.from("profiles").update({ weekly_emails_enabled: enabled }).eq("id", user.userId));

beforeAll(async () => {
  [a, b] = await Promise.all([signInTestUser("A"), signInTestUser("B")]);
  await Promise.all([resetTestUser(a.client, a.userId), resetTestUser(b.client, b.userId)]);
  await Promise.all([setWeeklyEmails(a, true), setWeeklyEmails(b, true)]);
  await seed(a, "Automations A", reminderWeekStart());
  await seed(b, "Automations B", null);
});

afterAll(async () => {
  await Promise.all([setWeeklyEmails(a, true), setWeeklyEmails(b, true)]);
  await Promise.all([resetTestUser(a.client, a.userId), resetTestUser(b.client, b.userId)]);
});

describe("summary of one user (runAsUser)", () => {
  it("returns only the requested user's data and no personal details", async () => {
    const context = await runAsUser(a.userId, () => loadAdvisorContext());
    const names = context.campaigns.map((c) => c.name);
    expect(names).toContain("Automations A");
    expect(names).not.toContain("Automations B");
    expect(context.business.this_month.spend ?? context.business.previous_month.spend).not.toBeNull();

    const text = JSON.stringify(context);
    expect(text).not.toContain(a.userId);
    expect(text).not.toContain(testUserCredentials("A").email);
  });

  it("ends its own session and keeps the user's other sessions", async () => {
    let token = "";
    await runAsUser(b.userId, async () => {
      token = asUserStorage.getStore()!.accessToken;
    });
    const { error } = await adminClient().auth.getUser(token);
    expect(error).not.toBeNull();
    // B's own session (signed in by the test) still works
    const own = await b.client.auth.getUser();
    expect(own.data.user?.id).toBe(b.userId);
  });

  it("unknown user → not found", async () => {
    await expect(runAsUser("00000000-0000-4000-8000-000000000000", async () => 1)).rejects.toBeInstanceOf(UserNotFoundError);
  });
});

describe("recipients", () => {
  it("digest: users with recent data and the switch on", async () => {
    let ids = (await digestRecipients()).map((r) => r.userId);
    expect(ids).toContain(a.userId);
    expect(ids).not.toContain(b.userId);

    await setWeeklyEmails(a, false);
    ids = (await digestRecipients()).map((r) => r.userId);
    expect(ids).not.toContain(a.userId);
    await setWeeklyEmails(a, true);
  });

  it("reminder: only users with an active campaign and no data for last week", async () => {
    let result = await reminderRecipients();
    expect(result.weekStart).toBe(reminderWeekStart());
    let ids = result.recipients.map((r) => r.userId);
    expect(ids).toContain(b.userId);
    expect(ids).not.toContain(a.userId);
    const recipientB = result.recipients.find((r) => r.userId === b.userId)!;
    expect(Object.keys(recipientB).sort()).toEqual(["email", "name", "userId"]);

    await setWeeklyEmails(b, false);
    result = await reminderRecipients();
    ids = result.recipients.map((r) => r.userId);
    expect(ids).not.toContain(b.userId);
  });
});
