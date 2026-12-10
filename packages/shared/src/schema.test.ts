import { expect, test } from "vitest";
import sample from "../../../fixtures/schema-v1.json" with { type: "json" };
import { migrate } from "./migrate.js";
test("accepts the v1 contract and returns an independent validated copy", () => {
  expect(migrate(sample)).toEqual(sample);
  expect(migrate(sample)).not.toBe(sample);
});
test.each([
  { ...sample, extra: 0 },
  { ...sample, meta: { ...sample.meta, extra: 0 } },
  { ...sample, actions: [{ ...sample.actions[0], locators: undefined }] },
  { ...sample, actions: Array(301).fill(sample.actions[0]) },
  { ...sample, schemaVersion: "2.0.0" },
])("rejects invalid or unsupported bundles (%#)", (invalid) =>
  expect(() => migrate(invalid)).toThrow(),
);
