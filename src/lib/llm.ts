import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import type { LanguageModelV1 } from "ai";

export interface GenieModelEntry {
  model: LanguageModelV1;
  providerName: string;
  modelId: string;
}

export function getGenieModels(): GenieModelEntry[] {
  const preferred = (process.env.LLM_PROVIDER || "groq").toLowerCase();
  const hasGemini = Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY);
  const hasGroq = Boolean(process.env.GROQ_API_KEY);

  const entries: GenieModelEntry[] = [];

  const addGroq = () => {
    if (!hasGroq) return;
    const groq = createGroq({ apiKey: process.env.GROQ_API_KEY });
    const modelId = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
    entries.push({ model: groq(modelId), providerName: "groq", modelId });
    if (modelId !== "openai/gpt-oss-20b") {
      entries.push({
        model: groq("openai/gpt-oss-20b"),
        providerName: "groq-fast",
        modelId: "openai/gpt-oss-20b",
      });
    }
  };

  const addGemini = () => {
    if (!hasGemini) return;
    const google = createGoogleGenerativeAI({
      apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY,
    });
    const modelId = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    entries.push({ model: google(modelId), providerName: "gemini", modelId });
  };

  if (preferred === "gemini") {
    addGemini();
    addGroq();
  } else {
    addGroq();
    addGemini();
  }

  if (entries.length === 0) {
    throw new Error(
      "No LLM API key configured. Set GOOGLE_GENERATIVE_AI_API_KEY or GROQ_API_KEY in .env"
    );
  }

  return entries;
}

export function getGenieModel(): GenieModelEntry {
  return getGenieModels()[0];
}
