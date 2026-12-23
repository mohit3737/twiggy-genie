import { generateText, streamText } from "ai";
import { resolveUserFromRequest, serializeUser } from "@/lib/auth";
import { getUserOrders } from "@/lib/commerce";
import { buildGenieSystemPrompt, createGenieTools } from "@/lib/agent-tools";
import { getGenieModel } from "@/lib/llm";

export async function POST(req: Request) {
  const userRow = await resolveUserFromRequest(req);
  if (!userRow) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const body = await req.json();
  const messages = body.messages ?? [];
  const mode = body.mode === "sync" ? "sync" : "stream";

  const user = serializeUser(userRow);
  const pastOrders = await getUserOrders(user.id);
  const system = buildGenieSystemPrompt({ user, pastOrders });
  const tools = createGenieTools(user.id);
  const { model, providerName, modelId } = getGenieModel();

  if (mode === "sync") {
    const start = Date.now();
    const result = await generateText({
      model,
      system,
      messages,
      tools,
      maxSteps: 8,
    });
    const toolCalls = result.steps.flatMap((s) =>
      s.toolCalls.map((tc) => ({
        toolName: tc.toolName,
        args: tc.args,
      }))
    );
    const toolResults = result.steps.flatMap((s) =>
      s.toolResults.map((tr) => ({
        toolName: tr.toolName,
        result: tr.result,
      }))
    );
    return Response.json({
      text: result.text,
      toolCalls,
      toolResults,
      usage: result.usage,
      latencyMs: Date.now() - start,
      provider: providerName,
      model: modelId,
    });
  }

  const result = streamText({
    model,
    system,
    messages,
    tools,
    maxSteps: 8,
  });

  return result.toDataStreamResponse();
}
