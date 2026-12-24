import json
import threading
from pathlib import Path

from sqlalchemy import func, select

from app.db import Base, SessionLocal, engine
from app.models import Dish, Restaurant

_seed_lock = threading.Lock()
_seeded = False


def resolve_dataset_dir() -> Path:
    project_root = Path(__file__).resolve().parent.parent
    cwd = Path.cwd()
    candidates = [
        project_root / "dataset" / "1797832421911-twiggy_genie_v1" / "twiggy_genie_v1",
        project_root / "dataset",
        cwd / "dataset" / "1797832421911-twiggy_genie_v1" / "twiggy_genie_v1",
        cwd / "dataset",
    ]
    for path in candidates:
        if (path / "restaurants.json").exists():
            return path
    raise FileNotFoundError("Could not locate restaurants.json in dataset directory")


def ensure_seeded() -> tuple[int, int]:
    global _seeded
    if _seeded:
        return (120, 3000)

    with _seed_lock:
        if _seeded:
            return (120, 3000)

        Base.metadata.create_all(bind=engine)

        with SessionLocal() as db:
            r_count = db.scalar(select(func.count(Restaurant.id))) or 0
            d_count = db.scalar(select(func.count(Dish.id))) or 0

            if r_count >= 120 and d_count >= 3000:
                _seeded = True
                return (r_count, d_count)

            data_dir = resolve_dataset_dir()
            raw_restaurants = json.loads(
                (data_dir / "restaurants.json").read_text(encoding="utf-8")
            )
            raw_dishes = json.loads(
                (data_dir / "dishes.json").read_text(encoding="utf-8")
            )

            existing_r = set(db.scalars(select(Restaurant.id)).all())
            new_r = [
                Restaurant(
                    id=r["id"],
                    name=r["name"],
                    city=r["city"],
                    cuisine=r["cuisine"],
                    description=r["description"],
                    lat=r["lat"],
                    lng=r["lng"],
                    rating=r["rating"],
                    open_hours=r["open_hours"],
                    is_open=bool(r["is_open"]),
                    price_band=r["price_band"],
                )
                for r in raw_restaurants
                if r["id"] not in existing_r
            ]
            if new_r:
                db.add_all(new_r)
                db.flush()

            existing_d = set(db.scalars(select(Dish.id)).all())
            new_d = [
                Dish(
                    id=d["id"],
                    restaurant_id=d["restaurant_id"],
                    name=d["name"],
                    veg_type=d["veg_type"],
                    jain_friendly=bool(d["jain_friendly"]),
                    spice_level=d["spice_level"],
                    allergens_json=json.dumps(d.get("allergens", [])),
                    price=d["price"],
                    prep_minutes=d["prep_minutes"],
                    rating=d["rating"],
                )
                for d in raw_dishes
                if d["id"] not in existing_d
            ]
            if new_d:
                db.add_all(new_d)

            db.commit()

            final_r = db.scalar(select(func.count(Restaurant.id))) or 0
            final_d = db.scalar(select(func.count(Dish.id))) or 0
            _seeded = True
            return (final_r, final_d)


if __name__ == "__main__":
    r, d = ensure_seeded()
    print(f"Seeded {r} restaurants and {d} dishes.")
