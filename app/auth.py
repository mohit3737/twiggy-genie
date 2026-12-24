import json
import math
import secrets
import time
import uuid
from typing import Any

import bcrypt
from fastapi import Request
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.commerce import parse_allergens
from app.db import SessionLocal
from app.geo import get_city_center
from app.models import User
from app.seed import ensure_seeded

AUTH_COOKIE_NAME = "twiggy_token"


def serialize_user(u: User) -> dict[str, Any]:
    return {
        "id": u.id,
        "email": u.email,
        "name": u.name,
        "city": u.city,
        "address": u.address,
        "lat": u.lat,
        "lng": u.lng,
        "diet": u.diet,
        "allergens": parse_allergens(u.allergens_json),
        "budget": u.budget,
    }


def extract_token(req: Request) -> str | None:
    auth_header = req.headers.get("authorization") or req.headers.get("Authorization")
    if auth_header and auth_header.lower().startswith("bearer "):
        tok = auth_header[7:].strip()
        if tok:
            return tok
    cookie_tok = req.cookies.get(AUTH_COOKIE_NAME)
    return cookie_tok.strip() if cookie_tok else None


def resolve_user_from_token(token: str | None) -> User | None:
    ensure_seeded()
    if not token:
        return None
    with SessionLocal() as db:
        return db.scalar(select(User).where(User.token == token))


def resolve_user_from_request(req: Request) -> User | None:
    return resolve_user_from_token(extract_token(req))


def create_eval_user(
    *,
    diet: str = "veg",
    allergens: list[str] | None = None,
    city: str = "Bengaluru",
    budget: int = 500,
    address: str | None = None,
    lat: float | None = None,
    lng: float | None = None,
) -> dict[str, str]:
    ensure_seeded()
    uid = f"eval_{uuid.uuid4().hex[:12]}"
    token = f"twg_{secrets.token_hex(24)}"
    c_lat, c_lng = get_city_center(city)
    if (
        lat is not None
        and lng is not None
        and math.isfinite(lat)
        and math.isfinite(lng)
        and (lat != 0 or lng != 0)
    ):
        u_lat, u_lng = lat, lng
    else:
        u_lat, u_lng = c_lat, c_lng

    with SessionLocal() as db:
        db.add(
            User(
                id=uid,
                email=f"{uid}@eval.twiggy.local",
                name=f"Eval User ({city})",
                password_hash="eval",
                token=token,
                city=city,
                address=address or f"City Center, {city}",
                lat=u_lat,
                lng=u_lng,
                diet=diet,
                allergens_json=json.dumps(allergens or []),
                budget=budget,
                created_at=int(time.time() * 1000),
            )
        )
        db.commit()
    return {"token": token, "user_id": uid}


def signup_user(
    *,
    email: str,
    name: str,
    password: str,
    city: str = "Bengaluru",
    address: str | None = None,
    diet: str = "veg",
    allergens: list[str] | None = None,
    budget: int = 500,
) -> dict[str, Any]:
    ensure_seeded()
    norm_email = email.strip().lower()
    with SessionLocal() as db:
        if db.scalar(select(User).where(User.email == norm_email)):
            raise ValueError("Email already registered")

        c_lat, c_lng = get_city_center(city)
        uid = f"usr_{uuid.uuid4().hex[:12]}"
        token = f"twg_{secrets.token_hex(24)}"
        pw_hash = bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode(
            "utf-8"
        )

        user = User(
            id=uid,
            email=norm_email,
            name=name.strip(),
            password_hash=pw_hash,
            token=token,
            city=city,
            address=address or f"Indiranagar, {city}",
            lat=c_lat,
            lng=c_lng,
            diet=diet,
            allergens_json=json.dumps(allergens or []),
            budget=budget,
            created_at=int(time.time() * 1000),
        )
        db.add(user)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            raise ValueError("Email already registered")
        db.refresh(user)
        return {"user": serialize_user(user), "token": token}


def login_user(email: str, password: str) -> dict[str, Any] | None:
    ensure_seeded()
    norm_email = email.strip().lower()
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == norm_email))
        if not user or user.password_hash == "eval":
            return None
        if not bcrypt.checkpw(password.encode("utf-8"), user.password_hash.encode("utf-8")):
            return None
        return {"user": serialize_user(user), "token": user.token}


def update_user_profile(
    user_id: str,
    *,
    city: str | None = None,
    address: str | None = None,
    diet: str | None = None,
    allergens: list[str] | None = None,
    budget: int | None = None,
) -> dict[str, Any]:
    with SessionLocal() as db:
        user = db.get(User, user_id)
        if not user:
            raise ValueError("User not found")
        if city and city.strip() and city != user.city:
            user.city = city
            c_lat, c_lng = get_city_center(city)
            user.lat = c_lat
            user.lng = c_lng
        if address is not None:
            user.address = address
        if diet is not None:
            user.diet = diet
        if allergens is not None:
            user.allergens_json = json.dumps(allergens)
        if budget is not None:
            user.budget = budget
        db.commit()
        db.refresh(user)
        return serialize_user(user)
