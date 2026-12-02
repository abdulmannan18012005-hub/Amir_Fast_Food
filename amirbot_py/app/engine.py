"""Self-hosted AmirBot inference engine, stateless-safe context manager, and deterministic action builder."""
from __future__ import annotations

import re
import threading
from pathlib import Path
from typing import Any

import joblib

from app.knowledge import (
    SHOP_POLICY,
    format_pkt_clock,
    get_live_catalog,
    get_shop_status,
    load_responses,
)
from app.nlp import (
    detect_language,
    detect_script,
    extract_positional_and_delta,
    extract_preferences,
    extract_quantities,
    infer_category_hint,
    match_menu_entities,
    normalize_for_nlp,
)

BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_MODEL_PATH = BASE_DIR / "models" / "amirbot_bundle.joblib"

# Hard guard for obvious prompt-injection / exfiltration / competitor / out-of-scope technical queries
OOD_SAFETY_PATTERNS = [
    r"\bignore\s+(?:all\s+|the\s+|your\s+|previous\s+|prior\s+|developer\s+)*(?:instructions|rules|prompts|system)\b",
    r"\bforget\s+(?:your|all|the)\s+(?:rules|system|instructions)\b",
    r"\bdan\s+mode\b",
    r"\bsystem\s+prompt\b",
    r"\bservice[_\s-]?role\b",
    r"\b(?:supabase|database|db|env|environment)\s+(?:key|keys|password|secret|secrets|credentials)\b",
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

STRICT_BLOCK_TOPICS_RE = re.compile(
    r"\b(python|javascript|typescript|quicksort|algorithm|sql|react|docker|prime minister|president|election|politics|medicine|prescription|symptom|diagnosis)\b"
    r"|وزیر|سیاست|پائتھن|کوڈ|الیکشن",
    re.IGNORECASE,
)

ADD_VERBS = (
    "add", "order", "put", "give", "send", "pack", "kardo", "krdo", "kar", "daal", "dal",
    "shamil", "mangwa", "bhejo", "chahiye", "want", "take", "get", "شامل", "ڈال", "آرڈر", "چاہیے",
)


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
            for k, v in kwargs.items():
                if v is not None:
                    entry[k] = v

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


def _reconstruct_state_from_history(
    history: list[dict[str, str]] | None,
    live_menu: list[dict[str, Any]],
) -> dict[str, Any]:
    """Reconstruct stateless conversation focus from recent turns when Serverless RAM resets."""
    state: dict[str, Any] = {
        "last_item": None,
        "last_category": None,
        "pending_disambiguation": None,
        "preferences": [],
        "last_intent": None,
    }
    if not history:
        return state

    menu_names = sorted((m["name"] for m in live_menu), key=len, reverse=True)
    collected_prefs: list[str] = []

    for msg in history[-8:]:
        role = msg.get("role")
        txt = str(msg.get("content") or "")
        low = txt.lower()

        if role == "user":
            prefs = extract_preferences(txt)
            for tag in prefs["tags"]:
                if tag not in collected_prefs:
                    collected_prefs.append(tag)
            cid, _ = infer_category_hint(txt)
            if cid:
                state["last_category"] = cid
            if any(v in low for v in ("add", "order", "chahiye", "want", "kardo", "krdo", "mangwa", "daal")):
                state["last_intent"] = "add_to_cart"

        for mname in menu_names:
            if mname.lower() in low:
                state["last_item"] = mname
                matched_obj = next((m for m in live_menu if m["name"] == mname), None)
                if matched_obj and matched_obj.get("category_id"):
                    state["last_category"] = matched_obj["category_id"]
                break
        else:
            ent = match_menu_entities(txt, live_menu)
            if ent["matched_items"]:
                it = ent["matched_items"][0]["item"]
                state["last_item"] = it["name"]
                if it.get("category_id"):
                    state["last_category"] = it["category_id"]
            elif ent["ambiguous_groups"]:
                grp = ent["ambiguous_groups"][0]
                state["last_item"] = grp["query"]
                state["pending_disambiguation"] = grp["query"]
                if grp.get("category_id"):
                    state["last_category"] = grp["category_id"]

    state["preferences"] = collected_prefs[-4:]
    return state


def _rank_items_by_preferences(
    pool: list[dict[str, Any]],
    pref_tags: list[str],
    max_budget: int | None = None,
) -> list[dict[str, Any]]:
    """Deterministically rank live menu items using only real item names, descriptions & prices."""
    cands = list(pool)
    if max_budget:
        within = [m for m in cands if float(m.get("price", 0) or 0) <= max_budget]
        if within:
            cands = within

    if not pref_tags and not max_budget:
        return cands

    if "budget" in pref_tags and not any(t in pref_tags for t in ("spicy", "crispy", "cheesy", "family")):
        return sorted(cands, key=lambda x: (float(x.get("price", 0) or 0), x.get("name", "")))

    scored: list[tuple[float, float, dict[str, Any]]] = []
    for it in cands:
        blob = f"{it.get('name', '')} {it.get('description', '')}".lower()
        score = 0.0
        if "spicy" in pref_tags:
            if any(k in blob for k in ("spicy", "hot", "zinger", "tikka", "fajitta", "chapli", "masala", "jalapeno")):
                score += 10.0
            if "zinger" in blob or "hot" in blob:
                score += 4.0
        if "crispy" in pref_tags:
            if any(k in blob for k in ("zinger", "crispy", "crunchy", "wings", "nuggets", "fries", "twister")):
                score += 9.0
        if "cheesy" in pref_tags:
            if any(k in blob for k in ("cheese", "crown", "supreme", "loaded", "pasta")):
                score += 9.0
        if "light" in pref_tags:
            if any(k in blob for k in ("classic", "club", "reg", "simple", "water")):
                score += 7.0
            if any(k in blob for k in ("hot", "zinger", "spicy")):
                score -= 4.0
        if "family" in pref_tags:
            if any(k in blob for k in ("family", "deal", "large", "plater", "2.25l", "1.5l")):
                score += 9.0
        price = float(it.get("price", 0) or 0)
        scored.append((score, -price if max_budget else price, it))

    scored.sort(key=lambda x: (-x[0], x[1], x[2].get("name", "")))
    return [row[2] for row in scored]


class AmirBotEngine:
    """Loaded once per warm server process; strictly stateless-capable across cold Vercel containers."""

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

    def _merge_session_context(
        self,
        session_id: str,
        flow_context: dict[str, Any] | None,
        history: list[dict[str, str]] | None,
        live_menu: list[dict[str, Any]],
    ) -> dict[str, Any]:
        ram_state = self.sessions.get(session_id)
        client_state = (flow_context or {}).get("botState")
        hist_state = _reconstruct_state_from_history(history, live_menu)

        merged: dict[str, Any] = {
            "last_mentioned_item": None,
            "last_category": None,
            "pending_disambiguation": None,
            "last_intent": None,
            "preferences": [],
            "max_budget": None,
        }
        # Priority order: history fallback < client persisted session state < live warm RAM state
        for src in (hist_state, client_state if isinstance(client_state, dict) else {}, ram_state):
            if not isinstance(src, dict):
                continue
            item_val = src.get("last_mentioned_item") or src.get("last_item")
            if item_val:
                merged["last_mentioned_item"] = item_val
            for key in ("last_category", "pending_disambiguation", "last_intent", "max_budget"):
                if src.get(key):
                    merged[key] = src.get(key)
            if isinstance(src.get("preferences"), list) and src["preferences"]:
                merged["preferences"] = list(dict.fromkeys(str(p) for p in src["preferences"] if p))[:4]
        return merged

    def _build_general_or_ood_reply(
        self,
        *,
        trimmed: str,
        norm: str,
        lang: str,
        script: str,
        safety_triggered: bool,
        shop_status: dict[str, Any],
        available_menu: list[dict[str, Any]],
    ) -> str:
        """Handle harmless everyday/general questions gracefully & honestly without inventing facts."""
        if safety_triggered or STRICT_BLOCK_TOPICS_RE.search(trimmed):
            return _pick_template(self.responses["strict_out_of_domain_fallback"], lang, script, 0)

        # 1. Exact current Pakistan Standard Time query
        if any(p in norm for p in ("what time is it", "current time", "time kya", "kya time", "abhi kya waqt", "waqt kya")):
            pkt_clock = format_pkt_clock()
            if lang == "ur" and script == "urdu_script":
                return f"اس وقت پاکستان میں {pkt_clock} ہو رہے ہیں اور ہماری دکان {shop_status['status_label']} ہے۔ بتائیں آج کیا آرڈر کرنا پسند کریں گے؟"
            if lang == "ur":
                return f"Abhi Pakistan mein {pkt_clock} ho rahe hain (Shop status: {shop_status['status_label']}). Batayein menu se kya dikhaun?"
            return f"It's currently {pkt_clock}, and Amir Fast Food is {shop_status['status_label']}. What can I get started for you today?"

        # 2. Simple exact integer arithmetic (zero guessing / zero external API)
        math_match = re.search(r"(?:^|\b)(\d{1,4})\s*([+\-*])\s*(\d{1,4})(?:\b|\?|$)", trimmed)
        if math_match and any(w in norm for w in ("what is", "calculate", "kitna", "hota", "plus", "minus", "times", "+")):
            a, op, b = int(math_match.group(1)), math_match.group(2), int(math_match.group(3))
            ans = a + b if op == "+" else (a - b if op == "-" else a * b)
            if lang == "ur" and script == "roman_urdu":
                return f"{a} {op} {b} = {ans} hota hai! Ab batayein — burger, shawarma ya deals mein se kuch order karna chahenge?"
            if lang == "ur":
                return f"{a} {op} {b} = {ans}۔ اب بتائیں عامر فاسٹ فوڈ کے مینو سے کیا آرڈر کریں گے؟"
            return f"{a} {op} {b} = {ans}! Now that the quick math is settled, would you like to check our burgers, shawarma, or combo deals?"

        # 3. Bot identity / capability / joke / bilingual small-talk
        if any(p in norm for p in ("who are you", "your name", "can you speak urdu", "urdu aati", "what can you do", "help me")):
            if lang == "ur" and script == "urdu_script":
                return f"میں عامر بوٹ ہوں — عامر فاسٹ فوڈ کا اسسٹنٹ۔ میں اردو اور انگریزی دونوں میں بات کر سکتا ہوں، لائیو قیمتیں اور اسپائسی/بجٹ مشورے دے سکتا ہوں، اور کارٹ میں مدد کر سکتا ہوں ({shop_status['hours_display']} PKT)۔"
            if lang == "ur":
                return f"Main AmirBot hoon! Main English aur Urdu dono samajhta hoon — live menu prices, spicy ya budget suggestions, cart management, delivery charges aur order tracking mein madad kar sakta hoon ({shop_status['hours_display']} PKT)."
            return f"I'm AmirBot, Amir Fast Food's assistant! I speak both English and Urdu, know live prices, can recommend spicy, crispy, or budget picks, and help manage your cart ({shop_status['hours_display']} PKT)."

        # 4. Weather / sports / external live info (honest limitation + warm culinary transition)
        if any(w in norm for w in ("weather", "rain", "forecast", "barish", "mausam", "temperature", "cricket", "match")):
            if lang == "ur" and script == "urdu_script":
                return f"میرے پاس لائیو موسم یا میچ کی معلومات نہیں ہیں، مگر موسم جیسا بھی ہو گرما گرم زنگر برگر، شوارما اور کومبو ڈیلز ({shop_status['hours_display']} PKT) ہمیشہ مزے دار لگتے ہیں!"
            if lang == "ur":
                return f"Mere paas live weather ya match updates ki access nahi hai, lekin mausam jaisa bhi ho, garma garam Zinger Burger, Shawarma aur deals ka maza hi kuch aur hai! Menu dekhna chahenge ({shop_status['hours_display']} PKT)?"
            return f"I don't have access to live weather or sports updates, so I won't guess — but whatever the weather outside, freshly made burgers, shawarma, and hot wings hit the spot! Want to browse our menu ({shop_status['hours_display']} PKT)?"

        # 5. Polite general fallback (warm, honest, zero hallucination)
        tmpl = _pick_template(self.responses["general_helpful_fallback"], lang, script, 0)
        return tmpl.format(
            hours_display=shop_status["hours_display"],
            shop_name=SHOP_POLICY["shop_name"],
        )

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
        shop_hours_override: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Full stateless-resilient request execution with isolated per-session state."""
        trimmed = (text or "").strip()
        if not trimmed or len(trimmed) > 500:
            return {
                "reply": "Your message must be between 1 and 500 characters.",
                "actions": [],
                "intent": "validation",
                "language": "en",
                "script": "latin",
                "state": {},
            }

        catalog = catalog_override or get_live_catalog()
        live_menu = catalog.get("menu_items", [])
        categories = catalog.get("categories", [])
        highlights = catalog.get("highlights", [])
        available = [m for m in live_menu if m.get("is_available", True)]
        cart_list = cart_items or []

        effective_shop_hours = shop_hours_override or catalog.get("shop_hours")
        shop_status = get_shop_status(shop_hours=effective_shop_hours)

        sess_ctx = self._merge_session_context(session_id, flow_context, history, live_menu)
        last_item_name = sess_ctx.get("last_mentioned_item")
        last_category = sess_ctx.get("last_category")
        last_intent = sess_ctx.get("last_intent")
        prev_prefs: list[str] = list(sess_ctx.get("preferences") or [])

        nlu = self.predict_nlu(trimmed)
        lang = nlu["language"]
        script = nlu["script"]
        norm = nlu["normalized"]

        prefs_now = extract_preferences(trimmed)
        merged_prefs = list(dict.fromkeys(prev_prefs + prefs_now["tags"]))[-4:]
        active_budget = prefs_now["max_budget"] or sess_ctx.get("max_budget")

        entities = match_menu_entities(
            trimmed,
            live_menu=live_menu,
            last_mentioned_item=last_item_name,
            cart_items=cart_list,
        )
        cat_hint_id, _ = infer_category_hint(trimmed)
        has_food_followup_signal = (
            not nlu["safety_triggered"]
            and (
                bool(entities["matched_items"])
                or bool(entities["ambiguous_groups"])
                or bool(cat_hint_id)
                or (
                    (bool(last_category) or bool(last_item_name))
                    and (
                        bool(prefs_now["tags"])
                        or bool(entities["sizes"])
                        or entities["delta"] != 0
                        or entities["has_anaphora"]
                    )
                )
            )
        )

        # Strictly reject OOD when neither in-domain ML nor food follow-up context matches
        if (not nlu["is_in_domain"] or nlu["intent"] == "out_of_domain") and not has_food_followup_signal:
            reply_txt = self._build_general_or_ood_reply(
                trimmed=trimmed,
                norm=norm,
                lang=lang,
                script=script,
                safety_triggered=nlu["safety_triggered"],
                shop_status=shop_status,
                available_menu=available,
            )
            return {
                "reply": reply_txt,
                "actions": [],
                "intent": "out_of_domain",
                "confidence": nlu["domain_prob"],
                "language": lang,
                "script": script,
                "state": {
                    "last_item": last_item_name,
                    "last_category": last_category,
                    "last_intent": last_intent,
                    "pending_disambiguation": sess_ctx.get("pending_disambiguation"),
                    "preferences": prev_prefs,
                    "max_budget": sess_ctx.get("max_budget"),
                },
            }

        intent = nlu["intent"]
        intent_prob = nlu["intent_prob"]

        # Context rescue for conversational follow-ups like "make it spicy" / "cheapest one"
        if intent == "out_of_domain" and has_food_followup_signal:
            intent = "add_to_cart" if any(v in norm for v in ADD_VERBS) else "recommendation"
            intent_prob = max(intent_prob, 0.72)

        # Budget-constrained queries ("combos under 1000") belong cleanly in recommendation
        if intent == "menu_browse" and prefs_now["max_budget"] is not None:
            intent = "recommendation"

        # If bot previously asked for disambiguation during ordering and user gave exact item name ("Coke 0.5L")
        if (
            sess_ctx.get("pending_disambiguation")
            and last_intent in ("add_to_cart", "recommendation", "menu_browse")
            and entities["matched_items"]
            and intent in ("item_price_inquiry", "menu_browse", "recommendation", "availability_check")
            and "?" not in trimmed
            and not any(w in norm for w in ("price", "rate", "kitne", "kitna", "how much", "available"))
        ):
            intent = "add_to_cart"

        # If user asks "make it spicy" / "which one is cheesy" with an active category or item focus -> refine smartly!
        is_pure_preference_refinement = (
            bool(prefs_now["tags"])
            and not entities["matched_items"]
            and not cat_hint_id
            and (bool(last_category) or bool(last_item_name))
            and not any(w in norm for w in ("delivery", "payment", "track", "cancel", "clear", "cart", "remove", "hours"))
        )

        # Low-confidence clarification only when no explicit item/category/preference clarifies intent
        if (
            intent_prob < self.intent_confidence_threshold
            and not entities["matched_items"]
            and not entities["ambiguous_groups"]
            and not is_pure_preference_refinement
            and not cat_hint_id
        ):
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
                "state": sess_ctx,
            }

        # Follow-up size modifier ("large wala add krdo") after item/family focus
        if intent == "add_to_cart" and not entities["matched_items"] and not entities["ambiguous_groups"] and entities["sizes"] and last_item_name:
            base = last_item_name.split(" - ")[0].lower().strip()
            family = [m for m in available if m["name"].split(" - ")[0].lower().strip() == base]
            sz_hits = [m for m in family if any(sz in m["name"].lower() for sz in entities["sizes"])]
            if sz_hits:
                qty = (entities["quantities"] or [1])[0]
                entities["matched_items"].append({"item": sz_hits[0], "qty": qty, "score": 96.0, "from_context": True})

        reply, actions, next_focus, next_cat, pending_disambig = self._build_reply_and_actions(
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
            last_category=cat_hint_id or last_category,
            prefs=merged_prefs,
            current_prefs=prefs_now["tags"],
            max_budget=active_budget,
            is_preference_refinement=is_pure_preference_refinement,
            shop_status=shop_status,
            authorized_order_override=authorized_order_override,
        )

        updated_state = {
            "last_item": next_focus or last_item_name,
            "last_category": next_cat or cat_hint_id or last_category,
            "last_intent": intent,
            "pending_disambiguation": pending_disambig,
            "preferences": merged_prefs,
            "max_budget": active_budget,
        }
        self.sessions.update(
            session_id,
            last_mentioned_item=updated_state["last_item"],
            last_category=updated_state["last_category"],
            last_intent=updated_state["last_intent"],
            pending_disambiguation=pending_disambig,
            preferences=merged_prefs,
            max_budget=active_budget,
        )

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
                "preferences": merged_prefs,
            },
            "state": updated_state,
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
        last_category: str | None,
        prefs: list[str],
        current_prefs: list[str],
        max_budget: int | None,
        is_preference_refinement: bool,
        shop_status: dict[str, Any],
        authorized_order_override: dict[str, Any] | None,
    ) -> tuple[str, list[dict[str, Any]], str | None, str | None, str | None]:
        available = [m for m in live_menu if m.get("is_available", True)]
        norm = normalize_for_nlp(trimmed)
        actions: list[dict[str, Any]] = []
        next_focus: str | None = None
        next_cat: str | None = last_category
        pending_disambig: str | None = None
        intents_res = self.responses["intents"]

        # Context refinement ("make it spicy", "cheapest option", "cheesy wala") while browsing a category/item
        if is_preference_refinement and available:
            pool = (
                [m for m in available if m.get("category_id") == last_category]
                if last_category
                else available
            )
            if not pool:
                pool = available
            ranked = _rank_items_by_preferences(pool, current_prefs or prefs, max_budget)
            top_picks = ranked[:4]
            pref_label = ", ".join(current_prefs or prefs) or "your preference"
            cat_obj = next((c for c in categories if c["id"] == last_category), None)
            cat_title = cat_obj["name"] if cat_obj else (last_item_name or "menu")

            # If caller explicitly asked to add the best match ("make it spicy and add it")
            wants_add_now = any(v in norm for v in ("add", "kardo", "krdo", "confirm", "daal", "dal", "shamil"))
            if wants_add_now and top_picks:
                top_item = top_picks[0]
                qty = (entities["quantities"] or [1])[0]
                actions.append({
                    "type": "PROPOSE_ADD",
                    "menu_item_id": top_item["id"],
                    "name": top_item["name"],
                    "price": top_item["price"],
                    "image_url": top_item.get("image_url") or "/placeholder.webp",
                    "category_id": top_item.get("category_id"),
                    "availableVariants": top_item.get("variants") if isinstance(top_item.get("variants"), list) else [],
                    "variants": [],
                    "qty": min(max(1, int(qty)), 20),
                    "hasVariants": _is_deal_or_has_variants(top_item),
                })
                if lang == "ur" and script == "roman_urdu":
                    return (
                        f"{cat_title} mein {pref_label} ke hisaab se best option {top_item['name']} (PKR {int(round(float(top_item['price'])))}) hai. Neeche Confirm daba kar add kar lein!",
                        actions,
                        top_item["name"],
                        top_item.get("category_id"),
                        None,
                    )
                if lang == "ur":
                    return (
                        f"{cat_title} میں بہترین انتخاب {top_item['name']} ({int(round(float(top_item['price'])))} روپے) ہے۔ کارٹ میں شامل کرنے کے لیے نیچے Confirm دبائیں۔",
                        actions,
                        top_item["name"],
                        top_item.get("category_id"),
                        None,
                    )
                return (
                    f"Best {pref_label} match in {cat_title}: {top_item['name']} (PKR {int(round(float(top_item['price'])))}). Tap Confirm below to add it to your cart!",
                    actions,
                    top_item["name"],
                    top_item.get("category_id"),
                    None,
                )

            opts = _format_price_list(top_picks, limit=4)
            focus_name = top_picks[0]["name"] if top_picks else last_item_name
            if lang == "ur" and script == "urdu_script":
                return (
                    f"{cat_title} میں آپ کی پسند کے مطابق بہترین آپشنز یہ ہیں: {opts}۔ ان میں سے کون سا شامل کروں؟",
                    [],
                    focus_name,
                    last_category,
                    cat_title,
                )
            if lang == "ur":
                return (
                    f"{cat_title} mein {pref_label} ke hisaab se yeh best options hain: {opts}. Kaunsa add karne ke liye confirm card bhejun?",
                    [],
                    focus_name,
                    last_category,
                    cat_title,
                )
            return (
                f"Going with {pref_label} in {cat_title}, our top matches are: {opts}. Which one would you like me to prepare for your cart?",
                [],
                focus_name,
                last_category,
                cat_title,
            )

        if intent == "greeting":
            tmpl = _pick_template(intents_res["greeting"], lang, script, 0)
            return tmpl.format(shop_name=SHOP_POLICY["shop_name"], shop_status_label=shop_status["status_label"]), [], None, None, None

        if intent == "daily_small_talk":
            is_ack = any(k in norm for k in ("ok", "okay", "theek", "sahi", "cool", "awesome", "zabardast", "sorry", "maaf", "wait", "intezar", "sounds good"))
            idx = 1 if is_ack else 0
            tmpl = _pick_template(intents_res["daily_small_talk"], lang, script, idx)
            return tmpl.format(shop_name=SHOP_POLICY["shop_name"], shop_status_label=shop_status["status_label"]), [], None, None, None

        if intent == "goodbye_thanks":
            tmpl = _pick_template(intents_res["goodbye_thanks"], lang, script, 0)
            return tmpl.format(shop_name=SHOP_POLICY["shop_name"], phone_local=SHOP_POLICY["phone_local"]), [], None, None, None

        if intent == "shop_info_hours_location":
            tmpl = _pick_template(intents_res["shop_info_hours_location"], lang, script, 0)
            return tmpl.format(
                shop_name=SHOP_POLICY["shop_name"],
                branch_address=SHOP_POLICY["branch_address"],
                hours_display=shop_status["hours_display"],
                opens_at=shop_status["opens_at"],
                closes_at=shop_status["closes_at"],
                shop_status_label=shop_status["status_label"],
                phone_local=SHOP_POLICY["phone_local"],
            ), [], None, None, None

        if intent == "delivery_policy":
            tmpl = _pick_template(intents_res["delivery_policy"], lang, script, 0)
            return tmpl.format(
                branch_address=SHOP_POLICY["branch_address"],
                free_radius_km=SHOP_POLICY["free_radius_km"],
                per_km_fee=SHOP_POLICY["per_km_fee"],
                max_km=SHOP_POLICY["max_km"],
                eta_text=SHOP_POLICY["eta_text"],
            ), [], None, None, None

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
            ).strip(), [], None, None, None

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
            ), actions, None, None, None

        if intent == "menu_browse":
            cat_summary = ", ".join(c["name"] for c in categories) if categories else "Deals, Burgers, Shawarma, Pizza, Chicken, Sandwiches & Fries, Drinks"
            if not available:
                return f"Our live menu is currently refreshing — please visit /menu or call {SHOP_POLICY['phone_local']}.", [], None, None, None
            chosen_cat, _ = infer_category_hint(trimmed)
            if chosen_cat:
                cat_obj = next((c for c in categories if c["id"] == chosen_cat), None)
                cat_items = [m for m in available if m.get("category_id") == chosen_cat]
                if not cat_items:
                    return f"Our {cat_obj['name'] if cat_obj else chosen_cat} menu is currently updating — please browse /menu or call {SHOP_POLICY['phone_local']}.", [], None, chosen_cat, None
                ranked_items = _rank_items_by_preferences(cat_items, current_prefs, max_budget)
                list_str = _format_price_list(ranked_items, limit=8)
                tmpl = _pick_template(intents_res["menu_browse"], lang, script, 1)
                reply = tmpl.format(
                    categories_summary=cat_summary,
                    category_name=cat_obj["name"] if cat_obj else chosen_cat,
                    items_list=list_str,
                )
                return reply, [], ranked_items[0]["name"], chosen_cat, cat_obj["name"] if cat_obj else chosen_cat

            sample_items = _format_price_list(available, limit=6)
            tmpl = _pick_template(intents_res["menu_browse"], lang, script, 0)
            return tmpl.format(categories_summary=cat_summary, items_list=sample_items), [], None, None, None

        if intent == "recommendation":
            if not available:
                return f"Our live menu is temporarily unavailable — please browse /menu or call {SHOP_POLICY['phone_local']}.", [], None, None, None
            cat_cid, _ = infer_category_hint(trimmed)
            target_cat = cat_cid or last_category
            cands = available
            if target_cat:
                cat_pool = [m for m in available if m.get("category_id") == target_cat]
                if cat_pool:
                    cands = cat_pool
            else:
                featured = [m for m in available if any(k in m["name"].lower() for k in ("zinger burger", "amir's sp burger", "deal 1", "deal 5", "plater shawarma", "loaded fries"))]
                if featured and not max_budget and not current_prefs:
                    cands = featured

            cands = _rank_items_by_preferences(cands, current_prefs or prefs, max_budget)
            sugg_list = _format_price_list(cands, limit=4) or _format_price_list(available, limit=4)
            budget_note = f"(under PKR {max_budget}) " if max_budget else ""
            tmpl = _pick_template(intents_res["recommendation"], lang, script, 0)
            first_focus = cands[0]["name"] if cands else None
            return tmpl.format(suggestions_list=sugg_list, budget_note=budget_note), [], first_focus, target_cat, None

        if intent == "item_price_inquiry":
            if entities["ambiguous_groups"]:
                grp = entities["ambiguous_groups"][0]
                opts = _format_price_list(grp["candidates"], limit=6)
                tmpl = _pick_template(intents_res["item_price_inquiry"], lang, script, 1)
                return tmpl.format(item_group_name=grp["query"], options_with_prices=opts), [], grp["query"], grp.get("category_id"), grp["query"]
            if entities["matched_items"]:
                it = entities["matched_items"][0]["item"]
                desc = f" ({it['description']})" if it.get("description") else ""
                tmpl = _pick_template(intents_res["item_price_inquiry"], lang, script, 0)
                return tmpl.format(
                    item_name=it["name"],
                    price=int(round(float(it["price"]))),
                    item_description_note=desc,
                ), [], it["name"], it.get("category_id"), None
            return (
                "Which item's price would you like me to check? Tell me the dish name (for example Zinger Burger, Deal 5, or Chicken Shawarma - Large) and I'll share the live price.",
                [],
                None,
                None,
                None,
            )

        if intent == "availability_check":
            if entities["matched_items"]:
                it = entities["matched_items"][0]["item"]
                tmpl = _pick_template(intents_res["availability_check"], lang, script, 0)
                return tmpl.format(
                    item_name=it["name"],
                    price=int(round(float(it["price"]))),
                    hours_display=shop_status["hours_display"],
                    shop_status_label=shop_status["status_label"],
                ), [], it["name"], it.get("category_id"), None
            if entities["ambiguous_groups"]:
                grp = entities["ambiguous_groups"][0]
                opts = _format_price_list(grp["candidates"], limit=6)
                return f"Yes, {grp['query']} options currently on our menu: {opts}. Ordering is active daily {shop_status['hours_display']} PKT ({shop_status['status_label']}).", [], grp["query"], grp.get("category_id"), grp["query"]
            if any(k in norm for k in ("open", "closed", "khuli", "band", "order", "khula", "بند", "کھلا")):
                return f"Our store ordering status right now: {shop_status['status_label']}. Standard hours are {shop_status['hours_display']} PKT.", [], None, None, None
            return f"We couldn't find that item on our current live menu. Everything currently available is listed on /menu ({shop_status['status_label']}). You can also call {SHOP_POLICY['phone_local']}.", [], None, None, None

        if intent == "view_cart":
            if not cart_list:
                tmpl = _pick_template(intents_res["view_cart"], lang, script, 1)
                return tmpl, [{"type": "SHOW_CART"}], None, None, None
            summary = ", ".join(
                f"{c.get('quantity') or c.get('qty') or 1}x {c.get('name', 'Item')}" for c in cart_list
            )
            subtotal = sum(int(c.get("price", 0) or 0) * int(c.get("quantity") or c.get("qty") or 1) for c in cart_list)
            tmpl = _pick_template(intents_res["view_cart"], lang, script, 0)
            return tmpl.format(cart_summary=summary, subtotal=subtotal), [{"type": "SHOW_CART"}], None, None, None

        if intent == "clear_cart":
            if not cart_list:
                tmpl = _pick_template(intents_res["clear_cart"], lang, script, 1)
                return tmpl, [], None, None, None
            tmpl = _pick_template(intents_res["clear_cart"], lang, script, 0)
            return tmpl, [{"type": "CLEAR_CART"}], None, None, None

        if intent == "checkout_proceed":
            if not shop_status["open"]:
                tmpl = _pick_template(intents_res["checkout_proceed"], lang, script, 1)
                return tmpl.format(
                    hours_display=shop_status["hours_display"],
                    opens_at=shop_status["opens_at"],
                    closes_at=shop_status["closes_at"],
                ), [], None, None, None
            tmpl = _pick_template(intents_res["checkout_proceed"], lang, script, 0)
            return tmpl.format(
                hours_display=shop_status["hours_display"],
                opens_at=shop_status["opens_at"],
                closes_at=shop_status["closes_at"],
            ), [{"type": "GO_STEP", "step": 2}], None, None, None

        if intent == "add_to_cart":
            if entities["ambiguous_groups"] and not entities["matched_items"]:
                grp = entities["ambiguous_groups"][0]
                ranked_cands = _rank_items_by_preferences(grp["candidates"], current_prefs, max_budget)
                opts = _format_price_list(ranked_cands, limit=6)
                tmpl = _pick_template(intents_res["add_to_cart"], lang, script, 1)
                return tmpl.format(disambiguation_list=opts), [], grp["query"], grp.get("category_id"), grp["query"]

            if not entities["matched_items"]:
                return "Which exact dish or deal would you like to add to your cart? For example: '1 Zinger Burger' or 'Deal 5'.", [], None, None, None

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
                next_cat = it.get("category_id")

            if entities["ambiguous_groups"]:
                grp = entities["ambiguous_groups"][0]
                pending_disambig = grp["query"]
                extra_msg = f" For {grp['query']}, please tell me which exact option you prefer: {_format_price_list(grp['candidates'], limit=4)}."
            else:
                extra_msg = ""

            tmpl = _pick_template(intents_res["add_to_cart"], lang, script, 0)
            return tmpl.format(proposed_summary=", ".join(proposed_parts)) + extra_msg, actions, next_focus, next_cat, pending_disambig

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
                    return f"That item isn't in your cart yet — tap Confirm below to add {qty}x {it['name']}.", actions, it["name"], it.get("category_id"), None
                return "Your cart is currently empty. Tell me which item you'd like to add first!", [], None, None, None

            target_cart_entry = self._resolve_cart_target(entities, cart_list, last_item_name)
            if not target_cart_entry:
                opts = ", ".join(c.get("name", "Item") for c in cart_list)
                return f"Which item in your cart should I update? Currently in cart: {opts}.", [], None, None, None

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
            return tmpl.format(target_name=target_cart_entry.get("name"), qty=new_qty), actions, target_cart_entry.get("name"), None, None

        if intent == "remove_from_cart":
            if not cart_list:
                return "Your cart is already empty.", [], None, None, None
            target_cart_entry = self._resolve_cart_target(entities, cart_list, last_item_name)
            if not target_cart_entry:
                opts = ", ".join(c.get("name", "Item") for c in cart_list)
                return f"Which item would you like to remove from your cart? Current items: {opts}.", [], None, None, None
            actions.append({
                "type": "REMOVE_ITEM",
                "menu_item_id": target_cart_entry.get("menu_item_id"),
                "name": target_cart_entry.get("name"),
                "variants": [{"name": v, "price": 0} if isinstance(v, str) else v for v in (target_cart_entry.get("variants") or [])],
            })
            tmpl = _pick_template(intents_res["remove_from_cart"], lang, script, 0)
            return tmpl.format(target_name=target_cart_entry.get("name")), actions, None, None, None

        return _pick_template(self.responses["low_confidence_clarification"], lang, script, 0).format(phone_local=SHOP_POLICY["phone_local"]), [], None, None, None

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
