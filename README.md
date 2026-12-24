# Twiggy & Genie (Python) — AI Food Ordering Platform

Twiggy is a 6-city food delivery commerce platform built in **Python (FastAPI + SQLAlchemy + Official MCP Python SDK)**, exposing a **remote Streamable HTTP MCP server (`/mcp`)** and **Genie**, an AI-powered streaming web agent with code-enforced safety guardrails, live SSE order tracking, Hinglish & voice ordering, and shareable group carts.

## Features

- **M1 Auth & Profile:** Email/password signup & login (`bcrypt`), editable delivery address, city, diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergens, and budget. Strict per-user cart and order isolation.
- **M2 Commerce API:** Seeded from `dataset/` with 120 restaurants (`R001`–`R120`) and 3,000 dishes (`D0001`–`D3000`). Filters by city, cuisine, diet, price, rating, and Haversine ETA (`prep_minutes + travel_minutes`). Closed restaurants (`is_open: false`) are blocked. Deterministic order lifecycle: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`.
- **M3 Remote MCP Server (`/mcp`):** Official Python `mcp` SDK (`MCPServer` + `StreamableHTTPSessionManager`) over Streamable HTTP with Bearer token auth and 8 typed Pydantic tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`).
- **M4 Genie Web Agent:** Streaming SSE chat (`google-genai` + `groq` 3-tier free fallback), multi-turn cart edits (`update_cart_item`), 1 clarifying question on ambiguous requests, and mandatory cart preview + `"yes"` confirmation before ordering.
- **M5 Code-Level Guardrails:** Diet rules, normalized allergen aliases (`peanuts -> peanut`, `tree nuts -> tree_nut`, `eggs -> egg`, `milk -> dairy`), closed-restaurant blocks, atomic single-use `confirmation_id` bound to a SHA-256 `cart_hash`, `> ₹2,000` explicit `high_value_confirmed`, and indirect prompt-injection sanitization enforced in Python code.
- **G1–G3 & Bonus Features:** Collapsible tool-call trace, past-order preference memory, SSE live order tracker, Hinglish understanding, Web Speech voice ordering, time-of-day suggestions, and `/group/{code}` shared group carts.

## Quick Start (100% Free Stack)

```bash
uv sync
cp .env.example .env
# Add GOOGLE_GENERATIVE_AI_API_KEY and/or GROQ_API_KEY to .env
uv run uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Open `http://localhost:8000`.

## Automated Testing (`POST /api/eval/token` & `/mcp`)

Create an isolated test user and Bearer token:

```bash
curl -X POST http://localhost:8000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response:
```json
{
  "token": "twg_...",
  "user_id": "eval_..."
}
```

Connect from Claude Desktop, Cursor, or MCP Inspector:
- **Transport:** Streamable HTTP
- **URL:** `https://<your-deployed-url>/mcp` (or `http://localhost:8000/mcp`)
- **Header:** `Authorization: Bearer <token>`

## Verification & Evaluation

Run all unit & integration tests (seeding, guardrails, race conditions, REST APIs, `/mcp` JSON-RPC, agent tools):
```bash
uv run pytest
```
Latest test run: **21 / 21 passed**.

Run the end-to-end intent evaluation suite (with server running on port 8000):
```bash
uv run python scripts/eval.py --limit 25
```

### Latest Eval Results (`scripts/eval.py --limit 25`)

| Metric | Value |
|---|---|
| Intents Run | 25 |
| Task Success | 25 / 25 (100.0%) |
| Constraint Violations | 0 |
| Avg Tool Calls / Intent | 3.08 |
| Avg Latency | 9,874 ms |
| Total Tokens | 256,295 |
| Estimated Cost (USD) | \$0.0384 (free tier) |

## Deployment (Free Tier)

Includes `Dockerfile` and `render.yaml` for zero-config deployment on Render, Railway, or Hugging Face Spaces.
