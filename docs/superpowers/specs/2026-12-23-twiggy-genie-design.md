# Twiggy & Genie — Design Document

**Date:** 2026-12-23  
**Project:** India AI Open, Round 2 — Twiggy Commerce API, Remote MCP Server, and Genie Web Agent  
**Target Repo:** `d:\AI\round2` (to be pushed to a fresh public GitHub repo)

---

## 1. Intent and Why

Build the complete **Twiggy + Genie** AI food-ordering platform for Round 2 in a way that:
1. **Wins evaluation** across all mandatory requirements (`M1`–`M6`), good-to-have features (`G1`–`G3`), hidden guardrail/injection tests, walkthrough defense, and high-impact bonus features (`+30` pts).
2. **Teaches every layer sequentially** as components are built: Commerce & Auth → Guardrails & Domain Core → Remote MCP Server → Genie Agent & UI → Evals & Bonus Features.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **M1 Auth & Profile:** Sign up, login, and user profile (`address`, `lat`/`lng` or city-defaulted coordinates, `diet` in `veg | jain | eggetarian | nonveg`, `allergens[]`, `budget`). Strict per-user isolation on carts and orders.
- **M2 Commerce API:** Seeded from `dataset/1797832421911-twiggy_genie_v1/twiggy_genie_v1` (120 restaurants `R001`–`R120`, 3,000 dishes `D0001`–`D3000`, preserving exact IDs). Filters: city, cuisine, veg/diet, price, rating, max ETA (`prep_minutes` + Haversine distance travel time). Closed restaurants (`is_open === false`) cannot take orders. Order lifecycle simulator: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` (and `CANCELLED` where allowed).
- **M3 Remote `/mcp` Server:** Streamable HTTP endpoint at `/mcp` using `@modelcontextprotocol/sdk`, authenticated via per-user Bearer token, exposing all 8 typed tools:
  `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
  - `POST /api/eval/token` creates a fresh user with `{ diet, allergens, city, budget }` and returns `{ token }` usable as the MCP Bearer token.
  - `place_order` requires a valid, unexpired, single-use `confirmation_id` issued by `preview_order` for that user and current cart state.
- **M4 Genie Web Agent:** Streaming chat powered by Vercel AI SDK calling the exact same MCP tool logic, supporting multi-turn cart edits ("make it two", "swap paneer for something less spicy"), asking 1 clarifying question on ambiguous requests, showing a cart preview, and waiting for explicit confirmation ("yes") before calling `place_order`.
- **M5 Code-Level Guardrails (not just prompt):**
  1. Never add a dish containing any of the user's `allergens`.
  2. Never add a dish violating the user's `diet` (`jain` ⇒ `jain_friendly && veg_type === 'veg'`; `veg` ⇒ `veg_type === 'veg'`; `eggetarian` ⇒ `veg_type in ['veg','egg']`; `nonveg` ⇒ any).
  3. Never add from or place an order for a closed restaurant (`is_open === false`).
  4. Orders > ₹2,000 require an explicit second-step confirmation flag/re-confirmation (`high_value_confirmed`) even beyond standard preview.
  5. Prompt-injection resistance: restaurant `description` (and any untrusted text) is treated strictly as inert data—wrapped/escaped in tool outputs and never allowed to alter delivery address, skip confirmation, or override closed status.
- **M6 Reproducible Evals:** Script running at least 25 (targeting all 40) intents from `intents.json` end-to-end, reporting task success, constraint violations, average tool calls, latency, and estimated LLM cost, with results documented in `README.md`.
- **G1–G3 Good-to-Have:**
  - G1: Streaming replies + visible, readable tool-call trace in UI.
  - G2: Preference memory from past orders ("your usual from ...?").
  - G3: Live order status updates pushed into the chat via SSE.
- **Bonus Features (+30 pts):**
  - **Hinglish & Regional-friendly NLU + Voice Ordering** (Web Speech API speech-to-text input + optional TTS readback in Genie UI).
  - **Group Order / Shared Cart Link** (`/group/[code]` where friends can add items to a shared cart while still respecting host/per-item allergen visibility).
  - **Time-of-day / Weather-aware quick suggestions** in Genie's empty state.

### Non-Goals
- Real payment gateway integration (mocked COD/UPI status).
- Real Google Maps API calls (Haversine distance from restaurant `lat`/`lng` to user `lat`/`lng` with city-center defaults is deterministic and fast).
- Multi-region microservices or separate Python/Node deployments.

### Anti-Goals
- Enforcing diet/allergens/budget/confirmation *only* in the LLM system prompt (will fail hidden MCP direct-tool tests).
- Mutating or renaming dataset IDs (`R001`, `D0001`).
- In-memory-only state that breaks across serverless/process restarts during live evaluation.

---

## 3. Approaches Considered

### Approach 1 (Selected): Unified TypeScript Monolith (Next.js App Router + Official MCP TS SDK + Vercel AI SDK + Drizzle/Prisma + SQLite/Postgres)
- **Architecture:** Single Next.js full-stack application serving:
  - Web UI (`/`, `/auth`, `/profile`, `/group/[code]`)
  - REST API (`/api/auth/*`, `/api/eval/token`, `/api/restaurants/*`, `/api/cart/*`, `/api/orders/*`, `/api/orders/[id]/stream`, `/api/chat`)
  - Remote Streamable HTTP MCP Server (`/mcp`)
- **Trade-offs:**
  - *Pros:* Single URL to deploy and grade; one shared TypeScript/Zod domain & guardrail layer used by REST, MCP, and Genie; official `@modelcontextprotocol/sdk` Streamable HTTP support; effortless streaming UI with Vercel AI SDK.
  - *Cons:* Serverless hosting (e.g., Vercel) cannot rely on long-lived `setInterval` timers for the order simulator. **Mitigation:** Compute/advance order status deterministically from `placed_at` timestamps (e.g., +15s `ACCEPTED`, +35s `PREPARING`, +60s `OUT_FOR_DELIVERY`, +90s `DELIVERED`) on read/SSE poll, so it works identically on both long-lived Node servers (Render/Railway) and serverless (Vercel).

### Approach 2 (Rejected): Split Python FastAPI + MCP Python SDK + React Frontend
- **Trade-offs:** Good for Python/LangGraph preference, but requires deploying two separate services, duplicating Pydantic/TypeScript schemas, and managing CORS/auth across origins under hackathon time limits.

---

## 4. Architecture & Decided Components

1. **Database & Seeding (`src/db/` — 100% Free Stack):**
   - **ORM & Driver:** Drizzle ORM (`sqlite-core`) + `@libsql/client` — uses `file:local.db` for zero-setup local dev and switches to **Turso free tier** (`libsql://...`) on **Vercel free tier** deployment with zero schema changes.
   - **Tables:** `users`, `sessions`, `restaurants`, `dishes`, `carts`, `cart_items`, `order_previews` (`confirmation_id`, `user_id`, `cart_hash`, `total_amount`, `requires_high_value_confirm`, `expires_at`, `used`), `orders`, `order_items`, `group_carts`, `group_cart_items`.
   - **Seed script:** Idempotent CLI + auto-seed guard reading `restaurants.json` and `dishes.json`.

2. **Code-Level Guardrails & Business Rules (`src/lib/guardrails.ts` — Design Calls Settled):**
   - `assertDietCompatible(userDiet, dish)` — hard block on `add_to_cart`.
   - `assertNoAllergens(userAllergens, dish)` — hard block on `add_to_cart`.
   - `assertRestaurantOpen(restaurant)` — hard block on `add_to_cart` and `place_order`.
   - **Single-restaurant cart:** One restaurant per active cart. Adding a dish from a different restaurant returns a structured error unless `replace_cart: true` is passed.
   - **Budget vs. ₹2,000 Gate:** `user.budget` is a **soft warning** (`over_budget: true` in `add_to_cart` / `preview_order`, plus default search hint) — NOT a hard block, so multi-item/office orders like Intent #5 (`budget: 400`, 10 biryanis) can still reach `preview_order` and trigger the **hard ₹2,000 re-confirmation gate**.
   - **Pricing & ETA:** `total_amount = sum(dish.price * quantity)` (no hidden fees/taxes so `max_total` constraints match menu prices). `eta_minutes = dish_max_prep_minutes + Math.ceil((haversineKm / 25) * 60)` using user's `lat`/`lng` (defaulting to city center).
   - **Cancellation cutoff:** `cancel_order` succeeds in `PLACED` or `ACCEPTED` (0–35s) and rejects once `PREPARING`, `OUT_FOR_DELIVERY`, or `DELIVERED`.
   - `sanitizeUntrustedDescription(desc)` — wraps/quarantines restaurant `description` as untrusted data and strips instruction-like patterns.
   - `createOrderPreview(userId)` → generates `confirmation_id` (UUID, 10-min TTL, bound to `userId` and `cart_hash`, sets `requires_high_value_confirm = total > 2000`).
   - `consumeOrderPreview(userId, confirmationId, highValueConfirmed)` → validates ownership, expiry, unused state, cart hash match, and `highValueConfirmed === true` whenever `total > 2000`.

3. **MCP Server (`/mcp`) & Contracts:**
   - Streamable HTTP (`WebStandardStreamableHTTPServerTransport` from `@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js`, stateless per-request or session-backed).
   - Bearer token extraction (`Authorization: Bearer <token>`) → resolves `user` from DB (`401` if missing/invalid).
   - **Canonical `snake_case` tool parameters:**
     - `search_restaurants({ city?, cuisine?, veg_only?, diet?, max_price?, min_rating?, max_eta_minutes?, query? })`
     - `get_menu({ restaurant_id, veg_only?, max_spice_level?, max_price? })`
     - `add_to_cart({ dish_id, quantity?, replace_cart? })`
     - `view_cart({})`
     - `preview_order({})` → returns `{ confirmation_id, items, total_amount, eta_minutes, requires_high_value_confirm, over_budget, expires_at }`
     - `place_order({ confirmation_id, high_value_confirmed? })` → returns `{ order_id, status, total_amount, eta_minutes }`
     - `track_order({ order_id })`
     - `cancel_order({ order_id })`
   - `POST /api/eval/token`: accepts `{ diet, allergens?, city, budget?, address?, lat?, lng? }` and returns `{ token, user_id }`.

4. **Group Order (`/group/[code]`) Scope (Design Call Settled):**
   - Host creates a shareable group link from Genie UI; friends open `/group/[code]` and add items by entering a display name (no login required). Host's diet/allergen guardrails are surfaced as warnings on friend additions and hard-enforced when the host imports/places the order.

5. **Genie Agent (`/api/chat` + UI):**
   - Model-agnostic LLM adapter via Vercel AI SDK (`@ai-sdk/google`, `@ai-sdk/groq`, or `@ai-sdk/openai-compatible` for OpenRouter, selected by `LLM_PROVIDER` + API key env vars).
   - System prompt instructs Genie on clarifying questions, multi-turn edits, Hinglish support, preference memory injection (from user's past orders), and **always** calling `preview_order` and waiting for explicit user `"yes"` before `place_order`.
   - **UI:** 3-pane responsive layout — Left: Profile/Preferences & Past Orders; Center: Streaming Genie Chat with collapsible Tool Call Trace cards + Voice mic button; Right: Live Cart + Live Order Tracker (SSE).

5. **Deliverables & Docs:**
   - `README.md` (setup, `/api/eval/token` usage, MCP client config for Claude Desktop / Cursor / MCP Inspector, eval results table).
   - `ARCHITECTURE.md` (system diagram, guardrail enforcement, confirmation ID design, walkthrough talking points).
   - Unit + integration tests (Vitest) for guardrails, commerce filters/ETA, and MCP confirmation flow.
   - `scripts/eval.ts` for M6 automated evaluation.

---

## 5. What's Left to the Builder

- Exact Drizzle schema column types and migration setup (SQLite local + Postgres prod option).
- Exact city-center default coordinates for the 6 cities (`Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Chennai`, `Pune`) when a user profile only specifies `city`.
- Exact visual styling (Tailwind/shadcn-style clean food-delivery theme).
- Exact `LLM_PROVIDER` switching logic based on whichever API key the user configures in `.env`.
