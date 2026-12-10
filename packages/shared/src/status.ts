import { z } from "zod";
export const Status = z.enum([
  "REPRODUCED",
  "FLAKY",
  "NOT_REPRODUCED",
  "VERIFIED_FIXED",
  "PARTIAL_FIX",
  "LOCATOR_DRIFT",
  "AUTH_REQUIRED",
  "UNSUPPORTED_FRAME",
  "INFRA_ERROR",
]);
export type Status = z.infer<typeof Status>;
