import sampleBundle from "../../../fixtures/schema-v1.json" with { type: "json" };
import { ReproBundle } from "./schema.js";
import { describe, expect, test } from "vitest";
import fc from "fast-check";
import fixture from "../../../fixtures/secrets.json" with { type: "json" };
import { createScrubber, audit, isCard } from "./scrub.js";

describe("local scrubber", () => {
  test("masks Gemini credentials in strings and rejects raw uploads", () => {
    const key = "AQ." + "testOnly_x".repeat(5);
    expect(audit(key)).toContain("provider key");
    expect(createScrubber().scrub("error " + key)).not.toContain(key);
  });
  test("masks nested sensitive values and email addresses used as map keys", () => {
    const original = {
      tokens: ["nested-demo-value", { value: "second-demo-value" }],
      "fixture@demo.invalid": "ok",
    };
    const output = JSON.stringify(createScrubber().scrub(original));
    for (const value of [
      "nested-demo-value",
      "second-demo-value",
      "fixture@demo.invalid",
    ])
      expect(output).not.toContain(value);
  });
  test("no seeded value survives serialization", () => {
    const recorder = createScrubber(new Uint8Array(32));
    const serialized = JSON.stringify(recorder.scrub(fixture.sample));
    expect(new Set(fixture.seeds).size).toBeGreaterThanOrEqual(40);
    for (const [i, seed] of fixture.seeds.entries())
      expect(serialized.includes(seed), "fixture " + i).toBe(false);
    expect(audit(JSON.parse(serialized))).toEqual([]);
  });
  test.each(["4111111111111111", "4000000000000002", "4000-0000-0000-0002"])(
    "rejects valid cards including legacy sentinel prefix (%#)",
    (card) => {
      expect(isCard(card)).toBe(true);
      expect(audit({ text: "card = " + card })).toContain("card");
      expect(createScrubber().scrub(card)).toMatch(/^\[card:[a-f0-9]+\]$/);
    },
  );
  test("incoming uploads cannot disguise card numbers inside a marker", () => {
    expect(audit("[card:4111111111111111]")).toContain("card");
  });
  test("deterministic within a recording and independent across recordings", () => {
    const first = createScrubber(),
      second = createScrubber();
    fc.assert(
      fc.property(fc.stringMatching(/^[a-zA-Z]{8,32}$/), (value) => {
        const scrubbed = first.scrub({ token: value });
        expect(first.scrub({ token: value })).toEqual(scrubbed);
        expect(first.scrub(scrubbed)).toEqual(scrubbed);
        expect(scrubbed.token.length).toBe(value.length);
        expect(second.scrub({ token: value })).not.toEqual(scrubbed);
      }),
    );
  });
});

test("exported bundle validates and contains none of the capture fixtures", () => {
  const scrubber = createScrubber(new Uint8Array(32));
  const captured = fixture.sample;
  const bundle = ReproBundle.parse({
    ...sampleBundle,
    actions: [
      {
        ...sampleBundle.actions[0],
        value: scrubber.input(captured.field.password, "password", ""),
        secret: true,
      },
    ],
    document: {
      ...sampleBundle.document,
      url: scrubber.scrub(captured.url),
      htmlSnapshot: scrubber.scrub(captured.html),
    },
    initialState: {
      ...sampleBundle.initialState,
      localStorage: scrubber.scrub(captured.storage),
    },
    networkStubs: [
      {
        key: "POST /api",
        method: "POST",
        urlPattern: "/api",
        sequence: [
          {
            status: 500,
            headers: scrubber.scrub(captured.headers),
            bodyEncoding: "utf8",
            latencyMs: 1,
            body: scrubber.scrub(
              JSON.stringify({
                ...captured.body,
                ...captured.field,
                console: captured.console,
              }),
            ),
          },
        ],
      },
    ],
    meta: { ...sampleBundle.meta, redactionCount: scrubber.redactionCount },
  });
  const serialized = JSON.stringify(bundle);
  for (const [i, seed] of fixture.seeds.entries())
    expect(serialized.includes(seed), "export fixture " + i).toBe(false);
  expect(audit(bundle)).toEqual([]);
});
