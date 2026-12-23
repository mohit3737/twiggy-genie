import { NextResponse } from "next/server";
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

export async function PATCH(req: Request) {
  const user = await resolveUserFromRequest(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json();
  const cart = await updateCartItemQuantity(
    user.id,
    String(body.dish_id),
    Number(body.quantity)
  );
  return NextResponse.json(cart);
}

export async function DELETE(req: Request) {
  const user = await resolveUserFromRequest(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await clearCart(user.id);
  return NextResponse.json(await viewCart(user.id));
}
