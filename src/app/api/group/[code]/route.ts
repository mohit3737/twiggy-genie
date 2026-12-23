import crypto from "crypto";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { ensureSeeded } from "@/db/seed";
import {
  dishes,
  groupCartItems,
  groupCarts,
  restaurants,
  users,
} from "@/db/schema";
import { addToCart, parseAllergens } from "@/lib/commerce";
import { assertDietCompatible, assertNoAllergens } from "@/lib/guardrails";
import { resolveUserFromRequest } from "@/lib/auth";

export async function GET(
  _req: Request,
  context: { params: Promise<{ code: string }> }
) {
  await ensureSeeded();
  const { code } = await context.params;
  const [gc] = await db.select().from(groupCarts).where(eq(groupCarts.code, code));
  if (!gc) {
    return NextResponse.json({ error: "Group cart not found" }, { status: 404 });
  }
  const [host] = await db.select().from(users).where(eq(users.id, gc.hostUserId));
  const [rest] = gc.restaurantId
    ? await db.select().from(restaurants).where(eq(restaurants.id, gc.restaurantId))
    : [null];
  const menuDishes = gc.restaurantId
    ? await db.select().from(dishes).where(eq(dishes.restaurantId, gc.restaurantId))
    : [];
  const items = await db
    .select()
    .from(groupCartItems)
    .where(eq(groupCartItems.groupCode, code));

  const enrichedItems = await Promise.all(
    items.map(async (item) => {
      const [d] = await db.select().from(dishes).where(eq(dishes.id, item.dishId));
      let hostWarning: string | null = null;
      if (d && host) {
        try {
          assertDietCompatible(host.diet, {
            vegType: d.vegType,
            jainFriendly: d.jainFriendly,
            name: d.name,
          });
          assertNoAllergens(parseAllergens(host.allergensJson), {
            allergens: parseAllergens(d.allergensJson),
            name: d.name,
          });
        } catch (err) {
          hostWarning = err instanceof Error ? err.message : "Host guardrail warning";
        }
      }
      return {
        id: item.id,
        participant_name: item.participantName,
        dish_id: item.dishId,
        dish_name: d?.name ?? item.dishId,
        unit_price: d?.price ?? 0,
        quantity: item.quantity,
        host_warning: hostWarning,
      };
    })
  );

  return NextResponse.json({
    code: gc.code,
    restaurant: rest ? { id: rest.id, name: rest.name, cuisine: rest.cuisine } : null,
    host_diet: host?.diet ?? "veg",
    host_allergens: host ? parseAllergens(host.allergensJson) : [],
    items: enrichedItems,
    menu: menuDishes.slice(0, 25).map((d) => ({
      id: d.id,
      name: d.name,
      price: d.price,
      veg_type: d.vegType,
      spice_level: d.spiceLevel,
      allergens: parseAllergens(d.allergensJson),
    })),
  });
}

export async function POST(
  req: Request,
  context: { params: Promise<{ code: string }> }
) {
  await ensureSeeded();
  const { code } = await context.params;
  const [gc] = await db.select().from(groupCarts).where(eq(groupCarts.code, code));
  if (!gc) {
    return NextResponse.json({ error: "Group cart not found" }, { status: 404 });
  }
  const body = await req.json();

  // Host importing group items into their personal cart (hard-enforces host guardrails)
  if (body.action === "sync_to_host") {
    const user = await resolveUserFromRequest(req);
    if (!user || user.id !== gc.hostUserId) {
      return NextResponse.json({ error: "Only host can import group cart" }, { status: 403 });
    }
    const items = await db
      .select()
      .from(groupCartItems)
      .where(eq(groupCartItems.groupCode, code));
    const skipped: string[] = [];
    for (const item of items) {
      try {
        await addToCart(user.id, { dish_id: item.dishId, quantity: item.quantity });
      } catch (err) {
        skipped.push(
          `${item.participantName}'s item (${err instanceof Error ? err.message : "blocked"})`
        );
      }
    }
    return NextResponse.json({ synced: true, skipped });
  }

  const participantName = String(body.participant_name || "Friend").trim();
  const dishId = String(body.dish_id || "");
  const quantity = Math.max(1, Math.min(20, Number(body.quantity || 1)));

  await db.insert(groupCartItems).values({
    id: crypto.randomUUID(),
    groupCode: code,
    participantName,
    dishId,
    quantity,
    createdAt: Date.now(),
  });

  return NextResponse.json({ added: true });
}
