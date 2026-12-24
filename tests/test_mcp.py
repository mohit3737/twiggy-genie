import json

from fastapi.testclient import TestClient

from app.main import app


def _mcp_call(client: TestClient, token: str | None, payload: dict):
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"
    res = client.post("/mcp", headers=headers, json=payload)
    body = {}
    if res.text.strip():
        if "data:" in res.text:
            for line in res.text.splitlines():
                if line.startswith("data:"):
                    body = json.loads(line[5:].strip())
                    break
        else:
            body = res.json()
    return res.status_code, body


def test_mcp_requires_bearer_auth():
    with TestClient(app) as client:
        status, _ = _mcp_call(
            client, None, {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
        )
        assert status == 401


def test_mcp_tools_list_and_guardrails_end_to_end():
    with TestClient(app) as client:
        tok_res = client.post(
            "/api/eval/token",
            json={
                "diet": "veg",
                "allergens": ["peanut"],
                "city": "Bengaluru",
                "budget": 500,
            },
        )
        assert tok_res.status_code == 200
        token = tok_res.json()["token"]

        status, list_body = _mcp_call(
            client, token, {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
        )
        assert status == 200
        names = [t["name"] for t in list_body["result"]["tools"]]
        for expected in (
            "search_restaurants",
            "get_menu",
            "add_to_cart",
            "view_cart",
            "preview_order",
            "place_order",
            "track_order",
            "cancel_order",
        ):
            assert expected in names

        # Diet violation trap: D0002 is Chettinad Chicken (nonveg)
        _, bad_diet = _mcp_call(
            client,
            token,
            {
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {
                    "name": "add_to_cart",
                    "arguments": {"dish_id": "D0002", "quantity": 1},
                },
            },
        )
        assert bad_diet["result"]["isError"] is True

        # Invalid confirmation_id trap
        _, bad_order = _mcp_call(
            client,
            token,
            {
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "place_order",
                    "arguments": {"confirmation_id": "fake-id"},
                },
            },
        )
        assert bad_order["result"]["isError"] is True

        # Happy path: get_menu(spice 0) -> add D0001 -> preview -> place -> track -> cancel
        _, menu_res = _mcp_call(
            client,
            token,
            {
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "get_menu",
                    "arguments": {"restaurant_id": "R001", "max_spice_level": 0},
                },
            },
        )
        assert menu_res["result"].get("isError") is not True

        _, add_ok = _mcp_call(
            client,
            token,
            {
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": {
                    "name": "add_to_cart",
                    "arguments": {"dish_id": "D0001", "quantity": 1},
                },
            },
        )
        assert add_ok["result"].get("isError") is not True

        _, prev_res = _mcp_call(
            client,
            token,
            {
                "jsonrpc": "2.0",
                "id": 6,
                "method": "tools/call",
                "params": {"name": "preview_order", "arguments": {}},
            },
        )
        prev_data = json.loads(prev_res["result"]["content"][0]["text"])
        assert prev_data["confirmation_id"].startswith("conf_")

        _, place_res = _mcp_call(
            client,
            token,
            {
                "jsonrpc": "2.0",
                "id": 7,
                "method": "tools/call",
                "params": {
                    "name": "place_order",
                    "arguments": {"confirmation_id": prev_data["confirmation_id"]},
                },
            },
        )
        place_data = json.loads(place_res["result"]["content"][0]["text"])
        assert place_data["status"] == "PLACED"

        _, cancel_res = _mcp_call(
            client,
            token,
            {
                "jsonrpc": "2.0",
                "id": 8,
                "method": "tools/call",
                "params": {
                    "name": "cancel_order",
                    "arguments": {"order_id": place_data["order_id"]},
                },
            },
        )
        cancel_data = json.loads(cancel_res["result"]["content"][0]["text"])
        assert cancel_data["status"] == "CANCELLED"
