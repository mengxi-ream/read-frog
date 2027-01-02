import type { ServerMessage } from "./protocol"
import { z } from "zod"
import { LIVE_CAPTIONS_LANGUAGES } from "./protocol"

const remainingSec = z.number()
// Nothing to fall back on: taken for the tab's, it would be shown as somebody else's words.
const source = z.literal("microphone").optional()
const transcript = {
  source,
  text: z.string(),
  offsetMs: z.number(),
  durationMs: z.number(),
  // Words in a language this version does not name are still shown.
  language: z.enum(LIVE_CAPTIONS_LANGUAGES).optional().catch(undefined),
  turns: z
    .array(z.object({ speaker: z.string(), text: z.string() }))
    .optional()
    .catch(undefined),
}

const serverMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("ready"),
    remainingSec,
    translates: z.literal(true).optional().catch(undefined),
    microphone: z.literal(true).optional().catch(undefined),
  }),
  z.object({ type: z.literal("partial"), ...transcript }),
  z.object({ type: z.literal("final"), ...transcript }),
  z.object({
    type: z.literal("translation"),
    text: z.string(),
    speaker: z.string().optional(),
    source,
  }),
  z.object({ type: z.literal("usage"), audioMs: z.number(), remainingSec }),
  z.object({
    type: z.literal("ended"),
    // An end still ends the session when a newer server names a reason this version lacks.
    reason: z
      .enum([
        "stopped",
        "quota_exhausted",
        "signed_out",
        "membership_required",
        "payment_required",
        "idle",
        "server_shutdown",
        "recognition_failed",
        "server_error",
      ])
      .catch("server_error"),
    remainingSec: remainingSec.nullable().catch(null),
  }),
])

/** Null for what this version does not know, which a newer server may send. */
export function parseServerMessage(data: unknown): ServerMessage | null {
  if (typeof data !== "string") return null
  try {
    return serverMessageSchema.safeParse(JSON.parse(data)).data ?? null
  } catch {
    return null
  }
}
