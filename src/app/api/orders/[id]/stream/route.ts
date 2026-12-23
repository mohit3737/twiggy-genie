import { resolveUserFromRequest } from "@/lib/auth";
import { trackOrder } from "@/lib/commerce";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await resolveUserFromRequest(req);
  if (!user) {
    return new Response("Unauthorized", { status: 401 });
  }
  const { id } = await context.params;

  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream({
    async start(controller) {
      const push = (data: unknown) => {
        if (closed) return;
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
      };

      try {
        let lastStatus = "";
        for (let i = 0; i < 40; i++) {
          if (closed) break;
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
        if (!closed) {
          closed = true;
          controller.close();
        }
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
