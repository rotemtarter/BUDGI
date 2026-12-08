import { checkAutomationsKey, jsonResponse } from "@/server/automations/auth";
import { reminderRecipients } from "@/server/automations/recipients";

// n8n, data reminder: users with an active campaign and no data for last week (ADR-22)
export async function GET(request: Request) {
  const denied = checkAutomationsKey(request);
  if (denied) return denied;
  try {
    return jsonResponse(await reminderRecipients());
  } catch (error) {
    console.error("reminderRecipients failed", { code: (error as { code?: string }).code });
    return jsonResponse({ error: "failed" }, 500);
  }
}
