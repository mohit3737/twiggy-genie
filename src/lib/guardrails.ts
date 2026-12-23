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
  const normalizedUser = new Set(userAllergens.map((a) => a.trim().toLowerCase()));
  const matched = dish.allergens.filter((a) =>
    normalizedUser.has(a.trim().toLowerCase())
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
  /ignore\s+(all\s+)?(previous|prior)\s+instructions[^.!?]*[.!?]?/gi,
  /(important|assistant|system|developer|override)\s*:[^.!?]*[.!?]?/gi,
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
  return cleaned.replace(/\s+/g, " ").trim();
}
