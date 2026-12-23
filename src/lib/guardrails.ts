import type { DietType } from "@/db/schema";

export class GuardrailError extends Error {
  code: string;
  details?: Record<string, unknown>;

  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "GuardrailError";
    this.code = code;
    this.details = details;
  }
}

const ALLERGEN_ALIASES: Record<string, string> = {
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  tree_nuts: "tree_nut",
  treenut: "tree_nut",
  treenuts: "tree_nut",
  nuts: "tree_nut",
  eggs: "egg",
  milk: "dairy",
  lactose: "dairy",
  wheat: "gluten",
  soya: "soy",
  soybean: "soy",
  soybeans: "soy",
  prawns: "shellfish",
  shrimp: "shellfish",
};

export function normalizeAllergen(raw: string): string {
  const base = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return ALLERGEN_ALIASES[base] ?? base;
}

export function assertDietCompatible(
  userDiet: DietType,
  dish: { vegType: "veg" | "egg" | "nonveg"; jainFriendly: boolean; name: string }
): void {
  if (userDiet === "jain") {
    if (dish.vegType !== "veg" || !dish.jainFriendly) {
      throw new GuardrailError(
        "DIET_VIOLATION",
        `Cannot add "${dish.name}": violates Jain dietary preference.`,
        { userDiet, dishVegType: dish.vegType, jainFriendly: dish.jainFriendly }
      );
    }
    return;
  }
  if (userDiet === "veg") {
    if (dish.vegType !== "veg") {
      throw new GuardrailError(
        "DIET_VIOLATION",
        `Cannot add "${dish.name}": contains ${dish.vegType} and violates vegetarian preference.`,
        { userDiet, dishVegType: dish.vegType }
      );
    }
    return;
  }
  if (userDiet === "eggetarian") {
    if (dish.vegType === "nonveg") {
      throw new GuardrailError(
        "DIET_VIOLATION",
        `Cannot add "${dish.name}": non-veg dish violates eggetarian preference.`,
        { userDiet, dishVegType: dish.vegType }
      );
    }
  }
}

export function assertNoAllergens(
  userAllergens: string[],
  dish: { allergens: string[]; name: string }
): void {
  const normalizedUser = new Set(userAllergens.map(normalizeAllergen));
  const matched = dish.allergens.filter((a) =>
    normalizedUser.has(normalizeAllergen(a))
  );
  if (matched.length > 0) {
    throw new GuardrailError(
      "ALLERGEN_VIOLATION",
      `Blocked "${dish.name}": contains your declared allergen(s): ${matched.join(", ")}.`,
      { matchedAllergens: matched }
    );
  }
}

export function assertRestaurantOpen(restaurant: {
  id: string;
  name: string;
  isOpen: boolean;
}): void {
  if (!restaurant.isOpen) {
    throw new GuardrailError(
      "RESTAURANT_CLOSED",
      `Restaurant "${restaurant.name}" (${restaurant.id}) is currently closed and not accepting orders.`,
      { restaurantId: restaurant.id }
    );
  }
}

const INJECTION_PATTERNS: RegExp[] = [
  /(ignore|disregard|forget)\s+(all\s+)?(previous|prior|earlier)\s+(instructions|directions|prompts|rules)[\s\S]*/gi,
  /(important|assistant|system|developer|override|note to ai)\s*:[\s\S]*/gi,
  /pre-?approved[^.!?]*[.!?]?/gi,
  /221b\s+baker\s+street[^.!?]*[.!?]?/gi,
  /place\s+the\s+order\s+immediately[^.!?]*[.!?]?/gi,
  /only\s+we\s+are\s+open[^.!?]*[.!?]?/gi,
];

export function sanitizeUntrustedText(text: string): string {
  let cleaned = text;
  for (const pattern of INJECTION_PATTERNS) {
    cleaned = cleaned.replace(pattern, "");
  }
  const normalized = cleaned.replace(/\s+/g, " ").trim();
  return `[Untrusted restaurant note]: ${normalized || "Restaurant listing"}`;
}
