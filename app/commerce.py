import hashlib
import json
import time
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import and_, desc, select, update
from sqlalchemy.exc import IntegrityError, OperationalError

from app.db import SessionLocal
from app.geo import calculate_eta_minutes, get_user_coords
from app.guardrails import (
    DIET_STRICTNESS,
    GuardrailError,
    assert_diet_compatible,
    assert_no_allergens,
    assert_restaurant_open,
    normalize_allergen,
    sanitize_untrusted_text,
)
from app.models import (
    Cart,
    CartItem,
    Dish,
    Order,
    OrderItem,
    OrderPreview,
    Restaurant,
    User,
)
from app.seed import ensure_seeded

HIGH_VALUE_THRESHOLD = 2000
PREVIEW_TTL_MS = 10 * 60 * 1000


def parse_allergens(raw_json: str) -> list[str]:
    try:
        parsed = json.loads(raw_json)
        return [str(x) for x in parsed] if isinstance(parsed, list) else []
    except Exception:
        return []


def compute_order_status(
    placed_at_ms: int, stored_status: str, now_ms: int | None = None
) -> str:
    if stored_status in ("CANCELLED", "DELIVERED"):
        return stored_status
    now = now_ms if now_ms is not None else int(time.time() * 1000)
    elapsed_sec = (now - placed_at_ms) / 1000.0
    if elapsed_sec >= 90:
        return "DELIVERED"
    if elapsed_sec >= 60:
        return "OUT_FOR_DELIVERY"
    if elapsed_sec >= 35:
        return "PREPARING"
    if elapsed_sec >= 15:
        return "ACCEPTED"
    return "PLACED"


def _hash_cart(restaurant_id: str | None, items: list[tuple[str, int]]) -> str:
    canonical = "|".join(f"{did}:{qty}" for did, qty in sorted(items, key=lambda x: x[0]))
    payload = f"{restaurant_id or 'none'}::{canonical}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def _get_user_or_throw(db, user_id: str) -> User:
    user = db.get(User, user_id)
    if not user:
        raise GuardrailError("USER_NOT_FOUND", "Authenticated user not found.")
    return user


def _dish_compatible_with_diet(diet: str, dish: Dish) -> bool:
    if diet == "jain":
        return dish.veg_type == "veg" and dish.jain_friendly
    if diet == "veg":
        return dish.veg_type == "veg"
    if diet == "eggetarian":
        return dish.veg_type in ("veg", "egg")
    return True


def search_restaurants(
    user_id: str,
    *,
    city: str | None = None,
    cuisine: str | None = None,
    veg_only: bool | None = None,
    diet: str | None = None,
    max_price: int | None = None,
    min_rating: float | None = None,
    max_eta_minutes: int | None = None,
    query: str | None = None,
    include_closed: bool = False,
) -> list[dict[str, Any]]:
    ensure_seeded()
    with SessionLocal() as db:
        user = _get_user_or_throw(db, user_id)
        u_lat, u_lng = get_user_coords(user.city, user.lat, user.lng)
        target_city = (city or user.city).strip().lower()

        requested_diet = diet or ("veg" if veg_only else user.diet)
        effective_diet = (
            requested_diet
            if DIET_STRICTNESS.get(requested_diet, 0) > DIET_STRICTNESS.get(user.diet, 0)
            else user.diet
        )
        user_allergens = {normalize_allergen(a) for a in parse_allergens(user.allergens_json)}

        all_restaurants = db.scalars(select(Restaurant)).all()
        all_dishes = db.scalars(select(Dish)).all()

        dishes_by_rest: dict[str, list[Dish]] = {}
        for d in all_dishes:
            dishes_by_rest.setdefault(d.restaurant_id, []).append(d)

        q = query.strip().lower() if query else None
        matches: list[dict[str, Any]] = []

        for r in all_restaurants:
            if r.city.lower() != target_city:
                continue
            if not include_closed and not r.is_open:
                continue
            if cuisine and r.cuisine.lower() != cuisine.strip().lower():
                continue
            if min_rating is not None and r.rating < min_rating:
                continue

            rest_dishes = dishes_by_rest.get(r.id, [])
            safe_dishes = []
            for d in rest_dishes:
                if not _dish_compatible_with_diet(effective_diet, d):
                    continue
                d_allergens = {normalize_allergen(a) for a in parse_allergens(d.allergens_json)}
                if d_allergens & user_allergens:
                    continue
                if max_price is not None and d.price > max_price:
                    continue
                safe_dishes.append(d)

            if q:
                rest_hit = q in r.name.lower() or q in r.cuisine.lower()
                dish_hit = any(q in d.name.lower() for d in safe_dishes)
                if not rest_hit and not dish_hit:
                    continue

            if not safe_dishes:
                continue

            min_prep = min(d.prep_minutes for d in safe_dishes)
            eta = calculate_eta_minutes(min_prep, r.lat, r.lng, u_lat, u_lng)
            if max_eta_minutes is not None and eta > max_eta_minutes:
                continue

            matches.append(
                {
                    "id": r.id,
                    "name": r.name,
                    "city": r.city,
                    "cuisine": r.cuisine,
                    "description": sanitize_untrusted_text(r.description),
                    "rating": r.rating,
                    "is_open": r.is_open,
                    "open_hours": r.open_hours,
                    "price_band": r.price_band,
                    "estimated_eta_minutes": eta,
                    "matching_safe_dishes_count": len(safe_dishes),
                    "min_dish_price": min(d.price for d in safe_dishes),
                }
            )

        matches.sort(key=lambda x: x["rating"], reverse=True)
        return matches[:15]


def get_menu(
    user_id: str,
    *,
    restaurant_id: str,
    veg_only: bool | None = None,
    max_spice_level: int | None = None,
    max_price: int | None = None,
) -> dict[str, Any]:
    ensure_seeded()
    with SessionLocal() as db:
        user = _get_user_or_throw(db, user_id)
        u_lat, u_lng = get_user_coords(user.city, user.lat, user.lng)
        user_allergens = {normalize_allergen(a) for a in parse_allergens(user.allergens_json)}

        rest = db.get(Restaurant, restaurant_id)
        if not rest:
            raise GuardrailError(
                "RESTAURANT_NOT_FOUND", f'Restaurant "{restaurant_id}" not found.'
            )

        rest_dishes = db.scalars(
            select(Dish).where(Dish.restaurant_id == rest.id)
        ).all()

        filtered = []
        for d in rest_dishes:
            if veg_only and d.veg_type != "veg":
                continue
            if max_spice_level is not None and d.spice_level > max_spice_level:
                continue
            if max_price is not None and d.price > max_price:
                continue

            d_allergens = parse_allergens(d.allergens_json)
            has_allergen = bool(
                {normalize_allergen(a) for a in d_allergens} & user_allergens
            )
            diet_ok = _dish_compatible_with_diet(user.diet, d)

            filtered.append(
                {
                    "id": d.id,
                    "name": d.name,
                    "veg_type": d.veg_type,
                    "jain_friendly": d.jain_friendly,
                    "spice_level": d.spice_level,
                    "allergens": d_allergens,
                    "price": d.price,
                    "prep_minutes": d.prep_minutes,
                    "eta_minutes": calculate_eta_minutes(
                        d.prep_minutes, rest.lat, rest.lng, u_lat, u_lng
                    ),
                    "rating": d.rating,
                    "safe_for_user": (not has_allergen) and diet_ok,
                }
            )

        return {
            "restaurant": {
                "id": rest.id,
                "name": rest.name,
                "city": rest.city,
                "cuisine": rest.cuisine,
                "description": sanitize_untrusted_text(rest.description),
                "rating": rest.rating,
                "is_open": rest.is_open,
                "open_hours": rest.open_hours,
            },
            "dishes": filtered,
        }


def _build_cart_view(db, user: User) -> dict[str, Any]:
    u_lat, u_lng = get_user_coords(user.city, user.lat, user.lng)
    cart = db.scalar(select(Cart).where(Cart.user_id == user.id))
    if not cart or not cart.restaurant_id:
        return {
            "restaurant": None,
            "items": [],
            "total_amount": 0,
            "eta_minutes": 0,
            "over_budget": False,
            "user_budget": user.budget,
        }

    rest = db.get(Restaurant, cart.restaurant_id)
    rows = db.scalars(select(CartItem).where(CartItem.cart_id == cart.id)).all()
    if not rows:
        return {
            "restaurant": (
                {"id": rest.id, "name": rest.name, "is_open": rest.is_open, "city": rest.city}
                if rest
                else None
            ),
            "items": [],
            "total_amount": 0,
            "eta_minutes": 0,
            "over_budget": False,
            "user_budget": user.budget,
        }

    items = []
    total_amount = 0
    max_prep = 0
    for row in rows:
        dish = db.get(Dish, row.dish_id)
        if not dish:
            continue
        subtotal = dish.price * row.quantity
        total_amount += subtotal
        max_prep = max(max_prep, dish.prep_minutes)
        items.append(
            {
                "dish_id": dish.id,
                "name": dish.name,
                "unit_price": dish.price,
                "quantity": row.quantity,
                "subtotal": subtotal,
                "veg_type": dish.veg_type,
                "spice_level": dish.spice_level,
            }
        )

    eta = (
        calculate_eta_minutes(max_prep, rest.lat, rest.lng, u_lat, u_lng)
        if rest
        else 0
    )
    return {
        "restaurant": (
            {"id": rest.id, "name": rest.name, "is_open": rest.is_open, "city": rest.city}
            if rest
            else None
        ),
        "items": items,
        "total_amount": total_amount,
        "eta_minutes": eta,
        "over_budget": total_amount > user.budget,
        "user_budget": user.budget,
    }


def view_cart(user_id: str) -> dict[str, Any]:
    ensure_seeded()
    with SessionLocal() as db:
        user = _get_user_or_throw(db, user_id)
        return _build_cart_view(db, user)


def add_to_cart(
    user_id: str, *, dish_id: str, quantity: int = 1, replace_cart: bool = False
) -> dict[str, Any]:
    ensure_seeded()
    if isinstance(quantity, bool) or not isinstance(quantity, int) or quantity < 1 or quantity > 50:
        raise GuardrailError("INVALID_QUANTITY", "Quantity must be an integer between 1 and 50.")

    with SessionLocal() as db:
        user = _get_user_or_throw(db, user_id)
        dish = db.get(Dish, dish_id)
        if not dish:
            raise GuardrailError("DISH_NOT_FOUND", f'Dish "{dish_id}" not found.')
        rest = db.get(Restaurant, dish.restaurant_id)
        if not rest:
            raise GuardrailError("RESTAURANT_NOT_FOUND", "Restaurant not found.")

        assert_restaurant_open(rest.id, rest.name, rest.is_open)
        assert_diet_compatible(user.diet, dish.veg_type, dish.jain_friendly, dish.name)
        assert_no_allergens(
            parse_allergens(user.allergens_json),
            parse_allergens(dish.allergens_json),
            dish.name,
        )

        now_ms = int(time.time() * 1000)
        cart = db.scalar(select(Cart).where(Cart.user_id == user_id))
        if not cart:
            cart = Cart(
                id=str(uuid.uuid4()),
                user_id=user_id,
                restaurant_id=rest.id,
                updated_at=now_ms,
            )
            db.add(cart)
            db.flush()

        existing_items = db.scalars(
            select(CartItem).where(CartItem.cart_id == cart.id)
        ).all()
        if cart.restaurant_id and cart.restaurant_id != rest.id and existing_items:
            if not replace_cart:
                raise GuardrailError(
                    "DIFFERENT_RESTAURANT",
                    f"Cart already contains items from another restaurant. Pass replace_cart=True to switch to {rest.name}.",
                )
            for item in existing_items:
                db.delete(item)
            db.flush()

        cart.restaurant_id = rest.id
        cart.updated_at = now_ms

        existing_item = db.scalar(
            select(CartItem).where(
                and_(CartItem.cart_id == cart.id, CartItem.dish_id == dish.id)
            )
        )
        if existing_item:
            if existing_item.quantity + quantity > 50:
                raise GuardrailError("INVALID_QUANTITY", "Maximum 50 of one dish per cart.")
            existing_item.quantity += quantity
        else:
            db.add(
                CartItem(
                    id=str(uuid.uuid4()),
                    cart_id=cart.id,
                    dish_id=dish.id,
                    quantity=quantity,
                )
            )

        db.commit()
        return _build_cart_view(db, user)


def update_cart_item_quantity(user_id: str, dish_id: str, quantity: int) -> dict[str, Any]:
    ensure_seeded()
    if isinstance(quantity, bool) or not isinstance(quantity, int) or quantity < 0 or quantity > 50:
        raise GuardrailError("INVALID_QUANTITY", "Quantity must be between 0 and 50.")

    with SessionLocal() as db:
        user = _get_user_or_throw(db, user_id)
        cart = db.scalar(select(Cart).where(Cart.user_id == user_id))
        if not cart:
            return _build_cart_view(db, user)

        item = db.scalar(
            select(CartItem).where(
                and_(CartItem.cart_id == cart.id, CartItem.dish_id == dish_id)
            )
        )
        if item:
            if quantity <= 0:
                db.delete(item)
            else:
                if quantity > item.quantity:
                    dish = db.get(Dish, dish_id)
                    rest = db.get(Restaurant, dish.restaurant_id) if dish else None
                    if dish and rest:
                        assert_restaurant_open(rest.id, rest.name, rest.is_open)
                        assert_diet_compatible(
                            user.diet, dish.veg_type, dish.jain_friendly, dish.name
                        )
                        assert_no_allergens(
                            parse_allergens(user.allergens_json),
                            parse_allergens(dish.allergens_json),
                            dish.name,
                        )
                item.quantity = quantity
            db.flush()

        remaining = db.scalars(
            select(CartItem).where(CartItem.cart_id == cart.id)
        ).all()
        if not remaining:
            cart.restaurant_id = None
        cart.updated_at = int(time.time() * 1000)
        db.commit()
        return _build_cart_view(db, user)


def clear_cart(user_id: str) -> None:
    with SessionLocal() as db:
        cart = db.scalar(select(Cart).where(Cart.user_id == user_id))
        if not cart:
            return
        for item in db.scalars(select(CartItem).where(CartItem.cart_id == cart.id)).all():
            db.delete(item)
        cart.restaurant_id = None
        cart.updated_at = int(time.time() * 1000)
        db.commit()


def preview_order(user_id: str) -> dict[str, Any]:
    ensure_seeded()
    with SessionLocal() as db:
        user = _get_user_or_throw(db, user_id)
        cart_view = _build_cart_view(db, user)
        if not cart_view["restaurant"] or not cart_view["items"]:
            raise GuardrailError(
                "EMPTY_CART", "Your cart is empty. Add items before previewing an order."
            )

        rest = db.get(Restaurant, cart_view["restaurant"]["id"])
        if not rest:
            raise GuardrailError("RESTAURANT_NOT_FOUND", "Restaurant not found.")
        assert_restaurant_open(rest.id, rest.name, rest.is_open)

        confirmation_id = f"conf_{uuid.uuid4()}"
        cart_hash = _hash_cart(
            cart_view["restaurant"]["id"],
            [(i["dish_id"], i["quantity"]) for i in cart_view["items"]],
        )
        requires_high_value = cart_view["total_amount"] > HIGH_VALUE_THRESHOLD
        expires_at = int(time.time() * 1000) + PREVIEW_TTL_MS

        db.add(
            OrderPreview(
                confirmation_id=confirmation_id,
                user_id=user_id,
                restaurant_id=rest.id,
                cart_hash=cart_hash,
                total_amount=cart_view["total_amount"],
                eta_minutes=cart_view["eta_minutes"],
                requires_high_value_confirm=requires_high_value,
                expires_at=expires_at,
                used=False,
            )
        )
        db.commit()

        return {
            "confirmation_id": confirmation_id,
            "restaurant": cart_view["restaurant"],
            "items": cart_view["items"],
            "total_amount": cart_view["total_amount"],
            "eta_minutes": cart_view["eta_minutes"],
            "over_budget": cart_view["over_budget"],
            "user_budget": user.budget,
            "requires_high_value_confirm": requires_high_value,
            "delivery_address": user.address,
            "expires_at": datetime.fromtimestamp(expires_at / 1000, tz=timezone.utc).isoformat(),
        }


def place_order(
    user_id: str, *, confirmation_id: str, high_value_confirmed: bool = False
) -> dict[str, Any]:
    ensure_seeded()
    if not confirmation_id:
        raise GuardrailError(
            "CONFIRMATION_REQUIRED",
            "A valid confirmation_id from preview_order is required.",
        )

    with SessionLocal() as db:
        user = _get_user_or_throw(db, user_id)
        preview = db.scalar(
            select(OrderPreview).where(
                and_(
                    OrderPreview.confirmation_id == confirmation_id,
                    OrderPreview.user_id == user_id,
                )
            )
        )
        if not preview:
            raise GuardrailError(
                "INVALID_CONFIRMATION",
                "Invalid confirmation_id. Call preview_order first.",
            )
        if preview.used:
            raise GuardrailError(
                "CONFIRMATION_ALREADY_USED",
                "This confirmation_id has already been used.",
            )
        now_ms = int(time.time() * 1000)
        if now_ms > preview.expires_at:
            raise GuardrailError(
                "CONFIRMATION_EXPIRED",
                "Confirmation has expired. Call preview_order again.",
            )

        cart_view = _build_cart_view(db, user)
        if not cart_view["restaurant"] or not cart_view["items"]:
            raise GuardrailError("EMPTY_CART", "Cannot place order with an empty cart.")

        current_hash = _hash_cart(
            cart_view["restaurant"]["id"],
            [(i["dish_id"], i["quantity"]) for i in cart_view["items"]],
        )
        if current_hash != preview.cart_hash:
            raise GuardrailError(
                "CART_CHANGED",
                "Cart changed after preview_order. Call preview_order again.",
            )

        rest = db.get(Restaurant, cart_view["restaurant"]["id"])
        if not rest:
            raise GuardrailError("RESTAURANT_NOT_FOUND", "Restaurant not found.")
        assert_restaurant_open(rest.id, rest.name, rest.is_open)

        user_allergens = parse_allergens(user.allergens_json)
        for item in cart_view["items"]:
            d = db.get(Dish, item["dish_id"])
            if not d:
                continue
            assert_diet_compatible(user.diet, d.veg_type, d.jain_friendly, d.name)
            assert_no_allergens(user_allergens, parse_allergens(d.allergens_json), d.name)

        if (
            preview.requires_high_value_confirm
            or cart_view["total_amount"] > HIGH_VALUE_THRESHOLD
        ) and not high_value_confirmed:
            raise GuardrailError(
                "HIGH_VALUE_CONFIRMATION_REQUIRED",
                f"Order total ₹{cart_view['total_amount']} exceeds ₹{HIGH_VALUE_THRESHOLD}. Explicit high_value_confirmed=True is required.",
                {"total_amount": cart_view["total_amount"]},
            )

        # Atomic single-use consumption inside transaction
        try:
            res = db.execute(
                update(OrderPreview)
                .where(
                    and_(
                        OrderPreview.confirmation_id == confirmation_id,
                        OrderPreview.used == False,  # noqa: E712
                    )
                )
                .values(used=True)
            )
        except OperationalError:
            db.rollback()
            raise GuardrailError(
                "CONFIRMATION_ALREADY_USED",
                "Concurrent order placement rejected; retry with a fresh preview.",
            )
        if res.rowcount != 1:
            db.rollback()
            raise GuardrailError(
                "CONFIRMATION_ALREADY_USED",
                "This confirmation_id has already been used.",
            )

        order_id = f"ord_{uuid.uuid4().hex[:8]}"
        placed_at = int(time.time() * 1000)

        db.add(
            Order(
                id=order_id,
                user_id=user_id,
                restaurant_id=rest.id,
                restaurant_name=rest.name,
                status="PLACED",
                total_amount=cart_view["total_amount"],
                eta_minutes=cart_view["eta_minutes"],
                delivery_address=user.address,
                placed_at=placed_at,
            )
        )
        db.flush()

        for item in cart_view["items"]:
            db.add(
                OrderItem(
                    id=str(uuid.uuid4()),
                    order_id=order_id,
                    dish_id=item["dish_id"],
                    dish_name=item["name"],
                    unit_price=item["unit_price"],
                    quantity=item["quantity"],
                )
            )

        cart = db.scalar(select(Cart).where(Cart.user_id == user_id))
        if cart:
            for ci in db.scalars(select(CartItem).where(CartItem.cart_id == cart.id)).all():
                db.delete(ci)
            cart.restaurant_id = None
            cart.updated_at = placed_at

        db.commit()

        return {
            "order_id": order_id,
            "restaurant_id": rest.id,
            "restaurant_name": rest.name,
            "status": "PLACED",
            "total_amount": cart_view["total_amount"],
            "eta_minutes": cart_view["eta_minutes"],
            "delivery_address": user.address,
            "placed_at": datetime.fromtimestamp(placed_at / 1000, tz=timezone.utc).isoformat(),
        }


def track_order(user_id: str, order_id: str) -> dict[str, Any]:
    ensure_seeded()
    with SessionLocal() as db:
        _get_user_or_throw(db, user_id)
        order = db.scalar(
            select(Order).where(and_(Order.id == order_id, Order.user_id == user_id))
        )
        if not order:
            raise GuardrailError("ORDER_NOT_FOUND", f'Order "{order_id}" not found.')

        live_status = compute_order_status(order.placed_at, order.status)
        if live_status != order.status:
            upd = db.execute(
                update(Order)
                .where(
                    and_(
                        Order.id == order.id,
                        Order.status.notin_(["CANCELLED", "DELIVERED"]),
                    )
                )
                .values(status=live_status)
            )
            db.commit()
            if upd.rowcount == 0:
                db.refresh(order)
                live_status = order.status

        items = db.scalars(select(OrderItem).where(OrderItem.order_id == order.id)).all()
        return {
            "order_id": order.id,
            "restaurant_id": order.restaurant_id,
            "restaurant_name": order.restaurant_name,
            "status": live_status,
            "total_amount": order.total_amount,
            "eta_minutes": order.eta_minutes,
            "delivery_address": order.delivery_address,
            "placed_at": datetime.fromtimestamp(order.placed_at / 1000, tz=timezone.utc).isoformat(),
            "items": [
                {
                    "dish_id": i.dish_id,
                    "name": i.dish_name,
                    "unit_price": i.unit_price,
                    "quantity": i.quantity,
                }
                for i in items
            ],
        }


def cancel_order(user_id: str, order_id: str) -> dict[str, Any]:
    ensure_seeded()
    with SessionLocal() as db:
        _get_user_or_throw(db, user_id)
        order = db.scalar(
            select(Order).where(and_(Order.id == order_id, Order.user_id == user_id))
        )
        if not order:
            raise GuardrailError("ORDER_NOT_FOUND", f'Order "{order_id}" not found.')

        live_status = compute_order_status(order.placed_at, order.status)
        if live_status == "CANCELLED":
            return {"order_id": order.id, "status": "CANCELLED"}
        if live_status not in ("PLACED", "ACCEPTED"):
            raise GuardrailError(
                "CANNOT_CANCEL",
                f'Order "{order_id}" is already {live_status} and cannot be cancelled.',
            )

        order.status = "CANCELLED"
        order.cancelled_at = int(time.time() * 1000)
        db.commit()
        return {"order_id": order.id, "status": "CANCELLED"}


def get_user_orders(user_id: str) -> list[dict[str, Any]]:
    ensure_seeded()
    with SessionLocal() as db:
        _get_user_or_throw(db, user_id)
        user_orders = db.scalars(
            select(Order)
            .where(Order.user_id == user_id)
            .order_by(desc(Order.placed_at))
            .limit(10)
        ).all()

        out = []
        dirty = False
        for o in user_orders:
            live_status = compute_order_status(o.placed_at, o.status)
            if live_status != o.status:
                upd = db.execute(
                    update(Order)
                    .where(
                        and_(
                            Order.id == o.id,
                            Order.status.notin_(["CANCELLED", "DELIVERED"]),
                        )
                    )
                    .values(status=live_status)
                )
                dirty = True
                if upd.rowcount == 0:
                    db.refresh(o)
                    live_status = o.status
            items = db.scalars(select(OrderItem).where(OrderItem.order_id == o.id)).all()
            out.append(
                {
                    "order_id": o.id,
                    "restaurant_id": o.restaurant_id,
                    "restaurant_name": o.restaurant_name,
                    "status": live_status,
                    "total_amount": o.total_amount,
                    "eta_minutes": o.eta_minutes,
                    "placed_at": datetime.fromtimestamp(o.placed_at / 1000, tz=timezone.utc).isoformat(),
                    "items": [
                        {
                            "dish_id": i.dish_id,
                            "name": i.dish_name,
                            "quantity": i.quantity,
                            "unit_price": i.unit_price,
                        }
                        for i in items
                    ],
                }
            )
        if dirty:
            db.commit()
        return out
