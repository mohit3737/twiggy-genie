import { NextResponse } from "next/server";
import { resolveUserFromRequest } from "@/lib/auth";
import {
  cancelOrder,
  getUserOrders,
  placeOrder,
  previewOrder,
} from "@/lib/commerce";
import { GuardrailError } from "@/lib/guardrails";

export async function GET(req: Request) {
  const user = await resolveUserFromRequest(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const orders = await getUserOrders(user.id);
  return NextResponse.json({ orders });
}

export async function POST(req: Request) {
  const user = await resolveUserFromRequest(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const body = await req.json();
    if (body.action === "preview") {
      const preview = await previewOrder(user.id);
      return NextResponse.json(preview);
    }
    if (body.action === "cancel") {
      const cancelled = await cancelOrder(user.id, String(body.order_id));
      return NextResponse.json(cancelled);
    }
    const order = await placeOrder(user.id, {
      confirmation_id: String(body.confirmation_id || ""),
      high_value_confirmed: Boolean(body.high_value_confirmed),
    });
    return NextResponse.json(order);
  } catch (err) {
    if (err instanceof GuardrailError) {
      return NextResponse.json(
        { error: err.message, code: err.code, details: err.details },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "Order action failed" }, { status: 500 });
  }
}
