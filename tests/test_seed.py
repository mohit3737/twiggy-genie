from sqlalchemy import func, select

from app.db import SessionLocal
from app.models import Dish, Restaurant
from app.seed import ensure_seeded


def test_seed_loads_exact_dataset_ids_idempotently():
    ensure_seeded()
    ensure_seeded()

    with SessionLocal() as db:
        r_count = db.scalar(select(func.count(Restaurant.id)))
        d_count = db.scalar(select(func.count(Dish.id)))
        assert r_count == 120
        assert d_count == 3000

        r001 = db.get(Restaurant, "R001")
        assert r001 is not None
        assert r001.name == "Chaat Hub 1"
        assert r001.city == "Bengaluru"
        assert r001.is_open is True

        r013 = db.get(Restaurant, "R013")
        assert r013 is not None
        assert r013.is_open is False

        d0001 = db.get(Dish, "D0001")
        assert d0001 is not None
        assert d0001.restaurant_id == "R001"
        assert d0001.name == "Mysore Masala Dosa"
