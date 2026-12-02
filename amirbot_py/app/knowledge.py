"""Live public menu knowledge loader & verified shop policy constants (zero privileged credentials in Python)."""
from __future__ import annotations

import json
import os
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx

BASE_DIR = Path(__file__).resolve().parent.parent
RESPONSES_PATH = BASE_DIR / "datasets" / "responses.json"

# Grounded constants matching src/lib/shop.ts, /terms, /locations, and /llms.txt
SHOP_POLICY = {
    "shop_name": "Amir Fast Food",
    "branch_address": "Post Office Mansoora, Anwar Market, Peco Road, Kakazai, Lahore, 54000",
    "phone_local": "0301 4265785",
    "phone_display": "+92 301 4265785",
    "whatsapp": "923014265785",
    "hours_display": "Every day, 6:00 PM – 2:00 AM",
    "free_radius_km": 5,
    "per_km_fee": 100,
    "max_km": 15,
    "cod_threshold": 1000,
    "cod_fee": 100,
    "eta_text": "Estimated delivery 30–40 minutes, depending on distance and order volume",
    "payment_methods": "Cash on Delivery (COD), EasyPaisa, and JazzCash manual transfer",
    "payment_verification_note": "Online-transfer orders start preparation after we verify the Transaction ID in our EasyPaisa/JazzCash app. Each Transaction ID can be used for one order only.",
    "cancellation_policy": 'You can cancel an order online on the tracking page only while its status is "Order Received" (before kitchen preparation begins). Once preparation starts, online cancellation closes — please call 0301 4265785 for assistance.',
}

_CACHE_TTL_SECONDS = 30.0
_menu_cache: list[dict[str, Any]] = []
_categories_cache: list[dict[str, Any]] = []
_highlights_cache: list[dict[str, Any]] = []
_menu_cache_ts: float = 0.0
_responses_data: dict[str, Any] | None = None
_http_client: httpx.Client | None = None


def get_http_client() -> httpx.Client:
    global _http_client
    if _http_client is None or _http_client.is_closed:
        _http_client = httpx.Client(timeout=8.0)
    return _http_client


def load_responses() -> dict[str, Any]:
    global _responses_data
    if _responses_data is None:
        _responses_data = json.loads(RESPONSES_PATH.read_text(encoding="utf-8"))
    return _responses_data


def invalidate_live_menu_cache() -> None:
    global _menu_cache_ts
    _menu_cache_ts = 0.0


def get_shop_status(now_utc: datetime | None = None) -> dict[str, Any]:
    """Compute live Pakistan Time (UTC+5) open/closed status matching src/lib/shop.ts."""
    utc_now = now_utc or datetime.now(timezone.utc)
    pkt_now = utc_now + timedelta(hours=5)
    minutes = pkt_now.hour * 60 + pkt_now.minute
    is_open = minutes >= 18 * 60 or minutes < 2 * 60
    return {
        "open": is_open,
        "status_label": "OPEN now (closes 2:00 AM PKT)" if is_open else "CLOSED right now (opens 6:00 PM PKT)",
        "opens_at": "6:00 PM",
        "closes_at": "2:00 AM",
    }


def _public_supabase_headers() -> tuple[str, dict[str, str]] | None:
    """Read-only public anon client headers ONLY (never accesses SUPABASE_SERVICE_ROLE_KEY or orders)."""
    url = (os.environ.get("VITE_SUPABASE_URL") or "").strip().rstrip("/")
    anon_key = (os.environ.get("VITE_SUPABASE_ANON_KEY") or "").strip()
    if not url or not anon_key:
        return None
    return url, {
        "apikey": anon_key,
        "Authorization": f"Bearer {anon_key}",
        "Content-Type": "application/json",
    }


def get_live_catalog(force_refresh: bool = False) -> dict[str, list[dict[str, Any]]]:
    """Fetch public live menu_items, categories, and restaurant_knowledge with 30s TTL cache.

    When called from the trusted Node.js server (src/server/chat.ts), fresh catalog data is
    passed via `catalog_override` per request so this fallback runs only for standalone probes.
    """
    global _menu_cache, _categories_cache, _highlights_cache, _menu_cache_ts
    now = time.monotonic()
    if not force_refresh and _menu_cache and (now - _menu_cache_ts) < _CACHE_TTL_SECONDS:
        return {
            "menu_items": _menu_cache,
            "categories": _categories_cache,
            "highlights": _highlights_cache,
        }

    cfg = _public_supabase_headers()
    if cfg is None:
        return {"menu_items": _menu_cache, "categories": _categories_cache, "highlights": _highlights_cache}

    base_url, headers = cfg
    client = get_http_client()
    try:
        r_items = client.get(
            f"{base_url}/rest/v1/menu_items",
            params={"select": "id,name,price,original_price,is_available,category_id,description,variants,image_url,sort_order"},
            headers=headers,
        )
        r_cats = client.get(
            f"{base_url}/rest/v1/categories",
            params={"select": "id,name,slug,sort_order", "order": "sort_order.asc"},
            headers=headers,
        )
        r_know = client.get(
            f"{base_url}/rest/v1/restaurant_knowledge",
            params={"select": "title,content"},
            headers=headers,
        )

        archived_ids: set[str] = set()
        highlights: list[dict[str, Any]] = []
        if r_know.status_code == 200:
            for row in r_know.json():
                if row.get("title") == "archived_menu_item_ids" and row.get("content"):
                    try:
                        parsed = json.loads(row["content"])
                        if isinstance(parsed, list):
                            archived_ids = {str(x) for x in parsed}
                    except Exception:
                        pass
                elif row.get("title") == "highlights" and row.get("content"):
                    try:
                        parsed = json.loads(row["content"])
                        if isinstance(parsed, list):
                            highlights = parsed
                    except Exception:
                        pass

        if r_items.status_code == 200:
            raw_items = r_items.json()
            _menu_cache = [it for it in raw_items if str(it.get("id")) not in archived_ids]
        if r_cats.status_code == 200:
            _categories_cache = r_cats.json()
        _highlights_cache = highlights
        _menu_cache_ts = now
    except Exception:
        pass

    return {
        "menu_items": _menu_cache,
        "categories": _categories_cache,
        "highlights": _highlights_cache,
    }


def set_static_test_catalog(menu_items: list[dict[str, Any]], categories: list[dict[str, Any]] | None = None) -> None:
    """Explicit helper for deterministic unit/eval testing without network dependency."""
    global _menu_cache, _categories_cache, _menu_cache_ts
    _menu_cache = list(menu_items)
    if categories is not None:
        _categories_cache = list(categories)
    _menu_cache_ts = time.monotonic()
