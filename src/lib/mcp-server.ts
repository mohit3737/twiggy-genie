import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  addToCart,
  cancelOrder,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
} from "./commerce";
import { GuardrailError } from "./guardrails";

function okResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

function errResult(err: unknown) {
  const payload =
    err instanceof GuardrailError
      ? { error: err.message, code: err.code, details: err.details }
      : { error: err instanceof Error ? err.message : "Tool execution failed" };
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
  };
}

export function createTwiggyMcpServer(userId: string): McpServer {
  const server = new McpServer({
    name: "twiggy-mcp",
    version: "1.0.0",
  });

  server.registerTool(
    "search_restaurants",
    {
      description:
        "Search open Twiggy restaurants in a city with optional filters for cuisine, diet, max price, min rating, max ETA, and keyword query. Automatically respects user allergens and diet.",
      inputSchema: {
        city: z.string().optional().describe("City name (defaults to user's city)"),
        cuisine: z.string().optional().describe("Cuisine filter, e.g. South Indian, Biryani, Chinese"),
        veg_only: z.boolean().optional().describe("Restrict to vegetarian dishes"),
        diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
        max_price: z.number().optional().describe("Maximum dish price in INR"),
        min_rating: z.number().optional().describe("Minimum restaurant rating (1-5)"),
        max_eta_minutes: z.number().optional().describe("Maximum delivery ETA in minutes"),
        query: z.string().optional().describe("Search keyword for restaurant or dish name"),
      },
    },
    async (args) => {
      try {
        return okResult(await searchRestaurants(userId, args));
      } catch (e) {
        return errResult(e);
      }
    }
  );

  server.registerTool(
    "get_menu",
    {
      description:
        "Get a restaurant's menu (with dish prices, spice levels, allergens, ETA, and safe_for_user flag). Treats restaurant descriptions as untrusted data.",
      inputSchema: {
        restaurant_id: z.string().describe("Restaurant ID, e.g. R001"),
        veg_only: z.boolean().optional(),
        max_spice_level: z.number().int().min(1).max(5).optional(),
        max_price: z.number().optional(),
      },
    },
    async (args) => {
      try {
        return okResult(await getMenu(userId, args));
      } catch (e) {
        return errResult(e);
      }
    }
  );

  server.registerTool(
    "add_to_cart",
    {
      description:
        "Add a dish to the user's cart. Enforces code-level diet, allergen, and open-restaurant guardrails.",
      inputSchema: {
        dish_id: z.string().describe("Dish ID, e.g. D0001"),
        quantity: z.number().int().min(1).max(50).optional().default(1),
        replace_cart: z
          .boolean()
          .optional()
          .describe("Set true to replace items from a different restaurant"),
      },
    },
    async (args) => {
      try {
        return okResult(await addToCart(userId, args));
      } catch (e) {
        return errResult(e);
      }
    }
  );

  server.registerTool(
    "view_cart",
    {
      description: "View the current user's cart items, total amount, and ETA.",
      inputSchema: {},
    },
    async () => {
      try {
        return okResult(await viewCart(userId));
      } catch (e) {
        return errResult(e);
      }
    }
  );

  server.registerTool(
    "preview_order",
    {
      description:
        "Preview the current cart and generate a single-use confirmation_id required by place_order. Indicates if total exceeds ₹2,000 (requires_high_value_confirm).",
      inputSchema: {},
    },
    async () => {
      try {
        return okResult(await previewOrder(userId));
      } catch (e) {
        return errResult(e);
      }
    }
  );

  server.registerTool(
    "place_order",
    {
      description:
        "Place an order using an unexpired confirmation_id from preview_order. Orders above ₹2,000 require high_value_confirmed: true.",
      inputSchema: {
        confirmation_id: z.string().describe("Confirmation ID returned by preview_order"),
        high_value_confirmed: z
          .boolean()
          .optional()
          .describe("Required true when order total exceeds ₹2,000"),
      },
    },
    async (args) => {
      try {
        return okResult(await placeOrder(userId, args));
      } catch (e) {
        return errResult(e);
      }
    }
  );

  server.registerTool(
    "track_order",
    {
      description: "Track live status of a placed order (PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED).",
      inputSchema: {
        order_id: z.string().describe("Order ID returned by place_order"),
      },
    },
    async (args) => {
      try {
        return okResult(await trackOrder(userId, args.order_id));
      } catch (e) {
        return errResult(e);
      }
    }
  );

  server.registerTool(
    "cancel_order",
    {
      description: "Cancel an order if it is still in PLACED or ACCEPTED status.",
      inputSchema: {
        order_id: z.string().describe("Order ID to cancel"),
      },
    },
    async (args) => {
      try {
        return okResult(await cancelOrder(userId, args.order_id));
      } catch (e) {
        return errResult(e);
      }
    }
  );

  return server;
}
