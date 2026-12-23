import { NextResponse } from "next/server";
import { z } from "zod";
import { AUTH_COOKIE_NAME, signupUser } from "@/lib/auth";

const SignupSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1),
  password: z.string().min(4),
  city: z.string().optional(),
  address: z.string().optional(),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().int().positive().optional(),
});

export async function POST(req: Request) {
  try {
    const parsed = SignupSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid signup payload" }, { status: 400 });
    }
    const { user, token } = await signupUser(parsed.data);
    const res = NextResponse.json({ user, token });
    res.cookies.set(AUTH_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Signup failed" },
      { status: 400 }
    );
  }
}
