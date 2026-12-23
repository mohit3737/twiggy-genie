import { resolveUserFromRequest } from "@/lib/auth";
import { trackOrder } from "@/lib/commerce";
import { GuardrailError } from "@/lib/guardrails";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await resolveUserFromRequest(req);
  if (!user) {
    return new Response("Unauthorized", { status: 401 });
  }
  const { id } = await context.params;

  try {
    await trackOrder(user.id, id);
  } catch (err) {
    if (err instanceof GuardrailError && err.code === "ORDER_NOT_FOUND") {
      return new Response(JSON.stringify({ error: err.message }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("Failed to track order", { status: 500 });
  }

  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream({
    async start(controller) {
      const safeClose = () => {
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            // already closed
          }
        }
      };

      req.signal.addEventListener("abort", safeClose);

      const push = (data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
        } catch {
          safeClose();
        }
      };

      try {
        let lastStatus = "";
        for (let i = 0; i < 40; i++) {
          if (closed || req.signal.aborted) break;
          const status = await trackOrder(user.id, id);
          if (status.status !== lastStatus) {
            push(status);
            lastStatus = status.status;
          }
          if (status.status === "DELIVERED" || status.status === "CANCELLED") {
            break;
          }
          await new Promise((r) => setTimeout(r, 3000));
        }
      } catch (err) {
        push({ error: err instanceof Error ? err.message : "Track error" });
      } finally {
        safeClose();
      }
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
