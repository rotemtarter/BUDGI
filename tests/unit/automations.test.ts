import { describe, expect, it, vi } from "vitest";
import { checkAutomationsKey } from "@/server/automations/auth";
import { digestFromWeek, reminderWeekStart } from "@/server/automations/recipients";
import { criticalAlertPayloads, postToN8n } from "@/server/automations/notify-n8n";
import { automationUserIdSchema, criticalAlertPayloadSchema } from "@/lib/validation/automations";
import type { NewAlert } from "@/lib/alerts/types";

vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: vi.fn() }));

const req = (auth?: string) => new Request("http://x/api/automations/digest-recipients", { headers: auth ? { authorization: auth } : {} });

describe("checkAutomationsKey", () => {
  it("is off (503) when no key is configured", () => {
    expect(checkAutomationsKey(req("Bearer anything"), "")?.status).toBe(503);
  });

  it("rejects a missing or wrong key with 401 and no details", async () => {
    for (const auth of [undefined, "Bearer wrong", "Basic secret-key", "secret-key"]) {
      const res = checkAutomationsKey(req(auth), "secret-key");
      expect(res?.status).toBe(401);
      expect(await res?.json()).toEqual({ error: "unauthorized" });
      expect(res?.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("accepts the right key", () => {
    expect(checkAutomationsKey(req("Bearer secret-key"), "secret-key")).toBeNull();
  });
});

describe("reminder and digest weeks (Israel time)", () => {
  it("Monday 09:00 → the week that ended last Saturday", () => {
    // Monday 7.12.2026 09:00 Israel = 07:00 UTC
    expect(reminderWeekStart(new Date("2026-12-07T07:00:00Z"))).toBe("2026-11-29");
  });

  it("Sunday just after midnight in Israel is already the new week", () => {
    // Sunday 6.12.2026 00:30 Israel = Saturday 22:30 UTC
    expect(reminderWeekStart(new Date("2026-12-05T22:30:00Z"))).toBe("2026-11-29");
  });

  it("digest looks back five weeks", () => {
    expect(digestFromWeek(new Date("2026-12-06T06:00:00Z"))).toBe("2026-11-01");
  });
});

describe("automationUserIdSchema", () => {
  it("accepts only a UUID", () => {
    expect(automationUserIdSchema.safeParse("6f1c1e9e-2b7a-4c1d-9f0e-1a2b3c4d5e6f").success).toBe(true);
    expect(automationUserIdSchema.safeParse("../profiles").success).toBe(false);
  });
});

const alert = (severity: NewAlert["severity"], id: string): NewAlert => ({
  id,
  type: severity === "critical" ? "budget_overrun" : "spend_pace",
  severity,
  title: "חריגה מהתקציב",
  description: "ההוצאה עברה את התקציב ב-12%.",
  campaignName: null,
});

describe("criticalAlertPayloads", () => {
  it("sends only critical alerts, in the agreed shape", () => {
    const payloads = criticalAlertPayloads(
      [alert("warning", "11111111-1111-4111-8111-111111111111"), alert("critical", "22222222-2222-4222-8222-222222222222")],
      "2026-12-01",
      { email: "user@example.com", name: "מאפייה" },
    );
    expect(payloads).toHaveLength(1);
    expect(criticalAlertPayloadSchema.safeParse(payloads[0]).success).toBe(true);
    expect(payloads[0].alertId).toBe("22222222-2222-4222-8222-222222222222");
  });
});

describe("postToN8n", () => {
  const payload = criticalAlertPayloads([alert("critical", "22222222-2222-4222-8222-222222222222")], "2026-12-01", {
    email: "user@example.com",
    name: null,
  })[0];

  it("sends the secret header", async () => {
    const fetchFn = vi.fn(async () => new Response("{}", { status: 200 }));
    expect(await postToN8n(payload, { url: "http://n8n/webhook", secret: "s3", fetchFn })).toBe(true);
    const init = (fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)["x-budgi-webhook-secret"]).toBe("s3");
  });

  it("never throws when n8n is down or answers with an error", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await postToN8n(payload, { url: "http://n8n/webhook", secret: "s", fetchFn: down })).toBe(false);
    const error = vi.fn(async () => new Response("", { status: 500 }));
    expect(await postToN8n(payload, { url: "http://n8n/webhook", secret: "s", fetchFn: error })).toBe(false);
    // Logs carry a code only, never the payload
    expect(JSON.stringify(spy.mock.calls)).not.toContain("user@example.com");
    spy.mockRestore();
  });
});
