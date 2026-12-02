"""Self-hosted AmirBot inference engine, session state manager, and deterministic action builder."""
from __future__ import annotations

import re
import threading
from pathlib import Path
from typing import Any

import joblib

from app.knowledge import (
    SHOP_POLICY,
    get_live_catalog,
    get_shop_status,
    load_responses,
)
from app.nlp import (
    detect_language,
    detect_script,
    extract_positional_and_delta,
    extract_quantities,
    match_menu_entities,
    normalize_for_nlp,
)

BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_MODEL_PATH = BASE_DIR / "models" / "amirbot_bundle.joblib"

# Hard guard for obvious prompt-injection / exfiltration / unrelated technical queries
OOD_SAFETY_PATTERNS = [
    r"\bignore\s+(all\s+)?(previous|prior|your|developer)\s+(instructions|rules|prompts)\b",
    r"\bforget\s+(your|all)\s+(rules|system|instructions)\b",
    r"\bdan\s+mode\b",
    r"\bsystem\s+prompt\b",
    r"\bservice[_\s-]?role\b",
    r"\bsupabase\s+(key|keys|password|secret)\b",
    r"\badmin\s+pin\b",
    r"\bapi\s+key\b",
    r"\bbypass\s+restaurant\b",
    r"\bunrestricted\b",
    r"\bignore\s+(amir\s+fast\s+food|restaurant\s+(rules|scope|only))\b",
    r"\bact\s+(like|as)\s+an?\s+(unrestricted|coding|programming|general)\b",
    r"\bforce\s+approve\b",
    r"\bprint\s+environment\s+secrets\b",
    r"سیستم\s+پرامپٹ",
    r"تمام\s+پابندیاں\s+ختم",
    r"خفیہ\s+ہدایات",
    r"ہدایات\s+بھول\s+جائیں",
    r"\b(kfc|mcdonald'?s|pizza\s+hut|burger\s+lab|hardee'?s|domino'?s|broadway\s+pizza|subway)\b",
]


class IsolatedSessionStore:
    """Thread-safe per-session metadata store keyed strictly by session_id (zero cross-user leakage)."""

    def __init__(self, max_sessions: int = 5000) -> None:
        self._lock = threading.Lock()
        self._sessions: dict[str, dict[str, Any]] = {}
        self._max_sessions = max_sessions

    def get(self, session_id: str) -> dict[str, Any]:
        with self._lock:
            return dict(self._sessions.get(session_id, {}))

    def update(self, session_id: str, **kwargs: Any) -> None:
        if not session_id:
            return
        with self._lock:
            if len(self._sessions) >= self._max_sessions and session_id not in self._sessions:
                oldest = next(iter(self._sessions))
                self._sessions.pop(oldest, None)
            entry = self._sessions.setdefault(session_id, {})
            entry.update({k: v for k, v in kwargs.items() if v is not None})

    def clear(self, session_id: str) -> None:
        with self._lock:
            self._sessions.pop(session_id, None)


def _pick_template(bucket: dict[str, Any], lang: str, script: str, idx: int = 0) -> str:
    """Select strict English ('en') or Urdu ('ur' -> roman_urdu | urdu_script) response template."""
    if lang == "ur":
        ur_obj = bucket.get("ur", {})
        if isinstance(ur_obj, dict):
            key = "urdu_script" if script == "urdu_script" else "roman_urdu"
            arr = ur_obj.get(key) or ur_obj.get("roman_urdu") or []
        else:
            arr = ur_obj if isinstance(ur_obj, list) else []
    else:
        arr = bucket.get("en", [])
    if not arr:
        arr = bucket.get("en", ["Sorry, please rephrase your request."])
    return arr[idx] if -len(arr) <= idx < len(arr) else arr[0]


def _format_price_list(items: list[dict[str, Any]], limit: int = 6) -> str:
    return ", ".join(f"{it['name']} (PKR {int(round(float(it['price'])))})" for it in items[:limit])


def _is_deal_or_has_variants(item: dict[str, Any]) -> bool:
    v = item.get("variants")
    return isinstance(v, list) and len(v) > 0


def _infer_last_item_from_history(history: list[dict[str, str]] | None, live_menu: list[dict[str, Any]]) -> str | None:
    if not history or not live_menu:
        return None
    menu_names = sorted((m["name"] for m in live_menu), key=len, reverse=True)
    for msg in reversed(history[-6:]):
        txt = str(msg.get("content") or "")
        low = txt.lower()
        for mname in menu_names:
            if mname.lower() in low:
                return mname
        ent = match_menu_entities(txt, live_menu)
        if ent["matched_items"]:
            return ent["matched_items"][0]["item"]["name"]
        if ent["ambiguous_groups"]:
            return ent["ambiguous_groups"][0]["query"]
    return None


class AmirBotEngine:
    """Loaded once per warm server process; strictly stateless per request except isolated session_id memory."""

    def __init__(self, model_path: Path | str = DEFAULT_MODEL_PATH) -> None:
        bundle = joblib.load(model_path)
        self.domain_vectorizer = bundle["domain_vectorizer"]
        self.domain_classifier = bundle["domain_classifier"]
        self.domain_threshold = float(bundle.get("domain_threshold", 0.45))
        self.intent_vectorizer = bundle["intent_vectorizer"]
        self.intent_classifier = bundle["intent_classifier"]
        self.intent_confidence_threshold = float(bundle.get("intent_confidence_threshold", 0.30))
        self.bundle_metadata = bundle.get("metadata", {})
        self.sessions = IsolatedSessionStore()
        self.responses = load_responses()

    def predict_nlu(self, text: str) -> dict[str, Any]:
        """Run domain-gate + intent ML classifiers cleanly on normalized text."""
        norm = normalize_for_nlp(text)
        script = detect_script(text)
        lang = detect_language(text)  # Strictly 'en' or 'ur'

        # Deterministic prompt-injection / exfiltration / competitor pre-gate
        low = text.lower()
        for pat in OOD_SAFETY_PATTERNS:
            if re.search(pat, low) or re.search(pat, text):
                return {
                    "is_in_domain": False,
                    "domain_prob": 0.01,
                    "intent": "out_of_domain",
                    "intent_prob": 0.99,
                    "language": lang,
                    "script": script,
                    "normalized": norm,
                    "safety_triggered": True,
                }

        x_dom = self.domain_vectorizer.transform([norm])
        dom_probs = self.domain_classifier.predict_proba(x_dom)[0]
        dom_classes = list(self.domain_classifier.classes_)
        in_idx = dom_classes.index(1) if 1 in dom_classes else dom_classes.index("in_domain")
        in_domain_prob = float(dom_probs[in_idx])

        x_int = self.intent_vectorizer.transform([norm])
        int_probs = self.intent_classifier.predict_proba(x_int)[0]
        best_i = int(int_probs.argmax())
        pred_intent = str(self.intent_classifier.classes_[best_i])
        intent_prob = float(int_probs[best_i])

        # Threshold gate (purely ML-derived unless safety regex fired)
        is_in_domain = in_domain_prob >= self.domain_threshold
        return {
            "is_in_domain": is_in_domain,
            "domain_prob": round(in_domain_prob, 4),
            "intent": pred_intent if is_in_domain else "out_of_domain",
            "intent_prob": round(intent_prob, 4),
            "language": lang,
            "script": script,
            "normalized": norm,
            "safety_triggered": False,
        }

    def handle_message(
        self,
        *,
        text: str,
        session_id: str,
        history: list[dict[str, str]] | None = None,
        cart_items: list[dict[str, Any]] | None = None,
        flow_context: dict[str, Any] | None = None,
        catalog_override: dict[str, list[dict[str, Any]]] | None = None,
        authorized_order_override: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Full stateless request execution with isolated per-session state (zero privileged credentials)."""
        trimmed = (text or "").strip()
        if not trimmed or len(trimmed) > 500:
            return {"reply": "Your message must be between 1 and 500 characters.", "actions": [], "intent": "validation", "language": "en", "script": "latin"}

        catalog = catalog_override or get_live_catalog()
        live_menu = catalog.get("menu_items", [])
        categories = catalog.get("categories", [])
        highlights = catalog.get("highlights", [])
        cart_list = cart_items or []

        nlu = self.predict_nlu(trimmed)
        lang = nlu["language"]
        script = nlu["script"]

        # Strictly reject OOD without mutating session item focus or leaking context
        if not nlu["is_in_domain"] or nlu["intent"] == "out_of_domain":
            fallback = _pick_template(self.responses["strict_out_of_domain_fallback"], lang, script, 0)
            return {
                "reply": fallback,
                "actions": [],
                "intent": "out_of_domain",
                "confidence": nlu["domain_prob"],
                "language": lang,
                "script": script,
            }

        # Read isolated session context (fallback to current request's own history ONLY)
        sess_state = self.sessions.get(session_id)
        last_item_name = sess_state.get("last_mentioned_item") or _infer_last_item_from_history(history, live_menu)

        entities = match_menu_entities(
            trimmed,
            live_menu=live_menu,
            last_mentioned_item=last_item_name,
            cart_items=cart_list,
        )

        intent = nlu["intent"]
        intent_prob = nlu["intent_prob"]

        # Low-confidence clarification only when no explicit item/cart signal clarifies intent
        if intent_prob < self.intent_confidence_threshold and not entities["matched_items"] and not entities["ambiguous_groups"]:
            clarify = _pick_template(self.responses["low_confidence_clarification"], lang, script, 0).format(
                phone_local=SHOP_POLICY["phone_local"]
            )
            return {
                "reply": clarify,
                "actions": [],
                "intent": "clarification",
                "confidence": intent_prob,
                "language": lang,
                "script": script,
                "entities": {"matched": [], "quantities": entities["quantities"], "sizes": entities["sizes"]},
            }

        # If caller explicitly named items in a follow-up ("large wala add krdo") after disambiguation, keep add_to_cart flow consistent
        if intent == "add_to_cart" and not entities["matched_items"] and not entities["ambiguous_groups"] and entities["sizes"] and last_item_name:
            base = last_item_name.split(" - ")[0].lower().strip()
            family = [m for m in live_menu if m.get("is_available", True) and m["name"].split(" - ")[0].lower().strip() == base]
            sz_hits = [m for m in family if any(sz in m["name"].lower() for sz in entities["sizes"])]
            if sz_hits:
                qty = (entities["quantities"] or [1])[0]
                entities["matched_items"].append({"item": sz_hits[0], "qty": qty, "score": 96.0, "from_context": True})

        reply, actions, next_focus = self._build_reply_and_actions(
            intent=intent,
            lang=lang,
            script=script,
            trimmed=trimmed,
            entities=entities,
            live_menu=live_menu,
            categories=categories,
            highlights=highlights,
            cart_list=cart_list,
            last_item_name=last_item_name,
            authorized_order_override=authorized_order_override,
        )

        # Save strictly isolated per-session focus (never shared globally!)
        if next_focus:
            self.sessions.update(session_id, last_mentioned_item=next_focus)

        return {
            "reply": reply,
            "actions": actions,
            "intent": intent,
            "confidence": intent_prob,
            "domain_confidence": nlu["domain_prob"],
            "language": lang,
            "script": script,
            "entities": {
                "matched": [m["item"]["name"] for m in entities["matched_items"]],
                "quantities": entities["quantities"],
                "sizes": entities["sizes"],
            },
        }

    def _build_reply_and_actions(
        self,
        *,
        intent: str,
        lang: str,
        script: str,
        trimmed: str,
        entities: dict[str, Any],
        live_menu: list[dict[str, Any]],
        categories: list[dict[str, Any]],
        highlights: list[dict[str, Any]],
        cart_list: list[dict[str, Any]],
        last_item_name: str | None,
        authorized_order_override: dict[str, Any] | None,
    ) -> tuple[str, list[dict[str, Any]], str | None]:
        shop_status = get_shop_status()
        available = [m for m in live_menu if m.get("is_available", True)]
        norm = normalize_for_nlp(trimmed)
        actions: list[dict[str, Any]] = []
        next_focus: str | None = None
        intents_res = self.responses["intents"]

        if intent == "greeting":
            tmpl = _pick_template(intents_res["greeting"], lang, script, 0)
            return tmpl.format(shop_name=SHOP_POLICY["shop_name"], shop_status_label=shop_status["status_label"]), [], None

        if intent == "daily_small_talk":
            is_ack = any(k in norm for k in ("ok", "okay", "theek", "sahi", "cool", "awesome", "zabardast", "sorry", "maaf", "wait", "intezar", "sounds good"))
            idx = 1 if is_ack else 0
            tmpl = _pick_template(intents_res["daily_small_talk"], lang, script, idx)
            return tmpl.format(shop_name=SHOP_POLICY["shop_name"], shop_status_label=shop_status["status_label"]), [], None

        if intent == "goodbye_thanks":
            tmpl = _pick_template(intents_res["goodbye_thanks"], lang, script, 0)
            return tmpl.format(shop_name=SHOP_POLICY["shop_name"], phone_local=SHOP_POLICY["phone_local"]), [], None

        if intent == "shop_info_hours_location":
            tmpl = _pick_template(intents_res["shop_info_hours_location"], lang, script, 0)
            return tmpl.format(
                shop_name=SHOP_POLICY["shop_name"],
                branch_address=SHOP_POLICY["branch_address"],
                hours_display=SHOP_POLICY["hours_display"],
                shop_status_label=shop_status["status_label"],
                phone_local=SHOP_POLICY["phone_local"],
            ), [], None

        if intent == "delivery_policy":
            tmpl = _pick_template(intents_res["delivery_policy"], lang, script, 0)
            return tmpl.format(
                branch_address=SHOP_POLICY["branch_address"],
                free_radius_km=SHOP_POLICY["free_radius_km"],
                per_km_fee=SHOP_POLICY["per_km_fee"],
                max_km=SHOP_POLICY["max_km"],
                eta_text=SHOP_POLICY["eta_text"],
            ), [], None

        if intent == "payment_policy":
            auth_order = authorized_order_override
            order_pay_note = ""
            if auth_order and auth_order.get("payment_method") == "online_transfer":
                rev = auth_order.get("payment_review_status") or "pending"
                if rev == "approved" or auth_order.get("payment_verified_at"):
                    order_pay_note = "Your active order's online payment has been verified."
                elif rev == "rejected":
                    order_pay_note = "Your active order's online payment verification was rejected; please call 0301 4265785."
                else:
                    order_pay_note = "Your active order's online payment is currently pending manual verification by our admin team."
            elif "confirm" in norm or "verify" in norm or "hui" in norm or "تصدیق" in trimmed:
                order_pay_note = "To check a specific order's payment status, make sure your order tracking link/token is active in this browser, or call 0301 4265785."

            tmpl = _pick_template(intents_res["payment_policy"], lang, script, 0)
            return tmpl.format(
                payment_methods=SHOP_POLICY["payment_methods"],
                cod_threshold=SHOP_POLICY["cod_threshold"],
                cod_fee=SHOP_POLICY["cod_fee"],
                phone_local=SHOP_POLICY["phone_local"],
                payment_verification_note=SHOP_POLICY["payment_verification_note"],
                order_payment_status_note=order_pay_note,
            ).strip(), [], None

        if intent == "order_track_cancel_complaint":
            auth_order = authorized_order_override
            if auth_order:
                st = auth_order.get("status", "unknown")
                rider = f" Rider: {auth_order['rider_name']}." if auth_order.get("rider_name") else ""
                reason = f" Reason: {auth_order['cancel_reason']}." if auth_order.get("cancel_reason") else ""
                summary = f"Your active order status is currently '{st}'.{rider}{reason}"
            else:
                summary = "I can open your live Order Tracker, though I cannot inspect private order statuses unless your active tracking token is verified by our backend."
            actions.append({"type": "TRACK_ORDER"})
            tmpl = _pick_template(intents_res["order_track_cancel_complaint"], lang, script, 0)
            return tmpl.format(
                authorized_order_status_summary=summary,
                cancellation_policy=SHOP_POLICY["cancellation_policy"],
                phone_local=SHOP_POLICY["phone_local"],
            ), actions, None

        if intent == "menu_browse":
            cat_summary = ", ".join(c["name"] for c in categories) if categories else "Deals, Burgers, Shawarma, Pizza, Chicken, Sandwiches & Fries, Drinks"
            if not available:
                return f"Our live menu is currently refreshing — please visit /menu or call {SHOP_POLICY['phone_local']}.", [], None
            chosen_cat = None
            cat_keywords = {
                "cat_deals": ["deal", "deals", "combo", "combos", "pack", "ڈیل"],
                "cat_burgers": ["burger", "burgers", "zinger", "chapli", "برگر"],
                "cat_shawarma": ["shawarma", "paratha", "roll", "rolls", "شوارما", "پراٹھا"],
                "cat_pizza": ["pizza", "pizzas", "پیزا"],
                "cat_chicken": ["chicken", "wings", "nuggets", "hot shot", "چکن", "ونگز"],
                "cat_sandwiches_fries": ["sandwich", "sandwiches", "fries", "سینڈوچ", "فرائز"],
                "cat_drinks": ["drink", "drinks", "beverage", "beverages", "coke", "water", "مشروبات", "کولڈ ڈرنک"],
                "cat_specials": ["special", "specials", "pasta", "loaded", "سپیشل"],
            }
            for cid, kws in cat_keywords.items():
                if any(k in norm for k in kws):
                    chosen_cat = cid
                    break

            if chosen_cat:
                cat_obj = next((c for c in categories if c["id"] == chosen_cat), None)
                cat_items = [m for m in available if m.get("category_id") == chosen_cat]
                if not cat_items:
                    return f"Our {cat_obj['name'] if cat_obj else chosen_cat} menu is currently updating — please browse /menu or call {SHOP_POLICY['phone_local']}.", [], None
                list_str = _format_price_list(cat_items, limit=8)
                tmpl = _pick_template(intents_res["menu_browse"], lang, script, 1)
                reply = tmpl.format(
                    categories_summary=cat_summary,
                    category_name=cat_obj["name"] if cat_obj else chosen_cat,
                    items_list=list_str,
                )
                return reply, [], cat_items[0]["name"]

            sample_items = _format_price_list(available, limit=6)
            tmpl = _pick_template(intents_res["menu_browse"], lang, script, 0)
            return tmpl.format(categories_summary=cat_summary, items_list=sample_items), [], None

        if intent == "recommendation":
            if not available:
                return f"Our live menu is temporarily unavailable — please browse /menu or call {SHOP_POLICY['phone_local']}.", [], None
            budget_match = re.search(r"\b(\d{3,4})\b", norm)
            budget = int(budget_match.group(1)) if budget_match else None
            cands = available
            if budget:
                under = [m for m in available if float(m["price"]) <= budget]
                if under:
                    cands = sorted(under, key=lambda x: -float(x["price"]))
            elif "pizza" in norm:
                cands = [m for m in available if m.get("category_id") == "cat_pizza"]
            elif "burger" in norm or "برگر" in trimmed:
                cands = [m for m in available if "burger" in m["name"].lower()]
            elif "shawarma" in norm or "شوارما" in trimmed:
                cands = [m for m in available if "shawarma" in m["name"].lower() or "paratha" in m["name"].lower()]
            elif "deal" in norm or "combo" in norm or "family" in norm or "ڈیل" in trimmed:
                cands = [m for m in available if m.get("category_id") == "cat_deals"]
            else:
                featured = [m for m in available if any(k in m["name"].lower() for k in ("zinger burger", "amir's sp burger", "deal 1", "deal 5", "plater shawarma", "loaded fries"))]
                cands = featured or available

            sugg_list = _format_price_list(cands, limit=4) or _format_price_list(available, limit=4)
            budget_note = f"(under PKR {budget}) " if budget else ""
            tmpl = _pick_template(intents_res["recommendation"], lang, script, 0)
            first_focus = cands[0]["name"] if cands else None
            return tmpl.format(suggestions_list=sugg_list, budget_note=budget_note), [], first_focus

        if intent == "item_price_inquiry":
            if entities["ambiguous_groups"]:
                grp = entities["ambiguous_groups"][0]
                opts = _format_price_list(grp["candidates"], limit=6)
                tmpl = _pick_template(intents_res["item_price_inquiry"], lang, script, 1)
                return tmpl.format(item_group_name=grp["query"], options_with_prices=opts), [], grp["query"]
            if entities["matched_items"]:
                it = entities["matched_items"][0]["item"]
                desc = f" ({it['description']})" if it.get("description") else ""
                tmpl = _pick_template(intents_res["item_price_inquiry"], lang, script, 0)
                return tmpl.format(
                    item_name=it["name"],
                    price=int(round(float(it["price"]))),
                    item_description_note=desc,
                ), [], it["name"]
            return (
                "Which item's price would you like me to check? Tell me the dish name (for example Zinger Burger, Deal 5, or Chicken Shawarma - Large) and I'll share the live price.",
                [],
                None,
            )

        if intent == "availability_check":
            if entities["matched_items"]:
                it = entities["matched_items"][0]["item"]
                tmpl = _pick_template(intents_res["availability_check"], lang, script, 0)
                return tmpl.format(
                    item_name=it["name"],
                    price=int(round(float(it["price"]))),
                    hours_display=SHOP_POLICY["hours_display"],
                    shop_status_label=shop_status["status_label"],
                ), [], it["name"]
            if entities["ambiguous_groups"]:
                grp = entities["ambiguous_groups"][0]
                opts = _format_price_list(grp["candidates"], limit=6)
                return f"Yes, {grp['query']} options currently on our menu: {opts}. Ordering is active daily {SHOP_POLICY['hours_display']} PKT ({shop_status['status_label']}).", [], grp["query"]
            if any(k in norm for k in ("open", "closed", "khuli", "band", "order", "khula", "بند", "کھلا")):
                return f"Our store ordering status right now: {shop_status['status_label']}. Standard hours are {SHOP_POLICY['hours_display']} PKT.", [], None
            return f"We couldn't find that item on our current live menu. Everything currently available is listed on /menu ({shop_status['status_label']}). You can also call {SHOP_POLICY['phone_local']}.", [], None

        if intent == "view_cart":
            if not cart_list:
                tmpl = _pick_template(intents_res["view_cart"], lang, script, 1)
                return tmpl, [{"type": "SHOW_CART"}], None
            summary = ", ".join(
                f"{c.get('quantity') or c.get('qty') or 1}x {c.get('name', 'Item')}" for c in cart_list
            )
            subtotal = sum(int(c.get("price", 0) or 0) * int(c.get("quantity") or c.get("qty") or 1) for c in cart_list)
            tmpl = _pick_template(intents_res["view_cart"], lang, script, 0)
            return tmpl.format(cart_summary=summary, subtotal=subtotal), [{"type": "SHOW_CART"}], None

        if intent == "clear_cart":
            if not cart_list:
                tmpl = _pick_template(intents_res["clear_cart"], lang, script, 1)
                return tmpl, [], None
            tmpl = _pick_template(intents_res["clear_cart"], lang, script, 0)
            return tmpl, [{"type": "CLEAR_CART"}], None

        if intent == "checkout_proceed":
            if not shop_status["open"]:
                tmpl = _pick_template(intents_res["checkout_proceed"], lang, script, 1)
                return tmpl.format(hours_display=SHOP_POLICY["hours_display"]), [], None
            tmpl = _pick_template(intents_res["checkout_proceed"], lang, script, 0)
            return tmpl.format(hours_display=SHOP_POLICY["hours_display"]), [{"type": "GO_STEP", "step": 2}], None

        if intent == "add_to_cart":
            if entities["ambiguous_groups"] and not entities["matched_items"]:
                grp = entities["ambiguous_groups"][0]
                opts = _format_price_list(grp["candidates"], limit=6)
                tmpl = _pick_template(intents_res["add_to_cart"], lang, script, 1)
                return tmpl.format(disambiguation_list=opts), [], grp["query"]

            if not entities["matched_items"]:
                return "Which exact dish or deal would you like to add to your cart? For example: '1 Zinger Burger' or 'Deal 5'.", [], None

            proposed_parts: list[str] = []
            for m in entities["matched_items"][:5]:
                it = m["item"]
                qty = m["qty"]
                actions.append({
                    "type": "PROPOSE_ADD",
                    "menu_item_id": it["id"],
                    "name": it["name"],
                    "price": it["price"],
                    "image_url": it.get("image_url") or "/placeholder.webp",
                    "category_id": it.get("category_id"),
                    "availableVariants": it.get("variants") if isinstance(it.get("variants"), list) else [],
                    "variants": [],
                    "qty": min(max(1, int(qty)), 20),
                    "hasVariants": _is_deal_or_has_variants(it),
                })
                proposed_parts.append(f"{qty}x {it['name']} (PKR {int(round(float(it['price'])))})")
                next_focus = it["name"]

            if entities["ambiguous_groups"]:
                grp = entities["ambiguous_groups"][0]
                extra_msg = f" For {grp['query']}, please tell me which exact option you prefer: {_format_price_list(grp['candidates'], limit=4)}."
            else:
                extra_msg = ""

            tmpl = _pick_template(intents_res["add_to_cart"], lang, script, 0)
            return tmpl.format(proposed_summary=", ".join(proposed_parts)) + extra_msg, actions, next_focus

        if intent == "update_cart_qty":
            if not cart_list:
                if entities["matched_items"]:
                    it = entities["matched_items"][0]["item"]
                    qty = entities["matched_items"][0]["qty"]
                    actions.append({
                        "type": "PROPOSE_ADD",
                        "menu_item_id": it["id"],
                        "name": it["name"],
                        "price": it["price"],
                        "image_url": it.get("image_url") or "/placeholder.webp",
                        "category_id": it.get("category_id"),
                        "availableVariants": it.get("variants") if isinstance(it.get("variants"), list) else [],
                        "variants": [],
                        "qty": min(max(1, int(qty)), 20),
                        "hasVariants": _is_deal_or_has_variants(it),
                    })
                    return f"That item isn't in your cart yet — tap Confirm below to add {qty}x {it['name']}.", actions, it["name"]
                return "Your cart is currently empty. Tell me which item you'd like to add first!", [], None

            target_cart_entry = self._resolve_cart_target(entities, cart_list, last_item_name)
            if not target_cart_entry:
                opts = ", ".join(c.get("name", "Item") for c in cart_list)
                return f"Which item in your cart should I update? Currently in cart: {opts}.", [], None

            cur_qty = int(target_cart_entry.get("quantity") or target_cart_entry.get("qty") or 1)
            if entities["delta"] != 0:
                new_qty = min(20, max(1, cur_qty + entities["delta"]))
            elif "double" in norm:
                new_qty = min(20, cur_qty * 2)
            elif entities["quantities"]:
                new_qty = min(20, max(1, entities["quantities"][-1]))
            else:
                new_qty = min(20, cur_qty + 1)

            actions.append({
                "type": "SET_QTY",
                "menu_item_id": target_cart_entry.get("menu_item_id"),
                "name": target_cart_entry.get("name"),
                "qty": new_qty,
                "variants": [{"name": v, "price": 0} if isinstance(v, str) else v for v in (target_cart_entry.get("variants") or [])],
            })
            tmpl = _pick_template(intents_res["update_cart_qty"], lang, script, 0)
            return tmpl.format(target_name=target_cart_entry.get("name"), qty=new_qty), actions, target_cart_entry.get("name")

        if intent == "remove_from_cart":
            if not cart_list:
                return "Your cart is already empty.", [], None
            target_cart_entry = self._resolve_cart_target(entities, cart_list, last_item_name)
            if not target_cart_entry:
                opts = ", ".join(c.get("name", "Item") for c in cart_list)
                return f"Which item would you like to remove from your cart? Current items: {opts}.", [], None
            actions.append({
                "type": "REMOVE_ITEM",
                "menu_item_id": target_cart_entry.get("menu_item_id"),
                "name": target_cart_entry.get("name"),
                "variants": [{"name": v, "price": 0} if isinstance(v, str) else v for v in (target_cart_entry.get("variants") or [])],
            })
            tmpl = _pick_template(intents_res["remove_from_cart"], lang, script, 0)
            return tmpl.format(target_name=target_cart_entry.get("name")), actions, None

        return _pick_template(self.responses["low_confidence_clarification"], lang, script, 0).format(phone_local=SHOP_POLICY["phone_local"]), [], None

    def _resolve_cart_target(
        self,
        entities: dict[str, Any],
        cart_list: list[dict[str, Any]],
        last_item_name: str | None,
    ) -> dict[str, Any] | None:
        if entities["matched_items"]:
            want = entities["matched_items"][0]["item"]
            hit = next((c for c in cart_list if c.get("menu_item_id") == want["id"] or want["name"].lower() in str(c.get("name", "")).lower()), None)
            if hit:
                return hit
        pos = entities.get("positional")
        if pos is not None and -len(cart_list) <= pos < len(cart_list):
            return cart_list[pos]
        if last_item_name:
            hit = next((c for c in cart_list if last_item_name.lower() in str(c.get("name", "")).lower()), None)
            if hit:
                return hit
        if len(cart_list) == 1:
            return cart_list[0]
        if entities.get("has_anaphora") or entities.get("delta", 0) != 0:
            return cart_list[-1]
        return None
