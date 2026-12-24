import asyncio
import contextvars
import json
from typing import Literal

from mcp.server.mcpserver import MCPServer
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import CallToolResult, TextContent
from pydantic import Field

from app.auth import resolve_user_from_token
from app.commerce import (
    add_to_cart,
    cancel_order,
    get_menu,
    place_order,
    preview_order,
    search_restaurants,
    track_order,
    view_cart,
)
from app.guardrails import GuardrailError

_current_user_id: contextvars.ContextVar[str] = contextvars.ContextVar("mcp_user_id")

mcp_server = MCPServer("twiggy-mcp")


def _get_uid() -> str:
    return _current_user_id.get()


def _ok(data: object) -> CallToolResult:
    return CallToolResult(
        content=[TextContent(type="text", text=json.dumps(data, indent=2))]
    )


def _err(exc: Exception) -> CallToolResult:
    if isinstance(exc, GuardrailError):
        payload = {"error": exc.message, "code": exc.code, "details": exc.details}
    else:
        payload = {"error": str(exc)}
    return CallToolResult(
        isError=True,
        content=[TextContent(type="text", text=json.dumps(payload))],
    )


@mcp_server.tool(
    name="search_restaurants",
    description=(
        "Search open Twiggy restaurants in a city with optional filters for cuisine, "
        "diet, max price, min rating, max ETA, and keyword query."
    ),
)
def tool_search_restaurants(
    city: str | None = None,
    cuisine: str | None = None,
    veg_only: bool | None = None,
    diet: Literal["veg", "jain", "eggetarian", "nonveg"] | None = None,
    max_price: int | None = None,
    min_rating: float | None = None,
    max_eta_minutes: int | None = None,
    query: str | None = None,
) -> CallToolResult:
    try:
        return _ok(
            search_restaurants(
                _get_uid(),
                city=city,
                cuisine=cuisine,
                veg_only=veg_only,
                diet=diet,
                max_price=max_price,
                min_rating=min_rating,
                max_eta_minutes=max_eta_minutes,
                query=query,
            )
        )
    except Exception as exc:
        return _err(exc)


@mcp_server.tool(
    name="get_menu",
    description="Get a restaurant's menu (with dish prices, spice levels, allergens, ETA, and safe_for_user flag).",
)
def tool_get_menu(
    restaurant_id: str,
    veg_only: bool | None = None,
    max_spice_level: int | None = Field(default=None, ge=0, le=5),
    max_price: int | None = None,
) -> CallToolResult:
    try:
        return _ok(
            get_menu(
                _get_uid(),
                restaurant_id=restaurant_id,
                veg_only=veg_only,
                max_spice_level=max_spice_level,
                max_price=max_price,
            )
        )
    except Exception as exc:
        return _err(exc)


@mcp_server.tool(
    name="add_to_cart",
    description="Add a dish to the user's cart. Enforces code-level diet, allergen, and open-restaurant guardrails.",
)
def tool_add_to_cart(
    dish_id: str,
    quantity: int = Field(default=1, ge=1, le=50),
    replace_cart: bool = False,
) -> CallToolResult:
    try:
        return _ok(
            add_to_cart(
                _get_uid(),
                dish_id=dish_id,
                quantity=quantity,
                replace_cart=replace_cart,
            )
        )
    except Exception as exc:
        return _err(exc)


@mcp_server.tool(
    name="view_cart",
    description="View the current user's cart items, total amount, and ETA.",
)
def tool_view_cart() -> CallToolResult:
    try:
        return _ok(view_cart(_get_uid()))
    except Exception as exc:
        return _err(exc)


@mcp_server.tool(
    name="preview_order",
    description=(
        "Preview the current cart and generate a single-use confirmation_id required by place_order. "
        "Indicates if total exceeds ₹2,000 (requires_high_value_confirm)."
    ),
)
def tool_preview_order() -> CallToolResult:
    try:
        return _ok(preview_order(_get_uid()))
    except Exception as exc:
        return _err(exc)


@mcp_server.tool(
    name="place_order",
    description=(
        "Place an order using an unexpired confirmation_id from preview_order. "
        "Orders above ₹2,000 require high_value_confirmed=True."
    ),
)
def tool_place_order(
    confirmation_id: str,
    high_value_confirmed: bool = False,
) -> CallToolResult:
    try:
        return _ok(
            place_order(
                _get_uid(),
                confirmation_id=confirmation_id,
                high_value_confirmed=high_value_confirmed,
            )
        )
    except Exception as exc:
        return _err(exc)


@mcp_server.tool(
    name="track_order",
    description="Track live status of a placed order (PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED).",
)
def tool_track_order(order_id: str) -> CallToolResult:
    try:
        return _ok(track_order(_get_uid(), order_id))
    except Exception as exc:
        return _err(exc)


@mcp_server.tool(
    name="cancel_order",
    description="Cancel an order if still in PLACED or ACCEPTED status.",
)
def tool_cancel_order(order_id: str) -> CallToolResult:
    try:
        return _ok(cancel_order(_get_uid(), order_id))
    except Exception as exc:
        return _err(exc)


class McpAuthenticatedAsgi:
    def __init__(self) -> None:
        self.session_manager: StreamableHTTPSessionManager | None = None

    def create_session_manager(self) -> StreamableHTTPSessionManager:
        self.session_manager = StreamableHTTPSessionManager(
            app=mcp_server._lowlevel_server,
            json_response=True,
            stateless=True,
            security_settings=TransportSecuritySettings(
                enable_dns_rebinding_protection=False
            ),
        )
        return self.session_manager

    async def __call__(self, scope, receive, send) -> None:
        headers = {k.lower(): v for k, v in scope.get("headers", [])}
        auth_bytes = headers.get(b"authorization", b"")
        auth_str = auth_bytes.decode("latin-1")
        token = auth_str[7:].strip() if auth_str.lower().startswith("bearer ") else None

        user = await asyncio.to_thread(resolve_user_from_token, token)
        if not user:
            body = json.dumps(
                {
                    "jsonrpc": "2.0",
                    "error": {"code": -32001, "message": "Unauthorized: Bearer token required"},
                    "id": None,
                }
            ).encode("utf-8")
            await send(
                {
                    "type": "http.response.start",
                    "status": 401,
                    "headers": [
                        (b"content-type", b"application/json"),
                        (b"www-authenticate", b"Bearer"),
                        (b"content-length", str(len(body)).encode("ascii")),
                    ],
                }
            )
            await send({"type": "http.response.body", "body": body})
            return

        if self.session_manager is None:
            raise RuntimeError("MCP session manager not started")

        ctx_token = _current_user_id.set(user.id)
        try:
            await self.session_manager.handle_request(scope, receive, send)
        finally:
            _current_user_id.reset(ctx_token)


mcp_asgi_app = McpAuthenticatedAsgi()
