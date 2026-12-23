import { NextResponse } from "next/server";
import { resolveUserFromRequest } from "@/lib/auth";
import { getMenu, searchRestaurants } from "@/lib/commerce";
import { GuardrailError } from "@/lib/guardrails";

export async function GET(req: Request) {
  const user = await resolveUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const restaurantId = searchParams.get("restaurant_id");

  try {
    if (restaurantId) {
      const menu = await getMenu(user.id, {
        restaurant_id: restaurantId,
        veg_only: searchParams.get("veg_only") === "true",
        max_price: searchParams.get("max_price")
          ? Number(searchParams.get("max_price"))
          : undefined,
        max_spice_level: searchParams.get("max_spice_level")
          ? Number(searchParams.get("max_spice_level"))
          : undefined,
      });
      return NextResponse.json(menu);
    }

    const list = await searchRestaurants(user.id, {
      city: searchParams.get("city") || undefined,
      cuisine: searchParams.get("cuisine") || undefined,
      veg_only: searchParams.get("veg_only") === "true",
      max_price: searchParams.get("max_price")
        ? Number(searchParams.get("max_price"))
        : undefined,
      min_rating: searchParams.get("min_rating")
        ? Number(searchParams.get("min_rating"))
        : undefined,
      max_eta_minutes: searchParams.get("max_eta_minutes")
        ? Number(searchParams.get("max_eta_minutes"))
        : undefined,
      query: searchParams.get("query") || undefined,
    });
    return NextResponse.json({ restaurants: list });
  } catch (err) {
    if (err instanceof GuardrailError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
