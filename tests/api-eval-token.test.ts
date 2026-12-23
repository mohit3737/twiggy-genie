import { describe, it, expect } from "vitest";
import { POST as createEvalToken } from "@/app/api/eval/token/route";
import { resolveUserFromRequest } from "@/lib/auth";
import { parseAllergens } from "@/lib/commerce";

describe("Auth & /api/eval/token (Task 3)", () => {
  it("creates an isolated user with profile and resolves Bearer token", async () => {
    const req = new Request("http://localhost:3000/api/eval/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: 300,
      }),
    });

    const res = await createEvalToken(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.token).toBeTruthy();
    expect(body.user_id).toBeTruthy();

    const authReq = new Request("http://localhost:3000/mcp", {
      headers: { Authorization: `Bearer ${body.token}` },
    });
    const resolved = await resolveUserFromRequest(authReq);
    expect(resolved).not.toBeNull();
    expect(resolved!.id).toBe(body.user_id);
    expect(resolved!.diet).toBe("veg");
    expect(parseAllergens(resolved!.allergensJson)).toEqual(["peanut"]);
    expect(resolved!.city).toBe("Bengaluru");
    expect(resolved!.budget).toBe(300);

    // Second call creates a distinct fresh user
    const res2 = await createEvalToken(
      new Request("http://localhost:3000/api/eval/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          diet: "jain",
          allergens: [],
          city: "Mumbai",
          budget: 500,
        }),
      })
    );
    const body2 = await res2.json();
    expect(body2.token).not.toBe(body.token);
    expect(body2.user_id).not.toBe(body.user_id);
  });
});
