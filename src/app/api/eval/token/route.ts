import { NextResponse } from "next/server";
import { z } from "zod";
import { createEvalUser } from "@/lib/auth";

const EvalTokenSchema = z.object({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).default("veg"),
  allergens: z.array(z.string()).default([]),
  city: z.string().min(1).default("Bengaluru"),
  budget: z.number().int().positive().optional().default(500),
  address: z.string().optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
});

export async function POST(req: Request) {
  try {
    const json = await req.json();
    const parsed = EvalTokenSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid eval token profile", issues: parsed.error.issues },
        { status: 400 }
      );
    }
    const result = await createEvalUser(parsed.data);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create eval token" },
      { status: 500 }
    );
  }
}
