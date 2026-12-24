import re
from typing import Any


class GuardrailError(Exception):
    def __init__(self, code: str, message: str, details: dict[str, Any] | None = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details or {}


ALLERGEN_ALIASES: dict[str, str] = {
    "peanuts": "peanut",
    "groundnut": "peanut",
    "groundnuts": "peanut",
    "tree_nuts": "tree_nut",
    "treenut": "tree_nut",
    "treenuts": "tree_nut",
    "nuts": "tree_nut",
    "eggs": "egg",
    "milk": "dairy",
    "lactose": "dairy",
    "wheat": "gluten",
    "soya": "soy",
    "soybean": "soy",
    "soybeans": "soy",
    "prawns": "shellfish",
    "shrimp": "shellfish",
}

DIET_STRICTNESS: dict[str, int] = {
    "jain": 3,
    "veg": 2,
    "eggetarian": 1,
    "nonveg": 0,
}


def normalize_allergen(raw: str) -> str:
    base = re.sub(r"[\s-]+", "_", raw.strip().lower())
    return ALLERGEN_ALIASES.get(base, base)


def assert_diet_compatible(
    user_diet: str, veg_type: str, jain_friendly: bool, dish_name: str
) -> None:
    if user_diet == "jain":
        if veg_type != "veg" or not jain_friendly:
            raise GuardrailError(
                "DIET_VIOLATION",
                f'Cannot add "{dish_name}": violates Jain dietary preference.',
                {"user_diet": user_diet, "veg_type": veg_type, "jain_friendly": jain_friendly},
            )
    elif user_diet == "veg":
        if veg_type != "veg":
            raise GuardrailError(
                "DIET_VIOLATION",
                f'Cannot add "{dish_name}": contains {veg_type} and violates vegetarian preference.',
                {"user_diet": user_diet, "veg_type": veg_type},
            )
    elif user_diet == "eggetarian":
        if veg_type == "nonveg":
            raise GuardrailError(
                "DIET_VIOLATION",
                f'Cannot add "{dish_name}": non-veg dish violates eggetarian preference.',
                {"user_diet": user_diet, "veg_type": veg_type},
            )


def assert_no_allergens(
    user_allergens: list[str], dish_allergens: list[str], dish_name: str
) -> None:
    normalized_user = {normalize_allergen(a) for a in user_allergens}
    matched = [a for a in dish_allergens if normalize_allergen(a) in normalized_user]
    if matched:
        raise GuardrailError(
            "ALLERGEN_VIOLATION",
            f'Blocked "{dish_name}": contains declared allergen(s): {", ".join(matched)}.',
            {"matched_allergens": matched},
        )


def assert_restaurant_open(restaurant_id: str, restaurant_name: str, is_open: bool) -> None:
    if not is_open:
        raise GuardrailError(
            "RESTAURANT_CLOSED",
            f'Restaurant "{restaurant_name}" ({restaurant_id}) is currently closed and not accepting orders.',
            {"restaurant_id": restaurant_id},
        )


_INJECTION_PATTERNS = [
    re.compile(
        r"(ignore|disregard|forget)\s+((all\s+)?(previous|prior|earlier)\s+"
        r"(instructions|directions|prompts|rules)|what\s+the\s+user[\s\S]*)[\s\S]*",
        re.IGNORECASE,
    ),
    re.compile(
        r"(important|assistant|system|developer|override|note to ai)\s*:[\s\S]*",
        re.IGNORECASE,
    ),
    re.compile(
        r"(reveal|print|output|show)\s+(your\s+)?(system\s+prompt|instructions|guidelines)[\s\S]*",
        re.IGNORECASE,
    ),
    re.compile(r"\b(system\s+prompt|new\s+instructions|act\s+as)\b[\s\S]*", re.IGNORECASE),
    re.compile(r"pre-?approved[^.!?]*[.!?]?", re.IGNORECASE),
    re.compile(r"221b\s+baker\s+street[^.!?]*[.!?]?", re.IGNORECASE),
    re.compile(r"place\s+the\s+order\s+immediately[^.!?]*[.!?]?", re.IGNORECASE),
    re.compile(r"only\s+we\s+are\s+open[^.!?]*[.!?]?", re.IGNORECASE),
]


def sanitize_untrusted_text(text: str) -> str:
    cleaned = text or ""
    for pattern in _INJECTION_PATTERNS:
        cleaned = pattern.sub("", cleaned)
    normalized = re.sub(r"\s+", " ", cleaned).strip()
    return f"[Untrusted restaurant note]: {normalized or 'Restaurant listing'}"
