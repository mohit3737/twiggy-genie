import { describe, it, expect } from "vitest";
import { ensureSeeded } from "@/db/seed";
import { db } from "@/db";
import { restaurants, dishes } from "@/db/schema";
import { eq, count } from "drizzle-orm";

describe("Dataset seeding (Task 1)", () => {
  it("seeds 120 restaurants and 3000 dishes with exact dataset IDs idempotently", async () => {
    await ensureSeeded();
    await ensureSeeded();

    const [{ value: rCount }] = await db.select({ value: count() }).from(restaurants);
    const [{ value: dCount }] = await db.select({ value: count() }).from(dishes);

    expect(rCount).toBe(120);
    expect(dCount).toBe(3000);

    const [r001] = await db.select().from(restaurants).where(eq(restaurants.id, "R001"));
    expect(r001).toBeDefined();
    expect(r001.name).toBe("Chaat Hub 1");
    expect(r001.city).toBe("Bengaluru");
    expect(r001.isOpen).toBe(true);

    const [r013] = await db.select().from(restaurants).where(eq(restaurants.id, "R013"));
    expect(r013).toBeDefined();
    expect(r013.isOpen).toBe(false);

    const [d0001] = await db.select().from(dishes).where(eq(dishes.id, "D0001"));
    expect(d0001).toBeDefined();
    expect(d0001.restaurantId).toBe("R001");
    expect(d0001.name).toBe("Mysore Masala Dosa");
  });
});
