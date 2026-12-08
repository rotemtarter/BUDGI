import { z } from "zod";

// Input of the automations API and the payload Budgi sends to n8n (ADR-22)

export const automationUserIdSchema = z.uuid();

export const criticalAlertPayloadSchema = z.object({
  alertId: z.uuid(),
  title: z.string().min(1),
  description: z.string().min(1),
  campaignName: z.string().nullable(),
  month: z.string().regex(/^\d{4}-\d{2}-01$/),
  recipient: z.object({ email: z.email(), name: z.string().nullable() }),
});

export type CriticalAlertPayload = z.infer<typeof criticalAlertPayloadSchema>;
