# Twiggy & Genie (Python Edition) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement task-by-task with pytest TDD.

**Goal:** Build the complete Python FastAPI + MCP Python SDK Twiggy & Genie application with code-level guardrails, streaming Genie UI, bonus features, pytest suite, and 25–40 intent evals.

**Spec:** [2026-12-24-twiggy-genie-python-design.md](file:///d:/AI/round2/docs/superpowers/specs/2026-12-24-twiggy-genie-python-design.md)

## Tasks

- **Task 1: `uv` Python Project Setup, SQLAlchemy Models & Idempotent Dataset Seed (`tests/test_seed.py`)**
  - Create `pyproject.toml`, `.env.example`, `app/__init__.py`, `app/db.py`, `app/models.py`, `app/seed.py`.
  - Verify `uv sync` + `pytest tests/test_seed.py` seeds 120 restaurants (`R001`, `R013` closed) and 3,000 dishes (`D0001`).

- **Task 2: Geo/ETA, Code-Level Guardrails & Commerce Core (`tests/test_commerce_guardrails.py`)**
  - Create `app/geo.py`, `app/guardrails.py`, `app/commerce.py`.
  - Enforce diet compatibility, normalized allergen aliases, closed restaurants, atomic `confirmation_id` + `cart_hash` + `> ₹2,000` gate, prompt-injection sanitization, timestamp lifecycle, and cancellation cutoff.

- **Task 3: Auth, `/api/eval/token`, REST APIs, SSE & Group Carts (`tests/test_api.py`)**
  - Create `app/auth.py` and FastAPI app endpoints in `app/main.py` (`/api/eval/token`, `/api/auth/*`, `/api/restaurants`, `/api/cart`, `/api/orders`, `/api/orders/{id}/stream`, `/api/group*`).

- **Task 4: Official Python SDK Streamable HTTP `/mcp` Server (`tests/test_mcp.py`)**
  - Create `app/mcp_server.py` using `FastMCP` (`mcp.server.fastmcp`) with Streamable HTTP + Bearer auth ASGI middleware + all 8 typed tools.

- **Task 5: Genie Agent (3-Tier Free LLM Fallback), Streaming UI & Bonus Features (`tests/test_agent_ui.py`)**
  - Create `app/llm.py`, `app/agent.py`, `static/index.html`, `static/group.html`.
  - Wire `/api/chat` (SSE stream + sync JSON mode for evals), visible tool-call trace, live cart, SSE order tracker, voice mic, Hinglish, past-order memory, time-of-day chips, and group orders.

- **Task 6: Reproducible Eval Suite (`scripts/eval.py`), `Dockerfile`, `README.md`, `ARCHITECTURE.md` & GitHub Push**
  - Run `pytest` + live `scripts/eval.py --limit=25` (and `--limit=40` if free quota allows), record honest numbers in `README.md`, update `ARCHITECTURE.md` in clean English, merge to `main`, and push to `https://github.com/mohit3737/twiggy-genie`.
