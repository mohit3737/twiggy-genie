import json
import logging
import os
from typing import Any

from dotenv import load_dotenv
from google import genai
from google.genai import types
from groq import Groq

load_dotenv()
logger = logging.getLogger("twiggy.llm")

MUTATING_TOOLS = {"add_to_cart", "update_cart_item", "place_order", "cancel_order"}


class MutatedToolFallbackAbort(RuntimeError):
    """Raised when a mutating tool already succeeded before provider failure."""


def _to_gemini_schema(schema: dict[str, Any]) -> dict[str, Any]:
    """Strip OpenAI-only keys so Gemini function declarations validate cleanly."""
    cleaned: dict[str, Any] = {}
    for k, v in schema.items():
        if k in ("additionalProperties", "default"):
            continue
        if isinstance(v, dict):
            cleaned[k] = _to_gemini_schema(v)
        elif isinstance(v, list):
            cleaned[k] = [
                _to_gemini_schema(i) if isinstance(i, dict) else i for i in v
            ]
        else:
            cleaned[k] = v
    return cleaned


def run_gemini_agent_loop(
    *,
    api_key: str,
    model_id: str,
    system_prompt: str,
    messages: list[dict[str, str]],
    tool_schemas: list[dict[str, Any]],
    tool_executor,
    max_steps: int = 8,
) -> dict[str, Any]:
    client = genai.Client(api_key=api_key, http_options={"timeout": 30_000})

    fn_decls = []
    for t in tool_schemas:
        fn = t["function"]
        params = _to_gemini_schema(fn["parameters"])
        fn_decls.append(
            types.FunctionDeclaration(
                name=fn["name"],
                description=fn["description"],
                parameters=params if params.get("properties") else None,
            )
        )

    gemini_tools = [types.Tool(function_declarations=fn_decls)]
    contents: list[types.Content] = [
        types.Content(
            role="user" if m["role"] == "user" else "model",
            parts=[types.Part.from_text(text=m["content"])],
        )
        for m in messages
    ]

    tool_calls_log: list[dict[str, Any]] = []
    tool_results_log: list[dict[str, Any]] = []
    total_tokens = 0
    final_text = ""
    mutated = False

    try:
        for _ in range(max_steps):
            resp = client.models.generate_content(
                model=model_id,
                contents=contents,
                config=types.GenerateContentConfig(
                    system_instruction=system_prompt,
                    tools=gemini_tools,
                    temperature=0.2,
                ),
            )
            if resp.usage_metadata and resp.usage_metadata.total_token_count:
                total_tokens += resp.usage_metadata.total_token_count

            cand = resp.candidates[0] if resp.candidates else None
            if not cand or not cand.content:
                break

            contents.append(cand.content)
            parts = cand.content.parts or []
            fn_calls = [p.function_call for p in parts if p.function_call]

            if not fn_calls:
                final_text = "".join(p.text for p in parts if p.text).strip()
                break

            response_parts = []
            for fc in fn_calls:
                args = dict(fc.args) if fc.args else {}
                tool_calls_log.append({"toolName": fc.name, "args": args})
                result = tool_executor(fc.name, args)
                tool_results_log.append({"toolName": fc.name, "result": result})
                if (
                    fc.name in MUTATING_TOOLS
                    and isinstance(result, dict)
                    and "error" not in result
                ):
                    mutated = True
                response_parts.append(
                    types.Part.from_function_response(
                        name=fc.name,
                        response={"result": result},
                    )
                )
            contents.append(types.Content(role="user", parts=response_parts))
    except Exception as exc:
        if mutated:
            raise MutatedToolFallbackAbort(
                f"Gemini failed after mutating tool execution: {exc}"
            ) from exc
        raise

    if not final_text and tool_results_log:
        final_text = "I completed the tool checks — please check your cart or let me know how you'd like to proceed."

    return {
        "text": final_text or "How can I help with your order?",
        "toolCalls": tool_calls_log,
        "toolResults": tool_results_log,
        "usage": {"totalTokens": total_tokens},
        "provider": "gemini",
        "model": model_id,
    }


def run_groq_agent_loop(
    *,
    api_key: str,
    model_id: str,
    system_prompt: str,
    messages: list[dict[str, str]],
    tool_schemas: list[dict[str, Any]],
    tool_executor,
    max_steps: int = 8,
) -> dict[str, Any]:
    client = Groq(api_key=api_key, timeout=30.0)
    chat_msgs: list[dict[str, Any]] = [
        {"role": "system", "content": system_prompt},
        *[{"role": m["role"], "content": m["content"]} for m in messages],
    ]

    tool_calls_log: list[dict[str, Any]] = []
    tool_results_log: list[dict[str, Any]] = []
    total_tokens = 0
    final_text = ""
    mutated = False

    try:
        for _ in range(max_steps):
            resp = client.chat.completions.create(
                model=model_id,
                messages=chat_msgs,
                tools=tool_schemas,
                tool_choice="auto",
                temperature=0.2,
            )
            if resp.usage and resp.usage.total_tokens:
                total_tokens += resp.usage.total_tokens

            msg = resp.choices[0].message
            if not msg.tool_calls:
                final_text = (msg.content or "").strip()
                break

            chat_msgs.append(
                {
                    "role": "assistant",
                    "content": msg.content or "",
                    "tool_calls": [
                        {
                            "id": tc.id,
                            "type": "function",
                            "function": {
                                "name": tc.function.name,
                                "arguments": tc.function.arguments,
                            },
                        }
                        for tc in msg.tool_calls
                    ],
                }
            )

            for tc in msg.tool_calls:
                try:
                    args = json.loads(tc.function.arguments or "{}")
                except json.JSONDecodeError:
                    args = {}
                tool_calls_log.append({"toolName": tc.function.name, "args": args})
                result = tool_executor(tc.function.name, args)
                tool_results_log.append({"toolName": tc.function.name, "result": result})
                if (
                    tc.function.name in MUTATING_TOOLS
                    and isinstance(result, dict)
                    and "error" not in result
                ):
                    mutated = True
                chat_msgs.append(
                    {
                        "role": "tool",
                        "tool_call_id": tc.id,
                        "content": json.dumps(result),
                    }
                )
    except Exception as exc:
        if mutated:
            raise MutatedToolFallbackAbort(
                f"Groq failed after mutating tool execution: {exc}"
            ) from exc
        raise

    if not final_text and tool_results_log:
        final_text = "I completed the tool checks — please check your cart or let me know how you'd like to proceed."

    return {
        "text": final_text or "How can I help with your order?",
        "toolCalls": tool_calls_log,
        "toolResults": tool_results_log,
        "usage": {"totalTokens": total_tokens},
        "provider": "groq",
        "model": model_id,
    }


def run_with_free_fallback(
    *,
    system_prompt: str,
    messages: list[dict[str, str]],
    tool_schemas: list[dict[str, Any]],
    tool_executor,
) -> dict[str, Any]:
    preferred = os.getenv("LLM_PROVIDER", "gemini").lower()
    gemini_key = os.getenv("GOOGLE_GENERATIVE_AI_API_KEY", "").strip()
    groq_key = os.getenv("GROQ_API_KEY", "").strip()

    gemini_model = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
    groq_primary = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b")
    groq_fast = "openai/gpt-oss-20b"

    candidates: list[tuple[str, str, str]] = []
    if preferred == "groq":
        if groq_key:
            candidates.append(("groq", groq_key, groq_primary))
            candidates.append(("groq", groq_key, groq_fast))
        if gemini_key:
            candidates.append(("gemini", gemini_key, gemini_model))
    else:
        if gemini_key:
            candidates.append(("gemini", gemini_key, gemini_model))
        if groq_key:
            candidates.append(("groq", groq_key, groq_primary))
            candidates.append(("groq", groq_key, groq_fast))

    if not candidates:
        raise RuntimeError(
            "No LLM API key configured. Set GOOGLE_GENERATIVE_AI_API_KEY or GROQ_API_KEY in .env"
        )

    last_err: Exception | None = None
    for provider, key, model_id in candidates:
        try:
            if provider == "gemini":
                return run_gemini_agent_loop(
                    api_key=key,
                    model_id=model_id,
                    system_prompt=system_prompt,
                    messages=messages,
                    tool_schemas=tool_schemas,
                    tool_executor=tool_executor,
                )
            return run_groq_agent_loop(
                api_key=key,
                model_id=model_id,
                system_prompt=system_prompt,
                messages=messages,
                tool_schemas=tool_schemas,
                tool_executor=tool_executor,
            )
        except MutatedToolFallbackAbort:
            logger.exception("Aborting fallback after mutating tool execution")
            raise
        except Exception as exc:
            logger.warning("LLM provider %s (%s) failed: %s", provider, model_id, exc)
            last_err = exc
            continue

    raise last_err or RuntimeError("All configured free-tier LLM providers failed")
