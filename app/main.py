import asyncio
import json
import logging
import secrets
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from starlette.routing import Route

from app.agent import run_genie_turn
from app.mcp_server import mcp_asgi_app

from app.auth import (
    AUTH_COOKIE_NAME,
    create_eval_user,
    login_user,
    resolve_user_from_request,
    serialize_user,
    signup_user,
    update_user_profile,
)
from app.commerce import (
    add_to_cart,
    cancel_order,
    clear_cart,
    get_menu,
    get_user_orders,
    parse_allergens,
    place_order,
    preview_order,
    search_restaurants,
    track_order,
    update_cart_item_quantity,
    view_cart,
)
from app.db import SessionLocal
from app.guardrails import (
    GuardrailError,
    assert_diet_compatible,
    assert_no_allergens,
)
from app.models import Dish, GroupCart, GroupCartItem, Restaurant, User
from app.seed import ensure_seeded

@asynccontextmanager
async def lifespan(_app: FastAPI):
    ensure_seeded()
    session_manager = mcp_asgi_app.create_session_manager()
    async with session_manager.run():
        yield


app = FastAPI(title="Twiggy & Genie API", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)
logger = logging.getLogger("twiggy.api")


def _is_https(req: Request) -> bool:
    return req.url.scheme == "https" or req.headers.get("x-forwarded-proto") == "https"


def require_user(req: Request) -> User:
    user = resolve_user_from_request(req)
    if not user:
        raise HTTPException(status_code=401, detail="Unauthorized")
    return user


@app.exception_handler(GuardrailError)
def _guardrail_exception_handler(_req: Request, exc: GuardrailError):
    status = 404 if exc.code in ("ORDER_NOT_FOUND", "RESTAURANT_NOT_FOUND", "DISH_NOT_FOUND") else 400
    return JSONResponse(
        status_code=status,
        content={"error": exc.message, "code": exc.code, "details": exc.details},
    )


# ---------- Schemas ----------
DietLiteral = Literal["veg", "jain", "eggetarian", "nonveg"]


class EvalTokenRequest(BaseModel):
    diet: DietLiteral = "veg"
    allergens: list[str] = Field(default_factory=list)
    city: str = Field(default="Bengaluru", min_length=1)
    budget: int = Field(default=500, gt=0)
    address: str | None = None
    lat: float | None = None
    lng: float | None = None


class SignupRequest(BaseModel):
    email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    name: str = Field(min_length=1)
    password: str = Field(min_length=4)
    city: str = "Bengaluru"
    address: str | None = None
    diet: DietLiteral = "veg"
    allergens: list[str] = Field(default_factory=list)
    budget: int = Field(default=500, gt=0)


class LoginRequest(BaseModel):
    email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=1)


class ProfilePatchRequest(BaseModel):
    city: str | None = None
    address: str | None = None
    diet: DietLiteral | None = None
    allergens: list[str] | None = None
    budget: int | None = Field(default=None, gt=0)


class AddCartRequest(BaseModel):
    dish_id: str = Field(min_length=1)
    quantity: int = Field(default=1, ge=1, le=50)
    replace_cart: bool = False


class PatchCartRequest(BaseModel):
    dish_id: str = Field(min_length=1)
    quantity: int = Field(ge=0, le=50)


class OrderActionRequest(BaseModel):
    action: Literal["preview", "place", "cancel"] = "place"
    confirmation_id: str | None = None
    high_value_confirmed: bool = False
    order_id: str | None = None


class CreateGroupRequest(BaseModel):
    restaurant_id: str = "R001"


class GroupPostRequest(BaseModel):
    action: Literal["add", "sync_to_host"] = "add"
    participant_name: str = Field(default="Friend", min_length=1, max_length=60)
    dish_id: str | None = None
    quantity: int = Field(default=1, ge=1, le=20)


class ChatMessageInput(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=4000)


class ChatRequest(BaseModel):
    messages: list[ChatMessageInput] = Field(min_length=1, max_length=40)
    mode: Literal["stream", "sync"] = "stream"


# ---------- Routes ----------
@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/api/eval/token")
def eval_token_endpoint(body: EvalTokenRequest):
    return create_eval_user(
        diet=body.diet,
        allergens=body.allergens,
        city=body.city,
        budget=body.budget,
        address=body.address,
        lat=body.lat,
        lng=body.lng,
    )


@app.post("/api/auth/signup")
def signup_endpoint(body: SignupRequest, req: Request, response: Response):
    try:
        res = signup_user(
            email=str(body.email),
            name=body.name,
            password=body.password,
            city=body.city,
            address=body.address,
            diet=body.diet,
            allergens=body.allergens,
            budget=body.budget,
        )
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
    response.set_cookie(
        AUTH_COOKIE_NAME,
        res["token"],
        httponly=True,
        samesite="lax",
        secure=_is_https(req),
        max_age=2592000,
    )
    return res


@app.post("/api/auth/login")
def login_endpoint(body: LoginRequest, req: Request, response: Response):
    res = login_user(str(body.email), body.password)
    if not res:
        raise HTTPException(status_code=401, detail="Invalid email or password")
    response.set_cookie(
        AUTH_COOKIE_NAME,
        res["token"],
        httponly=True,
        samesite="lax",
        secure=_is_https(req),
        max_age=2592000,
    )
    return res


@app.get("/api/auth/me")
def me_endpoint(req: Request, response: Response):
    user = resolve_user_from_request(req)
    if not user:
        created = create_eval_user(diet="veg", allergens=[], city="Bengaluru", budget=500)
        with SessionLocal() as db:
            user = db.get(User, created["user_id"])
        response.set_cookie(
            AUTH_COOKIE_NAME,
            created["token"],
            httponly=True,
            samesite="lax",
            secure=_is_https(req),
            max_age=2592000,
        )
    return {"user": serialize_user(user)}


@app.patch("/api/auth/me")
def patch_me_endpoint(body: ProfilePatchRequest, user: User = Depends(require_user)):
    updated = update_user_profile(
        user.id,
        city=body.city,
        address=body.address,
        diet=body.diet,
        allergens=body.allergens,
        budget=body.budget,
    )
    return {"user": updated}


@app.get("/api/restaurants")
def restaurants_endpoint(
    user: User = Depends(require_user),
    restaurant_id: str | None = None,
    city: str | None = None,
    cuisine: str | None = None,
    veg_only: bool = False,
    max_price: int | None = Query(default=None, ge=1),
    min_rating: float | None = Query(default=None, ge=0, le=5),
    max_eta_minutes: int | None = Query(default=None, ge=1),
    max_spice_level: int | None = Query(default=None, ge=0, le=5),
    query: str | None = None,
):
    if restaurant_id:
        return get_menu(
            user.id,
            restaurant_id=restaurant_id,
            veg_only=veg_only,
            max_spice_level=max_spice_level,
            max_price=max_price,
        )
    return {
        "restaurants": search_restaurants(
            user.id,
            city=city,
            cuisine=cuisine,
            veg_only=veg_only,
            max_price=max_price,
            min_rating=min_rating,
            max_eta_minutes=max_eta_minutes,
            query=query,
        )
    }


@app.get("/api/cart")
def get_cart_endpoint(user: User = Depends(require_user)):
    return view_cart(user.id)


@app.post("/api/cart")
def add_cart_endpoint(body: AddCartRequest, user: User = Depends(require_user)):
    return add_to_cart(
        user.id,
        dish_id=body.dish_id,
        quantity=body.quantity,
        replace_cart=body.replace_cart,
    )


@app.patch("/api/cart")
def patch_cart_endpoint(body: PatchCartRequest, user: User = Depends(require_user)):
    return update_cart_item_quantity(user.id, body.dish_id, body.quantity)


@app.delete("/api/cart")
def delete_cart_endpoint(user: User = Depends(require_user)):
    clear_cart(user.id)
    return view_cart(user.id)


@app.get("/api/orders")
def list_orders_endpoint(user: User = Depends(require_user)):
    return {"orders": get_user_orders(user.id)}


@app.post("/api/orders")
def order_action_endpoint(body: OrderActionRequest, user: User = Depends(require_user)):
    if body.action == "preview":
        return preview_order(user.id)
    if body.action == "cancel":
        if not body.order_id:
            raise HTTPException(status_code=400, detail="order_id required")
        return cancel_order(user.id, body.order_id)
    return place_order(
        user.id,
        confirmation_id=body.confirmation_id or "",
        high_value_confirmed=body.high_value_confirmed,
    )


@app.get("/api/orders/{order_id}/stream")
async def stream_order_endpoint(
    order_id: str, req: Request, user: User = Depends(require_user)
):
    # Verify existence & ownership BEFORE starting 200 SSE stream
    await asyncio.to_thread(track_order, user.id, order_id)

    async def event_generator():
        last_status = ""
        for _ in range(40):
            if await req.is_disconnected():
                break
            data = await asyncio.to_thread(track_order, user.id, order_id)
            if data["status"] != last_status:
                last_status = data["status"]
                yield f"data: {json.dumps(data)}\n\n"
            if data["status"] in ("DELIVERED", "CANCELLED"):
                break
            await asyncio.sleep(3)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
    )


@app.post("/api/group")
def create_group_endpoint(body: CreateGroupRequest, user: User = Depends(require_user)):
    ensure_seeded()
    with SessionLocal() as db:
        rest = db.get(Restaurant, body.restaurant_id)
        if not rest:
            raise HTTPException(status_code=404, detail="Restaurant not found")
        if not rest.is_open:
            raise HTTPException(status_code=400, detail="Restaurant is currently closed")

        code = ""
        for _ in range(5):
            candidate = secrets.token_hex(5).upper()
            if not db.get(GroupCart, candidate):
                code = candidate
                break
        if not code:
            raise HTTPException(status_code=500, detail="Could not allocate group code")

        db.add(
            GroupCart(
                code=code,
                host_user_id=user.id,
                restaurant_id=rest.id,
                created_at=int(time.time() * 1000),
            )
        )
        db.commit()
    return {"code": code, "url": f"/group/{code}"}


@app.get("/api/group/{code}")
def get_group_endpoint(code: str):
    ensure_seeded()
    with SessionLocal() as db:
        gc = db.get(GroupCart, code)
        if not gc:
            raise HTTPException(status_code=404, detail="Group cart not found")
        host = db.get(User, gc.host_user_id)
        rest = db.get(Restaurant, gc.restaurant_id) if gc.restaurant_id else None
        menu_dishes = (
            db.scalars(select(Dish).where(Dish.restaurant_id == gc.restaurant_id)).all()
            if gc.restaurant_id
            else []
        )
        items = db.scalars(
            select(GroupCartItem).where(GroupCartItem.group_code == code)
        ).all()

        enriched = []
        for item in items:
            d = db.get(Dish, item.dish_id)
            warning = None
            if d and host:
                try:
                    assert_diet_compatible(host.diet, d.veg_type, d.jain_friendly, d.name)
                    assert_no_allergens(
                        parse_allergens(host.allergens_json),
                        parse_allergens(d.allergens_json),
                        d.name,
                    )
                except GuardrailError as err:
                    warning = err.message
            enriched.append(
                {
                    "id": item.id,
                    "participant_name": item.participant_name,
                    "dish_id": item.dish_id,
                    "dish_name": d.name if d else item.dish_id,
                    "unit_price": d.price if d else 0,
                    "quantity": item.quantity,
                    "host_warning": warning,
                }
            )

        return {
            "code": gc.code,
            "restaurant": (
                {"id": rest.id, "name": rest.name, "cuisine": rest.cuisine} if rest else None
            ),
            "items": enriched,
            "menu": [
                {
                    "id": d.id,
                    "name": d.name,
                    "price": d.price,
                    "veg_type": d.veg_type,
                    "spice_level": d.spice_level,
                    "allergens": parse_allergens(d.allergens_json),
                }
                for d in menu_dishes[:25]
            ],
        }


@app.post("/api/group/{code}")
def post_group_endpoint(code: str, body: GroupPostRequest, req: Request):
    ensure_seeded()
    if body.action == "sync_to_host":
        user = resolve_user_from_request(req)
        with SessionLocal() as db:
            gc = db.get(GroupCart, code)
            if not gc:
                raise HTTPException(status_code=404, detail="Group cart not found")
            if not user or user.id != gc.host_user_id:
                raise HTTPException(status_code=403, detail="Only host can import group cart")
            snapshot = [
                (item.id, item.participant_name, item.dish_id, item.quantity)
                for item in db.scalars(
                    select(GroupCartItem).where(GroupCartItem.group_code == code)
                ).all()
            ]

        skipped: list[str] = []
        imported_ids: list[str] = []
        for item_id, participant_name, dish_id, qty in snapshot:
            try:
                add_to_cart(user.id, dish_id=dish_id, quantity=qty)
                imported_ids.append(item_id)
            except GuardrailError as err:
                skipped.append(f"{participant_name}'s item ({err.message})")

        if imported_ids:
            with SessionLocal() as db:
                for item_id in imported_ids:
                    row = db.get(GroupCartItem, item_id)
                    if row:
                        db.delete(row)
                db.commit()
        return {"synced": True, "skipped": skipped}

    with SessionLocal() as db:
        gc = db.get(GroupCart, code)
        if not gc:
            raise HTTPException(status_code=404, detail="Group cart not found")
        if not body.dish_id:
            raise HTTPException(status_code=400, detail="dish_id required")
        dish = db.get(Dish, body.dish_id)
        if not dish or (gc.restaurant_id and dish.restaurant_id != gc.restaurant_id):
            raise HTTPException(status_code=400, detail="Invalid dish for this group order")

        db.add(
            GroupCartItem(
                id=str(uuid.uuid4()),
                group_code=code,
                participant_name=body.participant_name.strip() or "Friend",
                dish_id=dish.id,
                quantity=body.quantity,
                created_at=int(time.time() * 1000),
            )
        )
        db.commit()
        return {"added": True}


@app.post("/api/chat")
async def chat_endpoint(body: ChatRequest, user: User = Depends(require_user)):
    msgs = [{"role": m.role, "content": m.content} for m in body.messages]
    serialized = serialize_user(user)
    try:
        result = await asyncio.to_thread(run_genie_turn, serialized, msgs)
    except Exception:
        logger.exception("Genie turn failed")
        raise HTTPException(
            status_code=503,
            detail="Genie LLM service temporarily unavailable. Check API key or retry shortly.",
        )

    if body.mode == "sync":
        return result

    async def sse_gen():
        for tc in result.get("toolCalls", []):
            yield f"data: {json.dumps({'type': 'tool_call', 'tool': tc})}\n\n"
        for tr in result.get("toolResults", []):
            yield f"data: {json.dumps({'type': 'tool_result', 'result': tr})}\n\n"
        text = result.get("text", "")
        words = text.split(" ")
        for idx in range(0, len(words), 4):
            chunk = " ".join(words[idx : idx + 4]) + (" " if idx + 4 < len(words) else "")
            yield f"data: {json.dumps({'type': 'delta', 'text': chunk})}\n\n"
            await asyncio.sleep(0.02)
        yield f"data: {json.dumps({'type': 'done', 'provider': result.get('provider'), 'model': result.get('model')})}\n\n"

    return StreamingResponse(sse_gen(), media_type="text/event-stream")


# ---------- Static HTML Pages (mounted when present) ----------
STATIC_DIR = Path(__file__).resolve().parent.parent / "static"


@app.get("/")
def serve_home():
    index_file = STATIC_DIR / "index.html"
    if index_file.exists():
        return FileResponse(index_file)
    return {"message": "Twiggy & Genie API running"}


@app.get("/group/{code}")
def serve_group_page(code: str):
    group_file = STATIC_DIR / "group.html"
    if group_file.exists():
        return FileResponse(group_file)
    return {"message": f"Group {code}"}


# Register exact /mcp Streamable HTTP ASGI endpoint (avoids trailing-slash 307 redirect)
app.router.routes.append(
    Route("/mcp", endpoint=mcp_asgi_app, methods=["GET", "POST", "DELETE", "OPTIONS"])
)
