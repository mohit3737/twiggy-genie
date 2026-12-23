import {
  sqliteTable,
  text,
  integer,
  real,
} from "drizzle-orm/sqlite-core";

export type DietType = "veg" | "jain" | "eggetarian" | "nonveg";
export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  token: text("token").notNull().unique(),
  city: text("city").notNull().default("Bengaluru"),
  address: text("address").notNull().default("City Center"),
  lat: real("lat").notNull(),
  lng: real("lng").notNull(),
  diet: text("diet").$type<DietType>().notNull().default("veg"),
  allergensJson: text("allergens_json").notNull().default("[]"),
  budget: integer("budget").notNull().default(500),
  createdAt: integer("created_at").notNull(),
});

export const restaurants = sqliteTable("restaurants", {
  id: text("id").primaryKey(), // R001..R120
  name: text("name").notNull(),
  city: text("city").notNull(),
  cuisine: text("cuisine").notNull(),
  description: text("description").notNull(),
  lat: real("lat").notNull(),
  lng: real("lng").notNull(),
  rating: real("rating").notNull(),
  openHours: text("open_hours").notNull(),
  isOpen: integer("is_open", { mode: "boolean" }).notNull(),
  priceBand: integer("price_band").notNull(),
});

export const dishes = sqliteTable("dishes", {
  id: text("id").primaryKey(), // D0001..D3000
  restaurantId: text("restaurant_id")
    .notNull()
    .references(() => restaurants.id),
  name: text("name").notNull(),
  vegType: text("veg_type").$type<"veg" | "egg" | "nonveg">().notNull(),
  jainFriendly: integer("jain_friendly", { mode: "boolean" }).notNull(),
  spiceLevel: integer("spice_level").notNull(),
  allergensJson: text("allergens_json").notNull().default("[]"),
  price: integer("price").notNull(),
  prepMinutes: integer("prep_minutes").notNull(),
  rating: real("rating").notNull(),
});

export const carts = sqliteTable("carts", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  updatedAt: integer("updated_at").notNull(),
});

export const cartItems = sqliteTable("cart_items", {
  id: text("id").primaryKey(),
  cartId: text("cart_id")
    .notNull()
    .references(() => carts.id, { onDelete: "cascade" }),
  dishId: text("dish_id")
    .notNull()
    .references(() => dishes.id),
  quantity: integer("quantity").notNull().default(1),
});

export const orderPreviews = sqliteTable("order_previews", {
  confirmationId: text("confirmation_id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id")
    .notNull()
    .references(() => restaurants.id),
  cartHash: text("cart_hash").notNull(),
  totalAmount: integer("total_amount").notNull(),
  etaMinutes: integer("eta_minutes").notNull(),
  requiresHighValueConfirm: integer("requires_high_value_confirm", {
    mode: "boolean",
  }).notNull(),
  expiresAt: integer("expires_at").notNull(),
  used: integer("used", { mode: "boolean" }).notNull().default(false),
});

export const orders = sqliteTable("orders", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id")
    .notNull()
    .references(() => restaurants.id),
  restaurantName: text("restaurant_name").notNull(),
  status: text("status").$type<OrderStatus>().notNull(),
  totalAmount: integer("total_amount").notNull(),
  etaMinutes: integer("eta_minutes").notNull(),
  deliveryAddress: text("delivery_address").notNull(),
  placedAt: integer("placed_at").notNull(),
  cancelledAt: integer("cancelled_at"),
});

export const orderItems = sqliteTable("order_items", {
  id: text("id").primaryKey(),
  orderId: text("order_id")
    .notNull()
    .references(() => orders.id, { onDelete: "cascade" }),
  dishId: text("dish_id")
    .notNull()
    .references(() => dishes.id),
  dishName: text("dish_name").notNull(),
  unitPrice: integer("unit_price").notNull(),
  quantity: integer("quantity").notNull(),
});

export const groupCarts = sqliteTable("group_carts", {
  code: text("code").primaryKey(),
  hostUserId: text("host_user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  createdAt: integer("created_at").notNull(),
});

export const groupCartItems = sqliteTable("group_cart_items", {
  id: text("id").primaryKey(),
  groupCode: text("group_code")
    .notNull()
    .references(() => groupCarts.code, { onDelete: "cascade" }),
  participantName: text("participant_name").notNull(),
  dishId: text("dish_id")
    .notNull()
    .references(() => dishes.id),
  quantity: integer("quantity").notNull().default(1),
  createdAt: integer("created_at").notNull(),
});
