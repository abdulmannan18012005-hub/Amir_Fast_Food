"""Live public menu knowledge loader, dynamic shop hours, & verified shop policy constants."""
from __future__ import annotations

import json
import os
import re
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx

BASE_DIR = Path(__file__).resolve().parent.parent
RESPONSES_PATH = BASE_DIR / "datasets" / "responses.json"

DEFAULT_OPEN_TIME = "18:00"
DEFAULT_CLOSE_TIME = "02:00"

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
_shop_hours_cache: dict[str, str] = {"openTime": DEFAULT_OPEN_TIME, "closeTime": DEFAULT_CLOSE_TIME}
_menu_cache_ts: float = 0.0
_responses_data: dict[str, Any] | None = None
_http_client: httpx.Client | None = None

_TIME_24H_RE = re.compile(r"^([01]?\d|2[0-3]):([0-5]\d)$")


def parse_time_24h(raw: Any) -> tuple[int, int, int, str] | None:
    """Parse 'HH:MM' into (hour, minute, total_minutes, normalized_HH_MM)."""
    if not isinstance(raw, str):
        return None
    m = _TIME_24H_RE.match(raw.strip())
    if not m:
        return None
    h = int(m.group(1))
    mn = int(m.group(2))
    return h, mn, h * 60 + mn, f"{h:02d}:{mn:02d}"


def format_time_12h(time_24h: str) -> str:
    parsed = parse_time_24h(time_24h)
    if not parsed:
        return time_24h
    h, mn, _, _ = parsed
    period = "PM" if h >= 12 else "AM"
    h12 = 12 if (h % 12) == 0 else (h % 12)
    return f"{h12}:{mn:02d} {period}"


def format_hours_display(open_time: str, close_time: str) -> str:
    return f"Every day, {format_time_12h(open_time)} – {format_time_12h(close_time)}"


def normalize_shop_hours(raw: dict[str, Any] | None = None) -> dict[str, str]:
    if isinstance(raw, dict):
        op = parse_time_24h(raw.get("openTime"))
        cl = parse_time_24h(raw.get("closeTime"))
        if op and cl and op[2] != cl[2]:
            return {"openTime": op[3], "closeTime": cl[3]}
    return dict(_shop_hours_cache)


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


def get_pkt_now(now_utc: datetime | None = None) -> datetime:
    utc_now = now_utc or datetime.now(timezone.utc)
    return utc_now + timedelta(hours=5)


def format_pkt_clock(now_utc: datetime | None = None) -> str:
    pkt = get_pkt_now(now_utc)
    h = pkt.hour
    period = "PM" if h >= 12 else "AM"
    h12 = 12 if (h % 12) == 0 else (h % 12)
    return f"{h12}:{pkt.minute:02d} {period} PKT"


def get_shop_status(
    now_utc: datetime | None = None,
    shop_hours: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Compute live Pakistan Time (UTC+5) open/closed status matching src/lib/shop.ts."""
    hrs = normalize_shop_hours(shop_hours)
    open_p = parse_time_24h(hrs["openTime"]) or (18, 0, 18 * 60, "18:00")
    close_p = parse_time_24h(hrs["closeTime"]) or (2, 0, 2 * 60, "02:00")

    open_mins = open_p[2]
    close_mins = close_p[2]
    is_overnight = open_mins > close_mins

    pkt_now = get_pkt_now(now_utc)
    minutes = pkt_now.hour * 60 + pkt_now.minute

    if is_overnight:
        is_open = minutes >= open_mins or minutes < close_mins
    else:
        is_open = open_mins <= minutes < close_mins

    opens_at = format_time_12h(open_p[3])
    closes_at = format_time_12h(close_p[3])
    hours_display = format_hours_display(open_p[3], close_p[3])

    return {
        "open": is_open,
        "status_label": (
            f"OPEN now (closes {closes_at} PKT)"
            if is_open
            else f"CLOSED right now (opens {opens_at} PKT)"
        ),
        "opens_at": opens_at,
        "closes_at": closes_at,
        "openTime": open_p[3],
        "closeTime": close_p[3],
        "hours_display": hours_display,
        "is_overnight": is_overnight,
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


def get_live_catalog(force_refresh: bool = False) -> dict[str, Any]:
    """Fetch public live menu_items, categories, and restaurant_knowledge with 30s TTL cache.

    When called from the trusted Node.js server (src/server/chat.ts), fresh catalog data is
    passed via `catalog_override` per request so this fallback runs only for standalone probes.
    """
    global _menu_cache, _categories_cache, _highlights_cache, _shop_hours_cache, _menu_cache_ts
    now = time.monotonic()
    if not force_refresh and _menu_cache and (now - _menu_cache_ts) < _CACHE_TTL_SECONDS:
        return {
            "menu_items": _menu_cache,
            "categories": _categories_cache,
            "highlights": _highlights_cache,
            "shop_hours": dict(_shop_hours_cache),
        }

    cfg = _public_supabase_headers()
    if cfg is None:
        return {
            "menu_items": _menu_cache,
            "categories": _categories_cache,
            "highlights": _highlights_cache,
            "shop_hours": dict(_shop_hours_cache),
        }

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
                elif row.get("title") == "shop_operating_hours" and row.get("content"):
                    try:
                        parsed = json.loads(row["content"])
                        op = parse_time_24h(parsed.get("openTime") if isinstance(parsed, dict) else None)
                        cl = parse_time_24h(parsed.get("closeTime") if isinstance(parsed, dict) else None)
                        if op and cl and op[2] != cl[2]:
                            _shop_hours_cache = {"openTime": op[3], "closeTime": cl[3]}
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
        "shop_hours": dict(_shop_hours_cache),
    }


def set_static_test_catalog(
    menu_items: list[dict[str, Any]],
    categories: list[dict[str, Any]] | None = None,
    shop_hours: dict[str, str] | None = None,
) -> None:
    """Explicit helper for deterministic unit/eval testing without network dependency."""
    global _menu_cache, _categories_cache, _shop_hours_cache, _menu_cache_ts
    _menu_cache = list(menu_items)
    if categories is not None:
        _categories_cache = list(categories)
    if shop_hours:
        op = parse_time_24h(shop_hours.get("openTime"))
        cl = parse_time_24h(shop_hours.get("closeTime"))
        if op and cl and op[2] != cl[2]:
            _shop_hours_cache = {"openTime": op[3], "closeTime": cl[3]}
    else:
        _shop_hours_cache = {"openTime": DEFAULT_OPEN_TIME, "closeTime": DEFAULT_CLOSE_TIME}
    _menu_cache_ts = time.monotonic()
