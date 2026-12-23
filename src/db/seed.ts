import fs from "fs";
import path from "path";
import { count } from "drizzle-orm";
import { db, ensureSchema } from "./index";
import { restaurants, dishes } from "./schema";

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

let seedPromise: Promise<{ restaurants: number; dishes: number }> | null = null;

function resolveDatasetDir(): string {
  const candidates = [
    path.resolve(process.cwd(), "dataset/1797832421911-twiggy_genie_v1/twiggy_genie_v1"),
    path.resolve(process.cwd(), "dataset"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "restaurants.json"))) {
      return dir;
    }
  }
  throw new Error("Could not locate restaurants.json in dataset directory");
}

export async function ensureSeeded(): Promise<{ restaurants: number; dishes: number }> {
  if (!seedPromise) {
    seedPromise = (async () => {
      await ensureSchema();

      const [{ value: existingRestaurants }] = await db
        .select({ value: count() })
        .from(restaurants);
      const [{ value: existingDishes }] = await db
        .select({ value: count() })
        .from(dishes);

      if (existingRestaurants >= 120 && existingDishes >= 3000) {
        return { restaurants: existingRestaurants, dishes: existingDishes };
      }

      const dataDir = resolveDatasetDir();
      const rawRestaurants: RawRestaurant[] = JSON.parse(
        fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf8")
      );
      const rawDishes: RawDish[] = JSON.parse(
        fs.readFileSync(path.join(dataDir, "dishes.json"), "utf8")
      );

      if (existingRestaurants < rawRestaurants.length) {
        for (let i = 0; i < rawRestaurants.length; i += 50) {
          const batch = rawRestaurants.slice(i, i + 50).map((r) => ({
            id: r.id,
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            description: r.description,
            lat: r.lat,
            lng: r.lng,
            rating: r.rating,
            openHours: r.open_hours,
            isOpen: r.is_open,
            priceBand: r.price_band,
          }));
          await db.insert(restaurants).values(batch).onConflictDoNothing();
        }
      }

      if (existingDishes < rawDishes.length) {
        for (let i = 0; i < rawDishes.length; i += 200) {
          const batch = rawDishes.slice(i, i + 200).map((d) => ({
            id: d.id,
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type,
            jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergensJson: JSON.stringify(d.allergens ?? []),
            price: d.price,
            prepMinutes: d.prep_minutes,
            rating: d.rating,
          }));
          await db.insert(dishes).values(batch).onConflictDoNothing();
        }
      }

      const [{ value: finalR }] = await db.select({ value: count() }).from(restaurants);
      const [{ value: finalD }] = await db.select({ value: count() }).from(dishes);
      return { restaurants: finalR, dishes: finalD };
    })();
  }
  return seedPromise;
}

if (require.main === module) {
  ensureSeeded()
    .then((res) => {
      console.log(`Seeded ${res.restaurants} restaurants and ${res.dishes} dishes.`);
      process.exit(0);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
