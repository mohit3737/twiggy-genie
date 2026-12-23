import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveUserFromRequest } from "@/lib/auth";
import {
  addToCart,
  clearCart,
  updateCartItemQuantity,
  viewCart,
} from "@/lib/commerce";
import { GuardrailError } from "@/lib/guardrails";

export async function GET(req: Request) {
  const user = await resolveUserFromRequest(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const cart = await viewCart(user.id);
  return NextResponse.json(cart);
}

export async function POST(req: Request) {
  const user = await resolveUserFromRequest(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const body = await req.json();
    const cart = await addToCart(user.id, {
      dish_id: body.dish_id,
      quantity: body.quantity,
      replace_cart: body.replace_cart,
    });
    return NextResponse.json(cart);
  } catch (err) {
    if (err instanceof GuardrailError) {
      return NextResponse.json(
        { error: err.message, code: err.code, details: err.details },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "Failed to add to cart" }, { status: 500 });
  }
}

const PatchCartSchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.number().int().min(0).max(50),
});

export async function PATCH(req: Request) {
  const user = await resolveUserFromRequest(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const parsed = PatchCartSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid cart update payload", issues: parsed.error.issues },
        { status: 400 }
      );
    }
    const cart = await updateCartItemQuantity(
      user.id,
      parsed.data.dish_id,
      parsed.data.quantity
    );
    return NextResponse.json(cart);
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  const user = await resolveUserFromRequest(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await clearCart(user.id);
  return NextResponse.json(await viewCart(user.id));
}
