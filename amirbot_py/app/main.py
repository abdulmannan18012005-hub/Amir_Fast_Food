"""FastAPI service exposing the self-hosted AmirBot NLU & action engine (local + Vercel Python Function)."""
from __future__ import annotations

import hmac
import logging
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import APIRouter, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator

from app.engine import AmirBotEngine, DEFAULT_MODEL_PATH
from app.knowledge import get_live_catalog, get_shop_status, invalidate_live_menu_cache

logger = logging.getLogger("amirbot")
logging.basicConfig(level=logging.INFO)

SESSION_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,80}$")


class HistoryEntry(BaseModel):
    role: str = Field(..., pattern=r"^(user|assistant)$")
    content: str = Field(..., min_length=1, max_length=1000)


class ChatRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=500)
    session_id: str = Field(default="default_session", min_length=1, max_length=80)
    history: list[HistoryEntry] = Field(default_factory=list, max_length=20)
    cartItems: list[dict[str, Any]] = Field(default_factory=list, max_length=50)
    flowContext: dict[str, Any] | None = None
    liveMenu: list[dict[str, Any]] | None = Field(default=None, max_length=300)
    categories: list[dict[str, Any]] | None = Field(default=None, max_length=50)
    highlights: list[dict[str, Any]] | None = Field(default=None, max_length=50)
    authorizedOrder: dict[str, Any] | None = None
    shopHours: dict[str, Any] | None = None

    @field_validator("text")
    @classmethod
    def check_trimmed_text(cls, v: str) -> str:
        s = v.strip()
        if not s:
            raise ValueError("Message text cannot be empty or whitespace only.")
        return s

    @field_validator("session_id")
    @classmethod
    def check_session_id(cls, v: str) -> str:
        if not SESSION_ID_RE.match(v):
            raise ValueError("session_id must contain only alphanumeric characters, underscores, or hyphens (1-80 chars).")
        return v


class ClearSessionRequest(BaseModel):
    session_id: str = Field(..., min_length=1, max_length=80)

    @field_validator("session_id")
    @classmethod
    def check_session_id(cls, v: str) -> str:
        if not SESSION_ID_RE.match(v):
            raise ValueError("Invalid session_id format.")
        return v


def _load_engine() -> AmirBotEngine:
    model_path = Path(os.environ.get("AMIRBOT_MODEL_PATH") or DEFAULT_MODEL_PATH)
    return AmirBotEngine(model_path=model_path)


def _is_trusted_internal_call(x_internal_secret: str | None) -> bool:
    expected = (os.environ.get("AMIRBOT_INTERNAL_SECRET") or "").strip()
    if not expected or not x_internal_secret:
        return False
    return hmac.compare_digest(x_internal_secret.strip(), expected)


@asynccontextmanager
async def lifespan(application: FastAPI):
    engine = _load_engine()
    application.state.engine = engine
    try:
        get_live_catalog(force_refresh=True)
    except Exception as exc:
        logger.warning("Startup catalog warmup skipped/failed: %s", type(exc).__name__)
    yield


app = FastAPI(
    title="AmirBot Self-Hosted ML Service",
    version="1.1.0",
    docs_url=None,
    redoc_url=None,
    lifespan=lifespan,
)


def _get_engine(request: Request) -> AmirBotEngine:
    eng = getattr(request.app.state, "engine", None)
    if eng is None:
        eng = _load_engine()
        request.app.state.engine = eng
    return eng


router = APIRouter()


@router.get("/health")
def health(request: Request) -> dict[str, Any]:
    eng = _get_engine(request)
    catalog = get_live_catalog(force_refresh=False)
    return {
        "status": "ok",
        "runtime": "vercel-python" if os.environ.get("VERCEL") else "local-python",
        "model_loaded": True,
        "model_version": eng.bundle_metadata.get("version", "1.1.0"),
        "supported_languages": ["en", "ur"],
        "live_menu_count": len(catalog.get("menu_items", [])),
        "shop_status": get_shop_status(),
    }


@router.post("/chat")
def chat_endpoint(
    payload: ChatRequest,
    request: Request,
    x_amirbot_internal_secret: str | None = Header(default=None),
) -> dict[str, Any]:
    eng = _get_engine(request)
    try:
        catalog_override = None
        if payload.liveMenu is not None:
            catalog_override = {
                "menu_items": payload.liveMenu,
                "categories": payload.categories or [],
                "highlights": payload.highlights or [],
            }

        # Never accept client-forged authorizedOrder: accept ONLY when internal secret verifies Node proxy
        verified_order = (
            payload.authorizedOrder
            if payload.authorizedOrder and _is_trusted_internal_call(x_amirbot_internal_secret)
            else None
        )

        result = eng.handle_message(
            text=payload.text,
            session_id=payload.session_id,
            history=[{"role": h.role, "content": h.content} for h in payload.history],
            cart_items=payload.cartItems,
            flow_context=payload.flowContext,
            catalog_override=catalog_override,
            authorized_order_override=verified_order,
            shop_hours_override=payload.shopHours,
        )
        return {
            "reply": result["reply"],
            "actions": result.get("actions", []),
            "metadata": {
                "intent": result.get("intent"),
                "confidence": result.get("confidence"),
                "domain_confidence": result.get("domain_confidence"),
                "language": result.get("language"),
                "script": result.get("script"),
                "entities": result.get("entities", {}),
                "state": result.get("state", {}),
            },
        }
    except Exception as exc:
        logger.error("Chat inference failed: %s", type(exc).__name__)
        return JSONResponse(
            status_code=500,
            content={"error": "Unable to process chat message right now. Please try again."},
        )


@router.post("/session/clear")
def clear_session(payload: ClearSessionRequest, request: Request) -> dict[str, Any]:
    eng = _get_engine(request)
    eng.sessions.clear(payload.session_id)
    return {"cleared": True, "session_id": payload.session_id}


@router.post("/cache/invalidate")
def invalidate_cache(
    x_amirbot_secret: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    expected = (os.environ.get("AMIRBOT_ADMIN_SECRET") or "").strip()
    if not expected:
        raise HTTPException(status_code=503, detail="Admin cache invalidation secret is not configured.")

    token = (x_amirbot_secret or "").strip()
    if not token and authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()

    if not token or not hmac.compare_digest(token, expected):
        raise HTTPException(status_code=401, detail="Unauthorized cache invalidation request.")

    invalidate_live_menu_cache()
    catalog = get_live_catalog(force_refresh=True)
    return {
        "refreshed": True,
        "live_menu_count": len(catalog.get("menu_items", [])),
    }


# Mount at both "" (local Uvicorn / rewritten root) and "/api/py" (Vercel Function full path)
app.include_router(router)
app.include_router(router, prefix="/api/py")
