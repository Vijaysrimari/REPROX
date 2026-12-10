import { expect, test } from "vitest";
import fc from "fast-check";
import {
  normalizeUrl,
  normalizeBody,
  stubKey,
  normalizeSignature,
} from "./normalize.js";

test("URL canonicalization keeps path case, duplicate keys and stable parameters", () => {
  expect(normalizeUrl("https://EXAMPLE.org/Cart?b=2&t=17&a=1&a=3#top")).toBe(
    "https://example.org/Cart?a=1&a=3&b=2",
  );
});
test("body hashing is independent of key insertion order", async () => {
  await fc.assert(
    fc.asyncProperty(fc.string(), fc.integer(), async (a, b) => {
      expect(await normalizeBody(JSON.stringify({ a, b }))).toBe(
        await normalizeBody(JSON.stringify({ b, a })),
      );
    }),
  );
});
test("GraphQL distinguishes operations and ignores query formatting and transient IDs", async () => {
  const key = (op: string, time: number) =>
    stubKey(
      "post",
      "https://a.test/graphql",
      JSON.stringify({
        operationName: op,
        variables: { time },
        query: "query",
      }),
    );
  expect(await key("Stock", 1700000000000)).toBe(
    await key("Stock", 1800000000000),
  );
  expect(await key("Stock", 1700000000000)).not.toBe(
    await key("Cart", 1700000000000),
  );
  expect(await stubKey("get", "https://site.test/API?_t=42")).toBe("GET /API");
});
test("error signatures ignore changing source coordinates, URLs and numeric IDs", () => {
  expect(
    normalizeSignature("Error 123 at https://a.test/main.a1b2c3.js:2:9"),
  ).toBe(normalizeSignature("Error 8 at https://b.test/main.fed123.js:4:20"));
});
