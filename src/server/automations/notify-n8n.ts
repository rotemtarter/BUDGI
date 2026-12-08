import "server-only";
import { after } from "next/server";
import type { NewAlert } from "@/lib/alerts/types";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { CriticalAlertPayload } from "@/lib/validation/automations";

// Sends each new critical alert to n8n, which emails the user (PRD 4.10,
// ADR-22). Runs after the response (after()), 5 s timeout, no retry. A failure
// is logged (code only) and never fails the save, like checkAlerts (ADR-11).
// Without N8N_ALERT_WEBHOOK_URL nothing is sent.

const TIMEOUT_MS = 5_000;

type Recipient = CriticalAlertPayload["recipient"];

export function criticalAlertPayloads(alerts: NewAlert[], month: string, recipient: Recipient): CriticalAlertPayload[] {
  return alerts
    .filter((a) => a.severity === "critical")
    .map((a) => ({
      alertId: a.id,
      title: a.title,
      description: a.description,
      campaignName: a.campaignName,
      month,
      recipient,
    }));
}

// Never throws; returns whether n8n accepted the alert
export async function postToN8n(
  payload: CriticalAlertPayload,
  { url, secret, fetchFn = fetch }: { url: string; secret: string; fetchFn?: typeof fetch },
): Promise<boolean> {
  try {
    const response = await fetchFn(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-budgi-webhook-secret": secret },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) console.error("notifyN8n failed", { status: response.status });
    return response.ok;
  } catch (error) {
    console.error("notifyN8n failed", { code: (error as { name?: string }).name ?? "unknown" });
    return false;
  }
}

async function loadRecipient(userId: string): Promise<Recipient | null> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("email, display_name, business_name")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data?.email) return null;
  return { email: data.email, name: data.business_name ?? data.display_name ?? null };
}

export async function notifyCriticalAlerts(userId: string, alerts: NewAlert[], month: string): Promise<void> {
  const url = process.env.N8N_ALERT_WEBHOOK_URL;
  const secret = process.env.N8N_WEBHOOK_SECRET;
  if (!url || !secret || !alerts.some((a) => a.severity === "critical")) return;
  try {
    const recipient = await loadRecipient(userId);
    if (!recipient) return;
    const payloads = criticalAlertPayloads(alerts, month, recipient);
    after(async () => {
      await Promise.all(payloads.map((p) => postToN8n(p, { url, secret })));
    });
  } catch (error) {
    console.error("notifyCriticalAlerts failed", { code: (error as { code?: string }).code });
  }
}
