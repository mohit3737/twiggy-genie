import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import type { LanguageModelV1 } from "ai";

export function getGenieModel(): {
  model: LanguageModelV1;
  providerName: string;
  modelId: string;
} {
  const preferred = (process.env.LLM_PROVIDER || "").toLowerCase();
  const hasGemini = Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY);
  const hasGroq = Boolean(process.env.GROQ_API_KEY);

  if ((preferred === "groq" || (!hasGemini && hasGroq)) && hasGroq) {
    const groq = createGroq({ apiKey: process.env.GROQ_API_KEY });
    const modelId = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
    return { model: groq(modelId), providerName: "groq", modelId };
  }

  if (hasGemini) {
    const google = createGoogleGenerativeAI({
      apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY,
    });
    const modelId = process.env.GEMINI_MODEL || "gemini-2.5-flash";
    return { model: google(modelId), providerName: "gemini", modelId };
  }

  throw new Error(
    "No LLM API key configured. Set GOOGLE_GENERATIVE_AI_API_KEY or GROQ_API_KEY in .env"
  );
}
