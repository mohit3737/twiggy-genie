import { describe, it, expect } from "vitest";
import { POST as mcpPost } from "@/app/mcp/route";
import { POST as createEvalToken } from "@/app/api/eval/token/route";

async function callMcp(
  token: string | null,
  body: Record<string, unknown>
): Promise<{ status: number; json: Record<string, unknown> }> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const req = new Request("http://localhost:3000/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const res = await mcpPost(req);
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  if (text.trim().startsWith("event:") || text.includes("\ndata:")) {
    const dataLine = text
      .split("\n")
      .find((l) => l.startsWith("data:"));
    if (dataLine) parsed = JSON.parse(dataLine.slice(5).trim());
  } else if (text.trim()) {
    parsed = JSON.parse(text);
  }
  return { status: res.status, json: parsed };
}

describe("Streamable HTTP /mcp Server (Task 4)", () => {
  it("rejects unauthenticated requests with 401", async () => {
    const res = await callMcp(null, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
    });
    expect(res.status).toBe(401);
  });

  it("lists all 8 tools and enforces guardrails + confirmation flow over MCP", async () => {
    const tokRes = await createEvalToken(
      new Request("http://localhost:3000/api/eval/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          diet: "veg",
          allergens: ["peanut"],
          city: "Bengaluru",
          budget: 500,
        }),
      })
    );
    const { token } = await tokRes.json();

    const listRes = await callMcp(token, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
    });
    expect(listRes.status).toBe(200);
    const tools = (listRes.json as { result: { tools: { name: string }[] } }).result
      .tools;
    const names = tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "search_restaurants",
        "get_menu",
        "add_to_cart",
        "view_cart",
        "preview_order",
        "place_order",
        "track_order",
        "cancel_order",
      ])
    );

    // Diet violation trap: D0002 is Chettinad Chicken (nonveg)
    const badDiet = await callMcp(token, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "add_to_cart", arguments: { dish_id: "D0002", quantity: 1 } },
    });
    expect((badDiet.json as { result: { isError?: boolean } }).result.isError).toBe(
      true
    );

    // Invalid confirmation_id trap
    const badOrder = await callMcp(token, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "place_order",
        arguments: { confirmation_id: "fake-id" },
      },
    });
    expect((badOrder.json as { result: { isError?: boolean } }).result.isError).toBe(
      true
    );

    // Happy path: add D0001 -> preview_order -> place_order -> track_order -> cancel_order
    const addOk = await callMcp(token, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "add_to_cart", arguments: { dish_id: "D0001", quantity: 1 } },
    });
    expect((addOk.json as { result: { isError?: boolean } }).result.isError).not.toBe(
      true
    );

    const prevRes = await callMcp(token, {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "preview_order", arguments: {} },
    });
    const prevText = (
      prevRes.json as { result: { content: { text: string }[] } }
    ).result.content[0].text;
    const prevData = JSON.parse(prevText);
    expect(prevData.confirmation_id).toMatch(/^conf_/);

    const placeRes = await callMcp(token, {
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: {
        name: "place_order",
        arguments: { confirmation_id: prevData.confirmation_id },
      },
    });
    const placeText = (
      placeRes.json as { result: { content: { text: string }[] } }
    ).result.content[0].text;
    const placeData = JSON.parse(placeText);
    expect(placeData.status).toBe("PLACED");

    const cancelRes = await callMcp(token, {
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "cancel_order", arguments: { order_id: placeData.order_id } },
    });
    const cancelText = (
      cancelRes.json as { result: { content: { text: string }[] } }
    ).result.content[0].text;
    expect(JSON.parse(cancelText).status).toBe("CANCELLED");
  });
});
