import { GoogleGenAI } from "@google/genai";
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

export async function generateBundleSummary(
  bundle: ReproBundle,
  verdict?: string | null,
): Promise<AiSummary | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: process.env.GEMINI_MODEL?.trim() || modelName,
      contents: JSON.stringify(buildEvidence(bundle, verdict)),
      config: {
        systemInstruction: triagePrompt,
        temperature: 0,
        abortSignal: AbortSignal.timeout(10000),
        responseMimeType: "application/json",
        responseJsonSchema: responseSchema,
      },
    });
    if (!response.text || response.text.includes(apiKey)) return null;
    return AiSummary.parse(JSON.parse(response.text));
  } catch {
    return null;
  }
}
