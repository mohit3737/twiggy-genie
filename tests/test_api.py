import uuid

from fastapi.testclient import TestClient

from app.main import app


client = TestClient(app)


def test_eval_token_creates_isolated_users():
    r1 = client.post(
        "/api/eval/token",
        json={
            "diet": "veg",
            "allergens": ["peanut"],
            "city": "Bengaluru",
            "budget": 300,
        },
    )
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["token"].startswith("twg_")
    assert d1["user_id"].startswith("eval_")

    r2 = client.post(
        "/api/eval/token",
        json={"diet": "jain", "allergens": [], "city": "Mumbai", "budget": 500},
    )
    assert r2.status_code == 200
    d2 = r2.json()
    assert d1["token"] != d2["token"]

    # Add D0001 to user 1 -> user 2 cart remains empty
    add1 = client.post(
        "/api/cart",
        headers={"Authorization": f"Bearer {d1['token']}"},
        json={"dish_id": "D0001", "quantity": 1},
    )
    assert add1.status_code == 200
    assert len(add1.json()["items"]) == 1

    c2 = client.get("/api/cart", headers={"Authorization": f"Bearer {d2['token']}"})
    assert c2.status_code == 200
    assert len(c2.json()["items"]) == 0


def test_auth_signup_login_and_cart_validation():
    unique_email = f"mohit-{uuid.uuid4().hex[:8]}@twiggy.in"
    signup = client.post(
        "/api/auth/signup",
        json={
            "email": unique_email,
            "name": "Mohit",
            "password": "secret123",
            "city": "Pune",
            "diet": "jain",
        },
    )
    assert signup.status_code == 200
    token = signup.json()["token"]

    login = client.post(
        "/api/auth/login",
        json={"email": unique_email, "password": "secret123"},
    )
    assert login.status_code == 200

    bad_patch = client.patch(
        "/api/cart",
        headers={"Authorization": f"Bearer {token}"},
        json={"dish_id": "D0005", "quantity": "abc"},
    )
    assert bad_patch.status_code == 422

    missing_stream = client.get(
        "/api/orders/ord_missing/stream",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert missing_stream.status_code == 404
