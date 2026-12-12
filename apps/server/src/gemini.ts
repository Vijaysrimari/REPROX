import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import type { ReproBundle } from "@reprobox/shared";
import type { RunResult } from "@reprobox/replay";

export const AiSummary = z.object({
  rootCauseHypothesis: z.string(),
  evidence: z.array(z.string()),
  suggestedChecks: z.array(z.string()),
});
export type AiSummary = z.infer<typeof AiSummary>;

export function isGeminiEnabled(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

export async function generateBundleSummary(
  bundle: ReproBundle,
  latestRun?: Partial<RunResult> & { verdict?: string | null },
): Promise<AiSummary | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;

  const model = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
  const payload = {
    url: bundle.meta.url,
    signature: bundle.failureOracle.signature ?? null,
    domAssertion: bundle.failureOracle.domAssertion
      ? {
          kind: bundle.failureOracle.domAssertion.kind,
          observedText: bundle.failureOracle.domAssertion.observedText,
          expectedText: bundle.failureOracle.domAssertion.expectedText,
        }
      : null,
    failedRequests: bundle.failureOracle.failedRequests,
    actions: bundle.actions.map((a) => ({
      id: a.id,
      type: a.type,
      tag: a.fingerprint.tag,
      role: a.fingerprint.role,
      key: a.key,
    })),
    networkSummary: bundle.networkStubs.map((s) => ({
      key: s.key,
      method: s.method,
      path: s.urlPattern,
      statuses: s.sequence.map((e) => e.status),
    })),
    verdict: latestRun?.verdict ?? latestRun?.status ?? null,
    warnings: latestRun?.warnings ?? [],
  };

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model,
      contents: [
        "Analyze this scrubbed web bug reproduction summary. Provide a concise root-cause hypothesis, concrete evidence points strictly from the supplied fields, and practical checks to verify the fix.",
        JSON.stringify(payload),
      ].join("\n\n"),
      config: {
        temperature: 0,
        abortSignal: AbortSignal.timeout(10_000),
        responseMimeType: "application/json",
        responseJsonSchema: {
          type: "object",
          properties: {
            rootCauseHypothesis: { type: "string" },
            evidence: { type: "array", items: { type: "string" } },
            suggestedChecks: { type: "array", items: { type: "string" } },
          },
          required: ["rootCauseHypothesis", "evidence", "suggestedChecks"],
          additionalProperties: false,
        },
      },
    });
    if (!response.text) return null;
    return AiSummary.parse(JSON.parse(response.text));
  } catch {
    return null;
  }
}
