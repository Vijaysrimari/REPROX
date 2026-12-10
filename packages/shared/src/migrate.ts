import { ReproBundle } from "./schema.js";

export function migrate(input: unknown): ReproBundle {
  if (typeof input !== "object" || !input || !("schemaVersion" in input))
    throw new Error("Missing schemaVersion");
  switch (input.schemaVersion) {
    case "1.0.0":
      return ReproBundle.parse(input);
    default:
      throw new Error("Unsupported bundle schemaVersion");
  }
}
