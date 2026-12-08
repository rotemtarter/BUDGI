import { automationUserIdSchema } from "@/lib/validation/automations";
import { checkAutomationsKey, jsonResponse } from "@/server/automations/auth";
import { runAsUser, UserNotFoundError } from "@/server/automations/run-as-user";
import { loadAdvisorContext } from "@/server/services/advisor-context";

// n8n, weekly Advisor digest: one user's numbers, the same context the AI
// Advisor gets (ADR-12) — no name, email, business name or user id (ADR-22)
export async function GET(request: Request, { params }: RouteContext<"/api/automations/users/[userId]/summary">) {
  const denied = checkAutomationsKey(request);
  if (denied) return denied;

  const { userId } = await params;
  if (!automationUserIdSchema.safeParse(userId).success) return jsonResponse({ error: "invalid user id" }, 400);

  try {
    return jsonResponse(await runAsUser(userId, () => loadAdvisorContext()));
  } catch (error) {
    if (error instanceof UserNotFoundError) return jsonResponse({ error: "not found" }, 404);
    console.error("automationSummary failed", { code: (error as { code?: string }).code });
    return jsonResponse({ error: "failed" }, 500);
  }
}
