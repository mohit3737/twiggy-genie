"use client";

import { useCallback, useEffect, useState } from "react";
import { ProfileSidebar, type PastOrder, type UserProfile } from "@/components/ProfileSidebar";
import { GenieChat } from "@/components/GenieChat";
import { CartPanel, type CartView, type OrderView } from "@/components/CartPanel";

export default function HomePage() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [cart, setCart] = useState<CartView | null>(null);
  const [pastOrders, setPastOrders] = useState<PastOrder[]>([]);
  const [activeOrder, setActiveOrder] = useState<OrderView | null>(null);
  const [externalPrompt, setExternalPrompt] = useState("");
  const [groupBanner, setGroupBanner] = useState<string | null>(null);

  const refreshData = useCallback(async () => {
    const meRes = await fetch("/api/auth/me");
    if (meRes.ok) {
      const d = await meRes.json();
      setUser(d.user);
    }

    const [cartRes, ordRes] = await Promise.all([
      fetch("/api/cart"),
      fetch("/api/orders"),
    ]);
    if (cartRes.ok) {
      setCart(await cartRes.json());
    }
    if (ordRes.ok) {
      const d = await ordRes.json();
      setPastOrders(d.orders || []);
      const latest = d.orders?.[0];
      if (latest && latest.status !== "DELIVERED" && latest.status !== "CANCELLED") {
        setActiveOrder((prev) => prev ?? latest);
      }
    }
  }, []);

  useEffect(() => {
    refreshData();
  }, [refreshData]);

  async function handleCreateGroupLink() {
    const res = await fetch("/api/group", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ restaurant_id: cart?.restaurant?.id || "R001" }),
    });
    if (res.ok) {
      const data = await res.json();
      const fullUrl = `${window.location.origin}${data.url}`;
      setGroupBanner(fullUrl);
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 p-3 md:p-5">
      {groupBanner && (
        <div className="max-w-7xl mx-auto mb-3 bg-orange-50 border border-orange-200 rounded-xl px-4 py-2 flex items-center justify-between text-xs">
          <span>
            <strong>Group Order Link Ready:</strong> Share{" "}
            <a href={groupBanner} className="underline text-orange-700 font-semibold">
              {groupBanner}
            </a>{" "}
            with friends so they can add items!
          </span>
          <button
            onClick={() => setGroupBanner(null)}
            className="text-orange-700 font-semibold"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-4 h-[calc(100vh-2.5rem)]">
        <div className="lg:col-span-3 h-full overflow-hidden">
          <ProfileSidebar
            user={user}
            pastOrders={pastOrders}
            onProfileChange={(u) => {
              setUser((prev) => {
                if (prev && prev.id !== u.id) {
                  setActiveOrder(null);
                  setGroupBanner(null);
                }
                return u;
              });
              refreshData();
            }}
            onReorderPrompt={(txt) => setExternalPrompt(txt)}
            onCreateGroupLink={handleCreateGroupLink}
          />
        </div>

        <div className="lg:col-span-6 h-full overflow-hidden">
          <GenieChat
            externalPrompt={externalPrompt}
            onClearExternalPrompt={() => setExternalPrompt("")}
            onTurnComplete={refreshData}
          />
        </div>

        <div className="lg:col-span-3 h-full overflow-hidden">
          <CartPanel
            cart={cart}
            activeOrder={activeOrder}
            onCartUpdated={refreshData}
            onOrderPlaced={(o) => setActiveOrder(o)}
            onOrderUpdated={(o) => setActiveOrder(o)}
          />
        </div>
      </div>
    </main>
  );
}
