import { generateText, streamText } from "ai";
import { z } from "zod";
import { resolveUserFromRequest, serializeUser } from "@/lib/auth";
import { getUserOrders } from "@/lib/commerce";
import { buildGenieSystemPrompt, createGenieTools } from "@/lib/agent-tools";
import { getGenieModel } from "@/lib/llm";

const ChatMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1).max(4000),
});

const ChatRequestSchema = z.object({
  messages: z.array(ChatMessageSchema).min(1).max(40),
  mode: z.enum(["stream", "sync"]).optional().default("stream"),
});

export async function POST(req: Request) {
  const userRow = await resolveUserFromRequest(req);
  if (!userRow) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  let parsedBody: z.infer<typeof ChatRequestSchema>;
  try {
    const raw = await req.json();
    const parsed = ChatRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return Response.json(
        { error: "Invalid chat payload", issues: parsed.error.issues },
        { status: 400 }
      );
    }
    parsedBody = parsed.data;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  try {
    const user = serializeUser(userRow);
    const pastOrders = await getUserOrders(user.id);
    const system = buildGenieSystemPrompt({ user, pastOrders });
    const tools = createGenieTools(user.id);
    const { model, providerName, modelId } = getGenieModel();

    if (parsedBody.mode === "sync") {
      const start = Date.now();
      const result = await generateText({
        model,
        system,
        messages: parsedBody.messages,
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
      messages: parsedBody.messages,
      tools,
      maxSteps: 8,
    });

    return result.toDataStreamResponse();
  } catch (err) {
    return Response.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Genie LLM service unavailable",
      },
      { status: 503 }
    );
  }
}
