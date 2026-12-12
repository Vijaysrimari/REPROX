import { z } from "zod";
export const wire = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("network"),
    method: z.string().max(32),
    url: z.string().max(8192),
    requestHeaders: z.record(z.string().max(65536)).optional(),
    request: z.string().max(262144).nullable(),
    status: z.number().int().min(0).max(599),
    headers: z.record(z.string().max(65536)),
    body: z.string().max(524288).nullable(),
    latencyMs: z.number().nonnegative(),
    failed: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal("error"),
    message: z.string().max(8192),
    level: z.enum(["error", "warn"]).optional(),
  }),
  z.strictObject({
    kind: z.enum(["websocket", "sse", "beacon", "navigate"]),
    url: z.string().max(8192),
  }),
]);
export type Wire = z.infer<typeof wire>;
