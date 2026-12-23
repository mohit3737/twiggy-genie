import crypto from "crypto";
import { NextResponse } from "next/server";
import { resolveUserFromRequest } from "@/lib/auth";
import { db } from "@/db";
import { groupCarts } from "@/db/schema";

export async function POST(req: Request) {
  const user = await resolveUserFromRequest(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const code = crypto.randomBytes(3).toString("hex").toUpperCase();
  await db.insert(groupCarts).values({
    code,
    hostUserId: user.id,
    restaurantId: body.restaurant_id || "R001",
    createdAt: Date.now(),
  });
  return NextResponse.json({ code, url: `/group/${code}` });
}
