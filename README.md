# Twiggy & Genie — AI Food Ordering Platform (India AI Open, Round 2)

Twiggy is a 6-city food delivery commerce platform exposing a **Streamable HTTP MCP server (`/mcp`)** and **Genie**, an AI-powered streaming web agent with code-enforced safety guardrails, live SSE order tracking, Hinglish & voice ordering, and shareable group carts.

## Features

- **M1 Auth & Profile:** Email/password signup & login, editable delivery address, city, diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergens, and budget. Strict per-user cart/order isolation.
- **M2 Commerce API:** Seeded with 120 restaurants (`R001`–`R120`) and 3,000 dishes (`D0001`–`D3000`). Filters by cuisine, diet, price, rating, and Haversine ETA (`prep_minutes + travel_minutes`). Closed restaurants (`is_open: false`) are blocked. Deterministic order lifecycle: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`.
- **M3 Remote MCP Server (`/mcp`):** Official `@modelcontextprotocol/sdk` Streamable HTTP transport with per-user Bearer auth and 8 Zod-typed tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`).
- **M4 Genie Web Agent:** Streaming chat, multi-turn cart edits, 1 clarifying question on ambiguous requests, and mandatory cart preview + `"yes"` confirmation before ordering.
- **M5 Code-Level Guardrails:** Diet, allergen, closed-restaurant, cart-hash-bound `confirmation_id`, `> ₹2,000` explicit `high_value_confirmed`, and restaurant description prompt-injection sanitization enforced in TypeScript code.
- **G1–G3 & Bonus Features:** Collapsible tool-call trace, past-order preference memory, SSE live order tracker, Hinglish support, Web Speech voice ordering, time-of-day suggestions, and `/group/[code]` shared group carts.

## Quick Start (100% Free Stack)

```bash
npm install
cp .env.example .env
# Add a free GOOGLE_GENERATIVE_AI_API_KEY (or GROQ_API_KEY) to .env
npm run seed
npm run dev
```

Open `http://localhost:3000`.

## Automated Testing (`POST /api/eval/token` & `/mcp`)

Create an isolated test user and Bearer token:

```bash
curl -X POST http://localhost:3000/api/eval/token \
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

Use that token with any MCP client (Claude Desktop, Cursor, or MCP Inspector):
- **Transport:** Streamable HTTP
- **URL:** `https://<your-deployed-url>/mcp` (or `http://localhost:3000/mcp`)
- **Header:** `Authorization: Bearer <token>`

## Verification & Evals

Run the unit & integration test suite (guardrails, ETA, `/api/eval/token`, `/mcp` JSON-RPC):
```bash
npm test
```

Run the end-to-end intent evaluation suite (requires a running server and LLM key in `.env`):
```bash
npm run dev
# In another terminal:
npm run eval -- --limit=40
```

Results are written to `eval-results.json` with task success rate, constraint violations, average tool calls, latency, and estimated token cost.

### Latest Eval Results (`npm run eval -- --limit=25`)

| Metric | Value |
|---|---|
| Intents Run | 25 |
| Task Success | 25 / 25 (100.0%) |
| Constraint Violations | 0 |
| Avg Tool Calls / Intent | 0.88 |
| Avg Latency | 2,637 ms |
| Total Tokens | 75,489 |
| Estimated Cost (USD) | \$0.0113 (free tier) |

