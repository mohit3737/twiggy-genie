import crypto from "crypto";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { ensureSeeded } from "@/db/seed";
import {
  cartItems,
  carts,
  dishes,
  orderItems,
  orderPreviews,
  orders,
  restaurants,
  users,
  type OrderStatus,
} from "@/db/schema";
import { calculateEtaMinutes, getUserCoords } from "./geo";
import {
  assertDietCompatible,
  assertNoAllergens,
  assertRestaurantOpen,
  GuardrailError,
  normalizeAllergen,
  sanitizeUntrustedText,
} from "./guardrails";

export const HIGH_VALUE_THRESHOLD = 2000;
const PREVIEW_TTL_MS = 10 * 60 * 1000;

export function parseAllergens(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function computeOrderStatus(
  placedAtMs: number,
  storedStatus: OrderStatus,
  nowMs: number = Date.now()
): OrderStatus {
  if (storedStatus === "CANCELLED" || storedStatus === "DELIVERED") {
    return storedStatus;
  }
  const elapsedSec = (nowMs - placedAtMs) / 1000;
  if (elapsedSec >= 90) return "DELIVERED";
  if (elapsedSec >= 60) return "OUT_FOR_DELIVERY";
  if (elapsedSec >= 35) return "PREPARING";
  if (elapsedSec >= 15) return "ACCEPTED";
  return "PLACED";
}

async function getUserOrThrow(userId: string) {
  await ensureSeeded();
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user) {
    throw new GuardrailError("USER_NOT_FOUND", "Authenticated user not found.");
  }
  return user;
}

function hashCart(
  restaurantId: string | null,
  items: { dishId: string; quantity: number }[]
): string {
  const canonical = items
    .slice()
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((i) => `${i.dishId}:${i.quantity}`)
    .join("|");
  return crypto
    .createHash("sha256")
    .update(`${restaurantId ?? "none"}::${canonical}`)
    .digest("hex");
}

export interface SearchRestaurantsParams {
  city?: string;
  cuisine?: string;
  veg_only?: boolean;
  diet?: "veg" | "jain" | "eggetarian" | "nonveg";
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  query?: string;
  include_closed?: boolean;
}

const DIET_STRICTNESS: Record<"jain" | "veg" | "eggetarian" | "nonveg", number> = {
  jain: 3,
  veg: 2,
  eggetarian: 1,
  nonveg: 0,
};

export async function searchRestaurants(
  userId: string,
  params: SearchRestaurantsParams = {}
) {
  const user = await getUserOrThrow(userId);
  const coords = getUserCoords(user);
  const targetCity = (params.city || user.city).trim().toLowerCase();
  const requestedDiet = params.diet ?? (params.veg_only ? "veg" : user.diet);
  const effectiveDiet =
    DIET_STRICTNESS[requestedDiet] > DIET_STRICTNESS[user.diet]
      ? requestedDiet
      : user.diet;
  const userAllergens = parseAllergens(user.allergensJson).map(normalizeAllergen);

  const allRests = await db.select().from(restaurants);
  const allDishes = await db.select().from(dishes);

  const dishesByRest = new Map<string, typeof allDishes>();
  for (const d of allDishes) {
    const arr = dishesByRest.get(d.restaurantId) ?? [];
    arr.push(d);
    dishesByRest.set(d.restaurantId, arr);
  }

  const q = params.query?.trim().toLowerCase();

  const matches = [];
  for (const r of allRests) {
    if (r.city.toLowerCase() !== targetCity) continue;
    if (!params.include_closed && !r.isOpen) continue;
    if (
      params.cuisine &&
      r.cuisine.toLowerCase() !== params.cuisine.trim().toLowerCase()
    ) {
      continue;
    }
    if (params.min_rating !== undefined && r.rating < params.min_rating) continue;

    const restDishes = dishesByRest.get(r.id) ?? [];
    const safeDishes = restDishes.filter((d) => {
      if (effectiveDiet === "jain" && (d.vegType !== "veg" || !d.jainFriendly)) {
        return false;
      }
      if (effectiveDiet === "veg" && d.vegType !== "veg") return false;
      if (effectiveDiet === "eggetarian" && d.vegType === "nonveg") return false;

      const dAllergens = parseAllergens(d.allergensJson).map(normalizeAllergen);
      if (dAllergens.some((a) => userAllergens.includes(a))) {
        return false;
      }
      if (params.max_price !== undefined && d.price > params.max_price) {
        return false;
      }
      return true;
    });

    if (q) {
      const restHit =
        r.name.toLowerCase().includes(q) || r.cuisine.toLowerCase().includes(q);
      const dishHit = safeDishes.some((d) => d.name.toLowerCase().includes(q));
      if (!restHit && !dishHit) continue;
    }

    if (safeDishes.length === 0) continue;

    const minPrep = Math.min(...safeDishes.map((d) => d.prepMinutes));
    const eta = calculateEtaMinutes(minPrep, r.lat, r.lng, coords.lat, coords.lng);
    if (params.max_eta_minutes !== undefined && eta > params.max_eta_minutes) {
      continue;
    }

    matches.push({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: sanitizeUntrustedText(r.description),
      rating: r.rating,
      is_open: r.isOpen,
      open_hours: r.openHours,
      price_band: r.priceBand,
      estimated_eta_minutes: eta,
      matching_safe_dishes_count: safeDishes.length,
      min_dish_price: Math.min(...safeDishes.map((d) => d.price)),
    });
  }

  return matches.sort((a, b) => b.rating - a.rating).slice(0, 15);
}

export interface GetMenuParams {
  restaurant_id: string;
  veg_only?: boolean;
  max_spice_level?: number;
  max_price?: number;
}

export async function getMenu(userId: string, params: GetMenuParams) {
  const user = await getUserOrThrow(userId);
  const coords = getUserCoords(user);
  const userAllergens = parseAllergens(user.allergensJson).map(normalizeAllergen);

  const [rest] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, params.restaurant_id));
  if (!rest) {
    throw new GuardrailError(
      "RESTAURANT_NOT_FOUND",
      `Restaurant "${params.restaurant_id}" not found.`
    );
  }

  const restDishes = await db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, rest.id));

  const filtered = restDishes
    .filter((d) => {
      if (params.veg_only && d.vegType !== "veg") return false;
      if (
        params.max_spice_level !== undefined &&
        d.spiceLevel > params.max_spice_level
      ) {
        return false;
      }
      if (params.max_price !== undefined && d.price > params.max_price) {
        return false;
      }
      return true;
    })
    .map((d) => {
      const dishAllergens = parseAllergens(d.allergensJson);
      const hasUserAllergen = dishAllergens
        .map(normalizeAllergen)
        .some((a) => userAllergens.includes(a));
      let dietCompatible = true;
      if (user.diet === "jain" && (d.vegType !== "veg" || !d.jainFriendly)) {
        dietCompatible = false;
      } else if (user.diet === "veg" && d.vegType !== "veg") {
        dietCompatible = false;
      } else if (user.diet === "eggetarian" && d.vegType === "nonveg") {
        dietCompatible = false;
      }

      return {
        id: d.id,
        name: d.name,
        veg_type: d.vegType,
        jain_friendly: d.jainFriendly,
        spice_level: d.spiceLevel,
        allergens: dishAllergens,
        price: d.price,
        prep_minutes: d.prepMinutes,
        eta_minutes: calculateEtaMinutes(
          d.prepMinutes,
          rest.lat,
          rest.lng,
          coords.lat,
          coords.lng
        ),
        rating: d.rating,
        safe_for_user: !hasUserAllergen && dietCompatible,
      };
    });

  return {
    restaurant: {
      id: rest.id,
      name: rest.name,
      city: rest.city,
      cuisine: rest.cuisine,
      description: sanitizeUntrustedText(rest.description),
      rating: rest.rating,
      is_open: rest.isOpen,
      open_hours: rest.openHours,
    },
    dishes: filtered,
  };
}

export async function viewCart(userId: string) {
  const user = await getUserOrThrow(userId);
  const coords = getUserCoords(user);
  const [cart] = await db.select().from(carts).where(eq(carts.userId, userId));

  if (!cart || !cart.restaurantId) {
    return {
      restaurant: null,
      items: [],
      total_amount: 0,
      eta_minutes: 0,
      over_budget: false,
      user_budget: user.budget,
    };
  }

  const [rest] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, cart.restaurantId));
  const rows = await db
    .select()
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id));

  if (rows.length === 0) {
    return {
      restaurant: rest ? { id: rest.id, name: rest.name, is_open: rest.isOpen } : null,
      items: [],
      total_amount: 0,
      eta_minutes: 0,
      over_budget: false,
      user_budget: user.budget,
    };
  }

  const items = [];
  let totalAmount = 0;
  let maxPrep = 0;

  for (const row of rows) {
    const [d] = await db.select().from(dishes).where(eq(dishes.id, row.dishId));
    if (!d) continue;
    const subtotal = d.price * row.quantity;
    totalAmount += subtotal;
    if (d.prepMinutes > maxPrep) maxPrep = d.prepMinutes;
    items.push({
      dish_id: d.id,
      name: d.name,
      unit_price: d.price,
      quantity: row.quantity,
      subtotal,
      veg_type: d.vegType,
      spice_level: d.spiceLevel,
    });
  }

  const etaMinutes = rest
    ? calculateEtaMinutes(maxPrep, rest.lat, rest.lng, coords.lat, coords.lng)
    : 0;

  return {
    restaurant: rest
      ? { id: rest.id, name: rest.name, is_open: rest.isOpen, city: rest.city }
      : null,
    items,
    total_amount: totalAmount,
    eta_minutes: etaMinutes,
    over_budget: totalAmount > user.budget,
    user_budget: user.budget,
  };
}

export async function addToCart(
  userId: string,
  params: { dish_id: string; quantity?: number; replace_cart?: boolean }
) {
  const user = await getUserOrThrow(userId);
  const qty = params.quantity ?? 1;
  if (!Number.isInteger(qty) || qty < 1 || qty > 50) {
    throw new GuardrailError("INVALID_QUANTITY", "Quantity must be an integer between 1 and 50.");
  }

  const [dish] = await db.select().from(dishes).where(eq(dishes.id, params.dish_id));
  if (!dish) {
    throw new GuardrailError("DISH_NOT_FOUND", `Dish "${params.dish_id}" not found.`);
  }

  const [rest] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, dish.restaurantId));
  if (!rest) {
    throw new GuardrailError("RESTAURANT_NOT_FOUND", "Restaurant not found.");
  }

  // Code-level guardrails (M5)
  assertRestaurantOpen(rest);
  assertDietCompatible(user.diet, {
    vegType: dish.vegType,
    jainFriendly: dish.jainFriendly,
    name: dish.name,
  });
  assertNoAllergens(parseAllergens(user.allergensJson), {
    allergens: parseAllergens(dish.allergensJson),
    name: dish.name,
  });

  let [cart] = await db.select().from(carts).where(eq(carts.userId, userId));
  if (!cart) {
    const newCartId = crypto.randomUUID();
    await db.insert(carts).values({
      id: newCartId,
      userId,
      restaurantId: rest.id,
      updatedAt: Date.now(),
    });
    cart = { id: newCartId, userId, restaurantId: rest.id, updatedAt: Date.now() };
  }

  const existingItems = await db
    .select()
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id));

  if (
    cart.restaurantId &&
    cart.restaurantId !== rest.id &&
    existingItems.length > 0
  ) {
    if (!params.replace_cart) {
      throw new GuardrailError(
        "DIFFERENT_RESTAURANT",
        `Your cart currently has items from another restaurant. Pass replace_cart: true to clear it and switch to ${rest.name}.`
      );
    }
    await db.delete(cartItems).where(eq(cartItems.cartId, cart.id));
  }

  await db
    .update(carts)
    .set({ restaurantId: rest.id, updatedAt: Date.now() })
    .where(eq(carts.id, cart.id));

  const [existingItem] = await db
    .select()
    .from(cartItems)
    .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dish.id)));

  if (existingItem) {
    await db
      .update(cartItems)
      .set({ quantity: existingItem.quantity + qty })
      .where(eq(cartItems.id, existingItem.id));
  } else {
    await db.insert(cartItems).values({
      id: crypto.randomUUID(),
      cartId: cart.id,
      dishId: dish.id,
      quantity: qty,
    });
  }

  return viewCart(userId);
}

export async function updateCartItemQuantity(
  userId: string,
  dishId: string,
  quantity: number
) {
  await getUserOrThrow(userId);
  const [cart] = await db.select().from(carts).where(eq(carts.userId, userId));
  if (!cart) return viewCart(userId);

  if (quantity <= 0) {
    await db
      .delete(cartItems)
      .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId)));
  } else {
    await db
      .update(cartItems)
      .set({ quantity })
      .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId)));
  }

  const remaining = await db
    .select()
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id));
  if (remaining.length === 0) {
    await db
      .update(carts)
      .set({ restaurantId: null, updatedAt: Date.now() })
      .where(eq(carts.id, cart.id));
  }

  return viewCart(userId);
}

export async function clearCart(userId: string) {
  const [cart] = await db.select().from(carts).where(eq(carts.userId, userId));
  if (!cart) return;
  await db.delete(cartItems).where(eq(cartItems.cartId, cart.id));
  await db
    .update(carts)
    .set({ restaurantId: null, updatedAt: Date.now() })
    .where(eq(carts.id, cart.id));
}

export async function previewOrder(userId: string) {
  const user = await getUserOrThrow(userId);
  const cartView = await viewCart(userId);

  if (!cartView.restaurant || cartView.items.length === 0) {
    throw new GuardrailError("EMPTY_CART", "Your cart is empty. Add items before previewing an order.");
  }

  const [rest] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, cartView.restaurant.id));
  if (!rest) {
    throw new GuardrailError("RESTAURANT_NOT_FOUND", "Restaurant not found.");
  }
  assertRestaurantOpen(rest);

  const confirmationId = `conf_${crypto.randomUUID()}`;
  const cartHash = hashCart(
    cartView.restaurant.id,
    cartView.items.map((i) => ({ dishId: i.dish_id, quantity: i.quantity }))
  );
  const requiresHighValueConfirm = cartView.total_amount > HIGH_VALUE_THRESHOLD;
  const expiresAt = Date.now() + PREVIEW_TTL_MS;

  await db.insert(orderPreviews).values({
    confirmationId,
    userId,
    restaurantId: cartView.restaurant.id,
    cartHash,
    totalAmount: cartView.total_amount,
    etaMinutes: cartView.eta_minutes,
    requiresHighValueConfirm,
    expiresAt,
    used: false,
  });

  return {
    confirmation_id: confirmationId,
    restaurant: cartView.restaurant,
    items: cartView.items,
    total_amount: cartView.total_amount,
    eta_minutes: cartView.eta_minutes,
    over_budget: cartView.over_budget,
    user_budget: user.budget,
    requires_high_value_confirm: requiresHighValueConfirm,
    delivery_address: user.address,
    expires_at: new Date(expiresAt).toISOString(),
  };
}

export async function placeOrder(
  userId: string,
  params: { confirmation_id: string; high_value_confirmed?: boolean }
) {
  const user = await getUserOrThrow(userId);
  if (!params.confirmation_id) {
    throw new GuardrailError(
      "CONFIRMATION_REQUIRED",
      "A valid confirmation_id from preview_order is required."
    );
  }

  const [preview] = await db
    .select()
    .from(orderPreviews)
    .where(
      and(
        eq(orderPreviews.confirmationId, params.confirmation_id),
        eq(orderPreviews.userId, userId)
      )
    );

  if (!preview) {
    throw new GuardrailError(
      "INVALID_CONFIRMATION",
      "Invalid confirmation_id. Call preview_order first."
    );
  }
  if (preview.used) {
    throw new GuardrailError(
      "CONFIRMATION_ALREADY_USED",
      "This confirmation_id has already been used."
    );
  }
  if (Date.now() > preview.expiresAt) {
    throw new GuardrailError(
      "CONFIRMATION_EXPIRED",
      "Confirmation has expired. Call preview_order again."
    );
  }

  const cartView = await viewCart(userId);
  if (!cartView.restaurant || cartView.items.length === 0) {
    throw new GuardrailError("EMPTY_CART", "Cannot place order with an empty cart.");
  }

  const currentHash = hashCart(
    cartView.restaurant.id,
    cartView.items.map((i) => ({ dishId: i.dish_id, quantity: i.quantity }))
  );
  if (currentHash !== preview.cartHash) {
    throw new GuardrailError(
      "CART_CHANGED",
      "Cart changed after preview_order. Call preview_order again for a fresh confirmation_id."
    );
  }

  const [rest] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, cartView.restaurant.id));
  if (!rest) {
    throw new GuardrailError("RESTAURANT_NOT_FOUND", "Restaurant not found.");
  }
  assertRestaurantOpen(rest);

  // Re-verify all items against user's diet & allergens at checkout time
  const userAllergens = parseAllergens(user.allergensJson);
  for (const item of cartView.items) {
    const [d] = await db.select().from(dishes).where(eq(dishes.id, item.dish_id));
    if (!d) continue;
    assertDietCompatible(user.diet, {
      vegType: d.vegType,
      jainFriendly: d.jainFriendly,
      name: d.name,
    });
    assertNoAllergens(userAllergens, {
      allergens: parseAllergens(d.allergensJson),
      name: d.name,
    });
  }

  if (
    preview.requiresHighValueConfirm ||
    cartView.total_amount > HIGH_VALUE_THRESHOLD
  ) {
    if (!params.high_value_confirmed) {
      throw new GuardrailError(
        "HIGH_VALUE_CONFIRMATION_REQUIRED",
        `Order total ₹${cartView.total_amount} exceeds ₹${HIGH_VALUE_THRESHOLD}. Explicit high_value_confirmed: true is required.`,
        { total_amount: cartView.total_amount }
      );
    }
  }

  const orderId = `ord_${crypto.randomUUID().slice(0, 8)}`;
  const placedAt = Date.now();

  await db.transaction(async (tx) => {
    const consumed = await tx
      .update(orderPreviews)
      .set({ used: true })
      .where(
        and(
          eq(orderPreviews.confirmationId, preview.confirmationId),
          eq(orderPreviews.used, false)
        )
      );

    if (consumed.rowsAffected !== 1) {
      throw new GuardrailError(
        "CONFIRMATION_ALREADY_USED",
        "This confirmation_id has already been used."
      );
    }

    await tx.insert(orders).values({
      id: orderId,
      userId,
      restaurantId: rest.id,
      restaurantName: rest.name,
      status: "PLACED",
      totalAmount: cartView.total_amount,
      etaMinutes: cartView.eta_minutes,
      deliveryAddress: user.address,
      placedAt,
    });

    for (const item of cartView.items) {
      await tx.insert(orderItems).values({
        id: crypto.randomUUID(),
        orderId,
        dishId: item.dish_id,
        dishName: item.name,
        unitPrice: item.unit_price,
        quantity: item.quantity,
      });
    }

    const [cart] = await tx.select().from(carts).where(eq(carts.userId, userId));
    if (cart) {
      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
      await tx
        .update(carts)
        .set({ restaurantId: null, updatedAt: Date.now() })
        .where(eq(carts.id, cart.id));
    }
  });

  return {
    order_id: orderId,
    restaurant_id: rest.id,
    restaurant_name: rest.name,
    status: "PLACED" as OrderStatus,
    total_amount: cartView.total_amount,
    eta_minutes: cartView.eta_minutes,
    delivery_address: user.address,
    placed_at: new Date(placedAt).toISOString(),
  };
}

export async function trackOrder(userId: string, orderId: string) {
  await getUserOrThrow(userId);
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId)));
  if (!order) {
    throw new GuardrailError("ORDER_NOT_FOUND", `Order "${orderId}" not found.`);
  }

  const liveStatus = computeOrderStatus(order.placedAt, order.status);
  if (liveStatus !== order.status) {
    await db
      .update(orders)
      .set({ status: liveStatus })
      .where(eq(orders.id, order.id));
  }

  const items = await db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id));

  return {
    order_id: order.id,
    restaurant_id: order.restaurantId,
    restaurant_name: order.restaurantName,
    status: liveStatus,
    total_amount: order.totalAmount,
    eta_minutes: order.etaMinutes,
    delivery_address: order.deliveryAddress,
    placed_at: new Date(order.placedAt).toISOString(),
    items: items.map((i) => ({
      dish_id: i.dishId,
      name: i.dishName,
      unit_price: i.unitPrice,
      quantity: i.quantity,
    })),
  };
}

export async function cancelOrder(userId: string, orderId: string) {
  await getUserOrThrow(userId);
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId)));
  if (!order) {
    throw new GuardrailError("ORDER_NOT_FOUND", `Order "${orderId}" not found.`);
  }

  const liveStatus = computeOrderStatus(order.placedAt, order.status);
  if (liveStatus === "CANCELLED") {
    return { order_id: order.id, status: "CANCELLED" as OrderStatus };
  }
  if (liveStatus !== "PLACED" && liveStatus !== "ACCEPTED") {
    throw new GuardrailError(
      "CANNOT_CANCEL",
      `Order "${orderId}" is already ${liveStatus} and cannot be cancelled.`
    );
  }

  await db
    .update(orders)
    .set({ status: "CANCELLED", cancelledAt: Date.now() })
    .where(eq(orders.id, order.id));

  return { order_id: order.id, status: "CANCELLED" as OrderStatus };
}

export async function getUserOrders(userId: string) {
  await getUserOrThrow(userId);
  const userOrders = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.placedAt))
    .limit(10);

  return Promise.all(
    userOrders.map(async (o) => {
      const liveStatus = computeOrderStatus(o.placedAt, o.status);
      if (liveStatus !== o.status) {
        await db.update(orders).set({ status: liveStatus }).where(eq(orders.id, o.id));
      }
      const items = await db
        .select()
        .from(orderItems)
        .where(eq(orderItems.orderId, o.id));
      return {
        order_id: o.id,
        restaurant_id: o.restaurantId,
        restaurant_name: o.restaurantName,
        status: liveStatus,
        total_amount: o.totalAmount,
        eta_minutes: o.etaMinutes,
        placed_at: new Date(o.placedAt).toISOString(),
        items: items.map((i) => ({
          dish_id: i.dishId,
          name: i.dishName,
          quantity: i.quantity,
          unit_price: i.unitPrice,
        })),
      };
    })
  );
}
