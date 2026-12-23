"use client";

import { useEffect, useState } from "react";
import { ShoppingBag, CheckCircle2, Clock, XCircle, Truck } from "lucide-react";

export interface CartView {
  restaurant: { id: string; name: string; is_open: boolean } | null;
  items: {
    dish_id: string;
    name: string;
    unit_price: number;
    quantity: number;
    subtotal: number;
  }[];
  total_amount: number;
  eta_minutes: number;
  over_budget: boolean;
  user_budget: number;
}

export interface OrderView {
  order_id: string;
  restaurant_name: string;
  status: string;
  total_amount: number;
  eta_minutes: number;
}

export function CartPanel({
  cart,
  activeOrder,
  onCartUpdated,
  onOrderPlaced,
  onOrderUpdated,
}: {
  cart: CartView | null;
  activeOrder: OrderView | null;
  onCartUpdated: () => void;
  onOrderPlaced: (o: OrderView) => void;
  onOrderUpdated: (o: OrderView) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // SSE live order tracking (G3)
  useEffect(() => {
    if (!activeOrder) return;
    if (activeOrder.status === "DELIVERED" || activeOrder.status === "CANCELLED") {
      return;
    }
    const es = new EventSource(`/api/orders/${activeOrder.order_id}/stream`);
    es.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data.error) {
          es.close();
          return;
        }
        if (data.status) {
          onOrderUpdated(data);
        }
      } catch {
        // ignore parse errors
      }
    };
    es.onerror = () => {
      es.close();
    };
    return () => es.close();
  }, [activeOrder?.order_id, activeOrder?.status]);

  async function updateQty(dishId: string, qty: number) {
    setBusy(true);
    try {
      await fetch("/api/cart", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dish_id: dishId, quantity: qty }),
      });
      onCartUpdated();
    } finally {
      setBusy(false);
    }
  }

  async function quickCheckout() {
    setBusy(true);
    setError("");
    try {
      const prevRes = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "preview" }),
      });
      const prev = await prevRes.json();
      if (!prevRes.ok) {
        setError(prev.error || "Preview failed");
        return;
      }

      if (prev.requires_high_value_confirm) {
        const ok = window.confirm(
          `High-value order: Total is ₹${prev.total_amount} (above ₹2,000). Confirm placing this order?`
        );
        if (!ok) return;
      }

      const placeRes = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmation_id: prev.confirmation_id,
          high_value_confirmed: prev.requires_high_value_confirm,
        }),
      });
      const placed = await placeRes.json();
      if (!placeRes.ok) {
        setError(placed.error || "Order failed");
        return;
      }
      onOrderPlaced(placed);
      onCartUpdated();
    } finally {
      setBusy(false);
    }
  }

  async function cancelActiveOrder() {
    if (!activeOrder) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel", order_id: activeOrder.order_id }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Cancel failed");
        return;
      }
      onOrderUpdated({ ...activeOrder, status: data.status });
    } finally {
      setBusy(false);
    }
  }

  const steps = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

  return (
    <aside className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col gap-4 h-full overflow-y-auto">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
          <ShoppingBag className="w-4 h-4 text-orange-500" /> Live Cart
        </h2>
        {cart?.restaurant && (
          <span className="text-xs px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 font-medium">
            {cart.restaurant.name}
          </span>
        )}
      </div>

      {!cart || cart.items.length === 0 ? (
        <div className="text-xs text-slate-400 py-8 text-center border border-dashed border-slate-200 rounded-xl">
          Your cart is empty. Ask Genie to find & add dishes!
        </div>
      ) : (
        <div className="space-y-2.5">
          {cart.items.map((item) => (
            <div
              key={item.dish_id}
              className="flex items-center justify-between text-xs border-b border-slate-100 pb-2"
            >
              <div className="min-w-0 pr-2">
                <div className="font-medium text-slate-800 truncate">{item.name}</div>
                <div className="text-slate-500">₹{item.unit_price} each</div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  disabled={busy}
                  onClick={() => updateQty(item.dish_id, item.quantity - 1)}
                  className="w-6 h-6 rounded-md border border-slate-200 hover:bg-slate-50"
                >
                  -
                </button>
                <span className="w-5 text-center font-semibold">{item.quantity}</span>
                <button
                  disabled={busy}
                  onClick={() => updateQty(item.dish_id, item.quantity + 1)}
                  className="w-6 h-6 rounded-md border border-slate-200 hover:bg-slate-50"
                >
                  +
                </button>
              </div>
            </div>
          ))}

          <div className="pt-1 space-y-1 text-xs">
            <div className="flex justify-between font-semibold text-slate-900">
              <span>Total</span>
              <span>₹{cart.total_amount}</span>
            </div>
            <div className="flex justify-between text-slate-500">
              <span>Estimated Delivery</span>
              <span>{cart.eta_minutes} mins</span>
            </div>
            {cart.over_budget && (
              <div className="text-[11px] text-amber-700 bg-amber-50 px-2 py-1 rounded-lg">
                Exceeds your default budget (₹{cart.user_budget})
              </div>
            )}
          </div>

          <button
            disabled={busy}
            onClick={quickCheckout}
            className="w-full py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-semibold transition"
          >
            Preview & Place Order (₹{cart.total_amount})
          </button>
        </div>
      )}

      {error && (
        <div className="text-xs text-red-600 bg-red-50 p-2 rounded-lg">{error}</div>
      )}

      {activeOrder && (
        <div className="border-t border-slate-200 pt-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-800 flex items-center gap-1">
              <Truck className="w-3.5 h-3.5 text-orange-500" /> Live Order Tracker
            </span>
            <span className="text-[11px] font-mono text-slate-500">
              {activeOrder.order_id}
            </span>
          </div>
          <div className="text-xs text-slate-600">
            {activeOrder.restaurant_name} • ₹{activeOrder.total_amount}
          </div>

          {activeOrder.status === "CANCELLED" ? (
            <div className="flex items-center gap-1.5 text-xs text-red-600 font-medium bg-red-50 p-2 rounded-lg">
              <XCircle className="w-4 h-4" /> Order Cancelled
            </div>
          ) : (
            <div className="space-y-1.5">
              {steps.map((s) => {
                const idx = steps.indexOf(s);
                const cur = steps.indexOf(activeOrder.status);
                const done = idx <= cur;
                return (
                  <div
                    key={s}
                    className={`flex items-center gap-2 text-[11px] ${
                      done ? "text-emerald-700 font-semibold" : "text-slate-400"
                    }`}
                  >
                    {done ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Clock className="w-3.5 h-3.5" />
                    )}
                    <span>{s.replaceAll("_", " ")}</span>
                  </div>
                );
              })}
            </div>
          )}

          {(activeOrder.status === "PLACED" || activeOrder.status === "ACCEPTED") && (
            <button
              disabled={busy}
              onClick={cancelActiveOrder}
              className="w-full py-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 text-xs font-medium"
            >
              Cancel Order
            </button>
          )}
        </div>
      )}
    </aside>
  );
}
