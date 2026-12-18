import { ApiError, GoogleGenAI } from "@google/genai";
import {
  AiSummary,
  buildEvidence,
  modelName,
  responseSchema,
  triagePrompt,
  type ReproBundle,
} from "@reprobox/shared";
export function isGeminiEnabled(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

// Never pass provider messages, request URLs or response bodies to clients or logs.
function failureReason(error: unknown, signal: AbortSignal) {
  if (
    signal.aborted ||
    (error instanceof Error &&
      ["AbortError", "TimeoutError"].includes(error.name))
  )
    return "timeout";
  if (error instanceof ApiError) {
    if (error.status === 429) return "quota";
    if (error.status === 404) return "model";
    if (error.status === 408 || error.status === 504) return "timeout";
    if (
      error.status === 401 ||
      error.status === 403 ||
      /API_KEY_INVALID|API key not valid/i.test(error.message)
    )
      return "access";
    if (error.status === 400) return "request";
    if (error.status >= 500) return "unavailable";
  }
  if (error instanceof SyntaxError) return "invalid";
  return "connection";
}

export async function generateBundleSummary(
  bundle: ReproBundle,
  verdict?: string | null,
) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return { summary: null, reason: "disabled" };
  const signal = AbortSignal.timeout(10000);
  try {
    const ai = new GoogleGenAI({ apiKey });
    const request = () =>
      ai.models.generateContent({
        model: process.env.GEMINI_MODEL?.trim() || modelName,
        contents: JSON.stringify(buildEvidence(bundle, verdict)),
        config: {
          systemInstruction: triagePrompt,
          temperature: 0,
          abortSignal: signal,
          responseMimeType: "application/json",
          responseJsonSchema: responseSchema,
        },
      });
    // Only retry explicit transient server responses, within the same deadline.
    const response = await request().catch(async (error: unknown) => {
      if (
        !(error instanceof ApiError) ||
        ![500, 502, 503].includes(error.status)
      )
        throw error;
      await new Promise((resolve) => setTimeout(resolve, 300));
      signal.throwIfAborted();
      return request();
    });
    if (
      response.promptFeedback?.blockReason ||
      response.candidates?.[0]?.finishReason === "SAFETY"
    )
      return { summary: null, reason: "blocked" };
    const text = response.text;
    if (!text || text.includes(apiKey))
      return { summary: null, reason: "invalid" };
    const result = AiSummary.safeParse(JSON.parse(text));
    return result.success
      ? { summary: result.data }
      : { summary: null, reason: "invalid" };
  } catch (error) {
    return { summary: null, reason: failureReason(error, signal) };
  }
}
