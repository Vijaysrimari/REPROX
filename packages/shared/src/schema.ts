import { z } from "zod";
import { schemaVersion } from "./version.js";

const dimension = z.number().int().positive().max(32768);
const stringMap = z
  .record(z.string().max(2048), z.string().max(65536))
  .refine((map) => Object.keys(map).length <= 1024, "Too many entries");
export const Locator = z.discriminatedUnion("strategy", [
  z.strictObject({
    strategy: z.literal("testid"),
    value: z.string().max(2048),
  }),
  z.strictObject({
    strategy: z.literal("role"),
    role: z.string().max(2048),
    name: z.string().max(2048).optional(),
  }),
  z.strictObject({ strategy: z.literal("label"), value: z.string().max(2048) }),
  z.strictObject({
    strategy: z.literal("placeholder"),
    value: z.string().max(2048),
  }),
  z.strictObject({ strategy: z.literal("id"), value: z.string().max(2048) }),
  z.strictObject({
    strategy: z.literal("text"),
    value: z.string().max(2048),
    tag: z.string().max(2048).optional(),
  }),
  z.strictObject({ strategy: z.literal("css"), value: z.string().max(2048) }),
]);

export const Action = z.strictObject({
  id: z.string().max(2048), // act_1, act_2 ...
  ts: z.number().finite(), // ms since recording start
  type: z.enum([
    "click",
    "dblclick",
    "fill",
    "select",
    "check",
    "press",
    "navigate",
  ]),
  locators: z.array(Locator).max(5), // ordered best-first, each unique at record time
  value: z.string().max(2048).optional(), // scrubbed typed/selected value
  key: z.string().max(2048).optional(), // for press: Enter, Escape, Tab
  url: z.string().max(2048).optional(), // for navigate
  frame: z
    .strictObject({
      chain: z.array(z.string().max(2048)).max(256),
      supported: z.boolean(),
    })
    .optional(),
  shadowPath: z.array(z.string().max(2048)).max(256).optional(),
  fingerprint: z.strictObject({
    tag: z.string().max(2048),
    text: z.string().max(2048).optional(),
    role: z.string().max(2048).optional(),
  }),
  secret: z.boolean().optional(), // value is a fake for a sensitive field
});

export const StubEntry = z.strictObject({
  status: z.number().int().min(0).max(599),
  headers: stringMap,
  body: z
    .string()
    .max(512 * 1024)
    .nullable(),
  bodyEncoding: z.enum(["utf8", "omitted"]),
  latencyMs: z.number().finite(),
  failed: z.boolean().optional(),
  triggeredBy: z.string().max(2048).optional(), // action id
});

export const NetworkStub = z.strictObject({
  key: z.string().max(2048), // 'POST /api/coupons/apply#a1b2c3d4e5f6'
  method: z.string().max(2048),
  urlPattern: z.string().max(2048),
  sequence: z.array(StubEntry).min(1).max(2000),
});

export const FailureOracle = z.strictObject({
  signature: z.string().max(2048).optional(), // normalized console/page error
  failedRequests: z
    .array(
      z.strictObject({
        method: z.string().max(2048),
        path: z.string().max(2048),
        status: z.number().int().min(0).max(599),
      }),
    )
    .max(2000),
  domAssertion: z
    .strictObject({
      locators: z.array(Locator).min(1).max(5),
      kind: z.enum(["badText", "blank"]),
      observedText: z.string().max(2048).optional(),
      expectedText: z.string().max(2048).optional(),
    })
    .optional(),
  failurePointActionId: z.string().max(2048).optional(), // action after which the failure first appears
});

export const ReproBundle = z
  .strictObject({
    schemaVersion: z.literal(schemaVersion),
    meta: z.strictObject({
      url: z.string().max(2048).url(),
      viewport: z.strictObject({ width: dimension, height: dimension }),
      deviceScaleFactor: z.number().finite(),
      userAgent: z.string().max(2048),
      locale: z.string().max(2048),
      timezone: z.string().max(2048),
      capturedAt: z.string().max(2048).datetime(),
      clockSeed: z.number().finite(),
      randomSeed: z.number().finite(),
      redactionCount: z.number().finite(),
      authMode: z.enum(["none", "storageState"]),
      tester: z
        .strictObject({ note: z.string().max(2048).max(500).optional() })
        .optional(),
    }),
    initialState: z.strictObject({
      localStorage: stringMap,
      sessionStorage: stringMap,
      cookieNames: z.array(z.string().max(2048)).max(256),
    }),
    document: z.strictObject({
      url: z.string().max(2048),
      htmlSnapshot: z
        .string()
        .max(1024 * 1024)
        .nullable(),
      ssrHint: z.boolean(),
    }),
    actions: z.array(Action).min(1).max(300),
    networkStubs: z.array(NetworkStub).max(2000),
    unreplayable: z
      .array(
        z.strictObject({
          kind: z.enum(["websocket", "sse", "beacon"]),
          url: z.string().max(2048),
        }),
      )
      .max(2000),
    failureOracle: FailureOracle,
  })
  .strict();
export type ReproBundle = z.infer<typeof ReproBundle>;
