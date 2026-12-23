"use client";

import { useState } from "react";
import { User, ShieldAlert, MapPin, Wallet, History, Share2, LogIn } from "lucide-react";

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  budget: number;
}

export interface PastOrder {
  order_id: string;
  restaurant_name: string;
  status: string;
  total_amount: number;
  items: { dish_id: string; name: string; quantity: number }[];
}

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = ["peanut", "dairy", "gluten", "soy", "egg", "shellfish", "tree_nut"];

export function ProfileSidebar({
  user,
  pastOrders,
  onProfileChange,
  onReorderPrompt,
  onCreateGroupLink,
}: {
  user: UserProfile | null;
  pastOrders: PastOrder[];
  onProfileChange: (u: UserProfile) => void;
  onReorderPrompt: (text: string) => void;
  onCreateGroupLink: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [authMode, setAuthMode] = useState<"none" | "login" | "signup">("none");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [authError, setAuthError] = useState("");

  if (!user) {
    return (
      <aside className="bg-white border border-slate-200 rounded-2xl p-4 animate-pulse h-96" />
    );
  }

  async function patchProfile(updates: Partial<UserProfile>) {
    setSaving(true);
    try {
      const res = await fetch("/api/auth/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updates),
      });
      if (res.ok) {
        const data = await res.json();
        onProfileChange(data.user);
      }
    } finally {
      setSaving(false);
    }
  }

  function toggleAllergen(a: string) {
    if (!user) return;
    const next = user.allergens.includes(a)
      ? user.allergens.filter((x) => x !== a)
      : [...user.allergens, a];
    patchProfile({ allergens: next });
  }

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError("");
    const endpoint = authMode === "login" ? "/api/auth/login" : "/api/auth/signup";
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        authMode === "login"
          ? { email, password }
          : { email, password, name, city: user?.city, diet: user?.diet }
      ),
    });
    const data = await res.json();
    if (!res.ok) {
      setAuthError(data.error || "Auth failed");
      return;
    }
    onProfileChange(data.user);
    setAuthMode("none");
  }

  return (
    <aside className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col gap-4 h-full overflow-y-auto">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-9 h-9 rounded-full bg-orange-100 text-orange-600 flex items-center justify-center font-bold">
            <User className="w-4 h-4" />
          </div>
          <div>
            <div className="text-sm font-semibold text-slate-900">{user.name}</div>
            <div className="text-xs text-slate-500">{user.email}</div>
          </div>
        </div>
        <button
          onClick={() => setAuthMode(authMode === "none" ? "login" : "none")}
          className="text-xs px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 flex items-center gap-1"
        >
          <LogIn className="w-3 h-3" />
          {authMode === "none" ? "Account" : "Close"}
        </button>
      </div>

      {authMode !== "none" && (
        <form onSubmit={handleAuthSubmit} className="bg-slate-50 p-3 rounded-xl flex flex-col gap-2 text-xs">
          <div className="flex gap-2 font-medium">
            <button
              type="button"
              onClick={() => setAuthMode("login")}
              className={authMode === "login" ? "text-orange-600 underline" : "text-slate-500"}
            >
              Login
            </button>
            <button
              type="button"
              onClick={() => setAuthMode("signup")}
              className={authMode === "signup" ? "text-orange-600 underline" : "text-slate-500"}
            >
              Sign Up
            </button>
          </div>
          {authMode === "signup" && (
            <input
              className="border rounded-lg px-2.5 py-1.5 bg-white"
              placeholder="Your name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          )}
          <input
            className="border rounded-lg px-2.5 py-1.5 bg-white"
            type="email"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <input
            className="border rounded-lg px-2.5 py-1.5 bg-white"
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          {authError && <div className="text-red-600">{authError}</div>}
          <button
            type="submit"
            className="bg-orange-500 text-white rounded-lg py-1.5 font-medium hover:bg-orange-600"
          >
            {authMode === "login" ? "Log In" : "Create Account"}
          </button>
        </form>
      )}

      <div className="space-y-3 text-xs">
        <div>
          <label className="font-medium text-slate-600 flex items-center gap-1 mb-1">
            <MapPin className="w-3.5 h-3.5 text-orange-500" /> City
          </label>
          <select
            className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white"
            value={user.city}
            disabled={saving}
            onChange={(e) => patchProfile({ city: e.target.value })}
          >
            {CITIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="font-medium text-slate-600 block mb-1">Diet Preference</label>
          <div className="grid grid-cols-2 gap-1.5">
            {(["veg", "jain", "eggetarian", "nonveg"] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => patchProfile({ diet: d })}
                className={`py-1.5 px-2 rounded-lg border font-medium capitalize transition ${
                  user.diet === d
                    ? "bg-emerald-50 border-emerald-500 text-emerald-700"
                    : "border-slate-200 text-slate-600 hover:bg-slate-50"
                }`}
              >
                {d}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="font-medium text-slate-600 flex items-center gap-1 mb-1">
            <ShieldAlert className="w-3.5 h-3.5 text-red-500" /> Allergens (Hard-Blocked)
          </label>
          <div className="flex flex-wrap gap-1.5">
            {ALLERGENS.map((a) => {
              const active = user.allergens.includes(a);
              return (
                <button
                  key={a}
                  type="button"
                  onClick={() => toggleAllergen(a)}
                  className={`px-2 py-1 rounded-full border text-[11px] transition ${
                    active
                      ? "bg-red-50 border-red-400 text-red-700 font-medium"
                      : "border-slate-200 text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {a}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className="font-medium text-slate-600 flex items-center gap-1 mb-1">
            <Wallet className="w-3.5 h-3.5 text-orange-500" /> Default Budget: ₹{user.budget}
          </label>
          <input
            type="range"
            min={150}
            max={2500}
            step={50}
            value={user.budget}
            onChange={(e) => patchProfile({ budget: Number(e.target.value) })}
            className="w-full accent-orange-500"
          />
        </div>
      </div>

      <button
        type="button"
        onClick={onCreateGroupLink}
        className="w-full py-2 px-3 rounded-xl bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
      >
        <Share2 className="w-3.5 h-3.5" />
        Start Group Order Link
      </button>

      {pastOrders.length > 0 && (
        <div className="border-t border-slate-100 pt-3">
          <div className="text-xs font-semibold text-slate-700 flex items-center gap-1 mb-2">
            <History className="w-3.5 h-3.5 text-orange-500" /> Past Orders (Memory)
          </div>
          <div className="space-y-2">
            {pastOrders.slice(0, 3).map((o) => (
              <button
                key={o.order_id}
                type="button"
                onClick={() =>
                  onReorderPrompt(
                    `Order my usual from ${o.restaurant_name}: ${o.items
                      .map((i) => `${i.quantity}x ${i.name}`)
                      .join(", ")}`
                  )
                }
                className="w-full text-left p-2 rounded-xl border border-slate-100 hover:border-orange-200 hover:bg-orange-50/40 transition"
              >
                <div className="text-xs font-medium text-slate-800">{o.restaurant_name}</div>
                <div className="text-[11px] text-slate-500 truncate">
                  {o.items.map((i) => `${i.quantity}x ${i.name}`).join(", ")}
                </div>
                <div className="text-[11px] text-orange-600 font-medium mt-0.5">
                  ₹{o.total_amount} • Click to reorder
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
