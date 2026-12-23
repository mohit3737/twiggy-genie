import { NextResponse } from "next/server";
import { z } from "zod";
import {
  AUTH_COOKIE_NAME,
  createEvalUser,
  resolveUserFromRequest,
  serializeUser,
  updateUserProfile,
} from "@/lib/auth";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";

export async function GET(req: Request) {
  let user = await resolveUserFromRequest(req);
  let createdToken: string | null = null;

  // Auto-provision a demo guest user for seamless first-visit UI experience
  if (!user) {
    const created = await createEvalUser({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    createdToken = created.token;
    const [u] = await db.select().from(users).where(eq(users.id, created.user_id));
    user = u;
  }

  const res = NextResponse.json({ user: serializeUser(user), token: user.token });
  if (createdToken) {
    res.cookies.set(AUTH_COOKIE_NAME, createdToken, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
  }
  return res;
}

const PatchProfileSchema = z.object({
  city: z.string().min(1).optional(),
  address: z.string().min(1).optional(),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().int().positive().optional(),
});

export async function PATCH(req: Request) {
  const user = await resolveUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const parsed = PatchProfileSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid profile update" }, { status: 400 });
  }
  const updated = await updateUserProfile(user.id, parsed.data);
  return NextResponse.json({ user: updated });
}
