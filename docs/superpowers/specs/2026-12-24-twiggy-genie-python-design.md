# Twiggy & Genie (Python Edition) — Design Document

**Date:** 2026-12-24  
**Project:** India AI Open, Round 2 — Twiggy Commerce API, Remote MCP Server & Genie Web Agent (Pure Python)  
**Target Repo:** `https://github.com/mohit3737/twiggy-genie`

## 1. Intent & Why Python
Build the entire Twiggy + Genie Round 2 platform in clean, idiomatic **Python 3.13 + FastAPI + Official MCP Python SDK**, with a zero-build Tailwind/HTML/JS UI served directly by FastAPI, so the author can understand, modify, and confidently defend every line in Round 2 walkthroughs and technical interviews.

## 2. Architecture
Single FastAPI ASGI application (`app/main.py`) with 4 clean layers:
1. **Data & Seed Layer (`app/db.py`, `app/models.py`, `app/seed.py`):** SQLAlchemy 2.0 supporting SQLite (`sqlite:///./twiggy.db`) locally and PostgreSQL (`DATABASE_URL`) in production. Idempotent startup seeding of all 120 restaurants (`R001`–`R120`) and 3,000 dishes (`D0001`–`D3000`) preserving exact dataset IDs.
2. **Guardrails & Commerce Core (`app/geo.py`, `app/guardrails.py`, `app/commerce.py`):**
   - Code-level enforcement (not prompt-only) for diet (`veg`, `jain`, `eggetarian`, `nonveg`), normalized allergen aliases (`peanuts→peanut`, `tree nuts→tree_nut`, `eggs→egg`, `milk→dairy`), closed restaurants (`is_open == False`), single-restaurant cart rule, soft `user.budget` warnings, and prompt-injection quarantine (`[Untrusted restaurant note]: ...`).
   - Two-phase commit checkout: `preview_order` hashes cart (`SHA-256`) and issues a single-use `confirmation_id` (10-min TTL, `requires_high_value_confirm` if `total > 2000`); `place_order` atomically consumes it inside a DB transaction (`UPDATE ... WHERE used = 0`) and enforces `high_value_confirmed=True` above ₹2,000.
   - Haversine ETA (`prep_minutes + ceil(distance_km / 25 * 60)`) with city-center fallbacks for all 6 cities.
   - Stateless timestamp-driven order lifecycle (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) and cancellation cutoff (`PLACED`/`ACCEPTED` only).
3. **Auth, REST APIs, SSE & Remote `/mcp` (`app/auth.py`, `app/mcp_server.py`, `app/main.py`):**
   - `POST /api/eval/token` creating isolated users with `{ diet, allergens, city, budget }`, returning `{ token, user_id }`.
   - Signup/Login/Profile APIs, Cart/Order REST APIs, Group Order (`/api/group`, `/group/{code}`), and SSE live order tracking (`/api/orders/{id}/stream`).
   - Official `mcp` Python SDK (`FastMCP` with Streamable HTTP) mounted at `/mcp`, protected by Bearer token ASGI middleware, exposing the 8 typed Pydantic tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`).
4. **Genie Agent (`app/llm.py`, `app/agent.py`), UI (`static/`) & Evals (`scripts/eval.py`):**
   - 3-tier free LLM fallback (`gemini-3.5-flash-lite` via `google-genai` → `openai/gpt-oss-120b` → `openai/gpt-oss-20b` via `groq`).
   - Streaming SSE chat with visible tool-call trace, past-order memory, clarifying-question discipline, multi-turn `update_cart_item`, mandatory `"yes"` before `place_order`, Hinglish + Web Speech voice ordering, time-of-day suggestions, and Group Order shared links.
   - `pytest` unit/integration tests + `scripts/eval.py` end-to-end 25–40 intent eval harness.
