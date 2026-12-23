import crypto from "crypto";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { users, type DietType } from "@/db/schema";
import { getCityCenter } from "./geo";
import { parseAllergens } from "./commerce";

export const AUTH_COOKIE_NAME = "twiggy_token";

export function serializeUser(u: typeof users.$inferSelect) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    city: u.city,
    address: u.address,
    lat: u.lat,
    lng: u.lng,
    diet: u.diet,
    allergens: parseAllergens(u.allergensJson),
    budget: u.budget,
  };
}

export function extractTokenFromRequest(req: Request): string | null {
  const authHeader = req.headers.get("authorization") || req.headers.get("Authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookieHeader = req.headers.get("cookie");
  if (cookieHeader) {
    const match = cookieHeader
      .split(";")
      .map((c) => c.trim())
      .find((c) => c.startsWith(`${AUTH_COOKIE_NAME}=`));
    if (match) {
      return decodeURIComponent(match.slice(AUTH_COOKIE_NAME.length + 1));
    }
  }
  return null;
}

export async function resolveUserFromRequest(req: Request) {
  await ensureSeeded();
  const token = extractTokenFromRequest(req);
  if (!token) return null;
  const [user] = await db.select().from(users).where(eq(users.token, token));
  return user ?? null;
}

export async function createEvalUser(input: {
  diet: DietType;
  allergens?: string[];
  city: string;
  budget?: number;
  address?: string;
  lat?: number;
  lng?: number;
}) {
  await ensureSeeded();
  const id = `eval_${crypto.randomUUID().slice(0, 12)}`;
  const token = `twg_${crypto.randomBytes(24).toString("hex")}`;
  const center = getCityCenter(input.city);
  const lat = typeof input.lat === "number" ? input.lat : center.lat;
  const lng = typeof input.lng === "number" ? input.lng : center.lng;

  await db.insert(users).values({
    id,
    email: `${id}@eval.twiggy.local`,
    name: `Eval User (${input.city})`,
    passwordHash: "eval",
    token,
    city: input.city,
    address: input.address || `City Center, ${input.city}`,
    lat,
    lng,
    diet: input.diet,
    allergensJson: JSON.stringify(input.allergens ?? []),
    budget: input.budget ?? 500,
    createdAt: Date.now(),
  });

  return { token, user_id: id };
}

export async function signupUser(input: {
  email: string;
  name: string;
  password: string;
  city?: string;
  address?: string;
  diet?: DietType;
  allergens?: string[];
  budget?: number;
}) {
  await ensureSeeded();
  const email = input.email.trim().toLowerCase();
  const [existing] = await db.select().from(users).where(eq(users.email, email));
  if (existing) {
    throw new Error("Email already registered");
  }

  const city = input.city || "Bengaluru";
  const center = getCityCenter(city);
  const id = `usr_${crypto.randomUUID().slice(0, 12)}`;
  const token = `twg_${crypto.randomBytes(24).toString("hex")}`;
  const passwordHash = await bcrypt.hash(input.password, 8);

  await db.insert(users).values({
    id,
    email,
    name: input.name.trim(),
    passwordHash,
    token,
    city,
    address: input.address || `Indiranagar, ${city}`,
    lat: center.lat,
    lng: center.lng,
    diet: input.diet ?? "veg",
    allergensJson: JSON.stringify(input.allergens ?? []),
    budget: input.budget ?? 500,
    createdAt: Date.now(),
  });

  const [created] = await db.select().from(users).where(eq(users.id, id));
  return { user: serializeUser(created), token };
}

export async function loginUser(emailRaw: string, password: string) {
  await ensureSeeded();
  const email = emailRaw.trim().toLowerCase();
  const [user] = await db.select().from(users).where(eq(users.email, email));
  if (!user) return null;
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) return null;
  return { user: serializeUser(user), token: user.token };
}

export async function updateUserProfile(
  userId: string,
  updates: {
    city?: string;
    address?: string;
    diet?: DietType;
    allergens?: string[];
    budget?: number;
  }
) {
  const [current] = await db.select().from(users).where(eq(users.id, userId));
  if (!current) throw new Error("User not found");

  const nextCity = updates.city ?? current.city;
  const center = getCityCenter(nextCity);

  await db
    .update(users)
    .set({
      city: nextCity,
      address: updates.address ?? current.address,
      lat: updates.city ? center.lat : current.lat,
      lng: updates.city ? center.lng : current.lng,
      diet: updates.diet ?? current.diet,
      allergensJson: updates.allergens
        ? JSON.stringify(updates.allergens)
        : current.allergensJson,
      budget: updates.budget ?? current.budget,
    })
    .where(eq(users.id, userId));

  const [updated] = await db.select().from(users).where(eq(users.id, userId));
  return serializeUser(updated);
}
