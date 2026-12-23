"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Users, Plus, AlertTriangle, ArrowRight } from "lucide-react";

interface GroupState {
  code: string;
  restaurant: { id: string; name: string; cuisine: string } | null;
  host_diet: string;
  host_allergens: string[];
  items: {
    id: string;
    participant_name: string;
    dish_id: string;
    dish_name: string;
    unit_price: number;
    quantity: number;
    host_warning: string | null;
  }[];
  menu: {
    id: string;
    name: string;
    price: number;
    veg_type: string;
    spice_level: number;
    allergens: string[];
  }[];
}

export default function GroupOrderPage() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const [group, setGroup] = useState<GroupState | null>(null);
  const [name, setName] = useState("");
  const [statusMsg, setStatusMsg] = useState("");

  const load = useCallback(async () => {
    const res = await fetch(`/api/group/${params.code}`);
    if (res.ok) setGroup(await res.json());
  }, [params.code]);

  useEffect(() => {
    load();
  }, [load]);

  async function addItem(dishId: string) {
    if (!name.trim()) {
      setStatusMsg("Please enter your name first!");
      return;
    }
    setStatusMsg("");
    await fetch(`/api/group/${params.code}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ participant_name: name, dish_id: dishId, quantity: 1 }),
    });
    load();
  }

  async function syncToHost() {
    const res = await fetch(`/api/group/${params.code}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "sync_to_host" }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusMsg(data.error || "Only the host can import items.");
      return;
    }
    if (data.skipped?.length) {
      setStatusMsg(`Imported safe items. Skipped: ${data.skipped.join("; ")}`);
    } else {
      router.push("/");
    }
  }

  if (!group) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading group order...</div>;
  }

  return (
    <main className="max-w-4xl mx-auto p-6 space-y-6">
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Users className="w-5 h-5 text-orange-500" />
            Group Order #{group.code} — {group.restaurant?.name}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Host diet: <strong>{group.host_diet}</strong> • Host allergens:{" "}
            <strong>{group.host_allergens.join(", ") || "None"}</strong>
          </p>
        </div>
        <button
          onClick={syncToHost}
          className="px-4 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-semibold flex items-center gap-1.5"
        >
          Host: Import Safe Items to Cart <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {statusMsg && (
        <div className="bg-amber-50 border border-amber-200 text-amber-800 text-xs p-3 rounded-xl">
          {statusMsg}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
          <h2 className="text-sm font-bold">Add Your Dish</h2>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your name (e.g. Rohan)"
            className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm"
          />
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {group.menu.map((d) => (
              <div
                key={d.id}
                className="flex items-center justify-between p-2.5 rounded-xl border border-slate-100 text-xs"
              >
                <div>
                  <div className="font-semibold text-slate-800">{d.name}</div>
                  <div className="text-slate-500">
                    ₹{d.price} • {d.veg_type} • Spice {d.spice_level}/5
                    {d.allergens.length > 0 && ` • Allergens: ${d.allergens.join(", ")}`}
                  </div>
                </div>
                <button
                  onClick={() => addItem(d.id)}
                  className="px-2.5 py-1.5 rounded-lg bg-orange-50 text-orange-700 hover:bg-orange-100 font-medium flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
          <h2 className="text-sm font-bold">Group Cart ({group.items.length} items)</h2>
          {group.items.length === 0 ? (
            <p className="text-xs text-slate-400">No items added yet.</p>
          ) : (
            <div className="space-y-2">
              {group.items.map((item) => (
                <div key={item.id} className="p-2.5 rounded-xl bg-slate-50 text-xs space-y-1">
                  <div className="flex justify-between font-medium">
                    <span>
                      <strong>{item.participant_name}:</strong> {item.quantity}x {item.dish_name}
                    </span>
                    <span>₹{item.unit_price * item.quantity}</span>
                  </div>
                  {item.host_warning && (
                    <div className="text-red-600 flex items-center gap-1 text-[11px]">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      {item.host_warning}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
