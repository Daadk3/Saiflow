/**
 * The owner's setup form, validated on the server.
 */

import { z } from "zod";
import { HOSTED_TONES, SETUP_LIMITS } from "@/lib/hosted-agents/config";

const text = (max: number) => z.string().trim().max(max);

export const setupSchema = z.object({
  businessName: text(SETUP_LIMITS.businessName),
  offer: text(SETUP_LIMITS.offer),
  details: text(SETUP_LIMITS.details),
  tone: z.enum(HOSTED_TONES),
  // Optional: empty means none.
  handoffContact: text(SETUP_LIMITS.handoffContact)
    .optional()
    .nullable()
    .transform((value) => (value ? value : null)),
});

export type SetupInput = z.infer<typeof setupSchema>;
