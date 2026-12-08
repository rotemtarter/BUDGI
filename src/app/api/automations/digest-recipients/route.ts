import { checkAutomationsKey, jsonResponse } from "@/server/automations/auth";
import { digestRecipients } from "@/server/automations/recipients";

// n8n, weekly Advisor digest: who gets it (ADR-22)
export async function GET(request: Request) {
  const denied = checkAutomationsKey(request);
  if (denied) return denied;
  try {
    return jsonResponse({ recipients: await digestRecipients() });
  } catch (error) {
    console.error("digestRecipients failed", { code: (error as { code?: string }).code });
    return jsonResponse({ error: "failed" }, 500);
  }
}
