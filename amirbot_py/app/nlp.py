"""Multilingual text normalization, language detection, and deterministic entity/slot extraction."""
from __future__ import annotations

import re
from typing import Any
from rapidfuzz import fuzz

# Common Pakistani SMS / Roman Urdu typos, abbreviations & Urdu script -> canonical English/Latin bridging
TOKEN_NORMALIZATION_MAP: dict[str, str] = {
    # Food & menu items
    "zngr": "zinger",
    "zingr": "zinger",
    "znger": "zinger",
    "shwrma": "shawarma",
    "shwarma": "shawarma",
    "sharma": "shawarma",
    "shawrma": "shawarma",
    "shwrm": "shawarma",
    "parata": "paratha",
    "partha": "paratha",
    "brgr": "burger",
    "brger": "burger",
    "burgr": "burger",
    "pza": "pizza",
    "piza": "pizza",
    "pizaa": "pizza",
    "fajita": "fajitta",
    "fajeeta": "fajitta",
    "suprme": "supreme",
    "suprem": "supreme",
    "chkn": "chicken",
    "chk": "chicken",
    "chickn": "chicken",
    "chpali": "chapli",
    "chpli": "chapli",
    "nugets": "nuggets",
    "nugts": "nuggets",
    "nugget": "nuggets",
    "pltr": "plater",
    "platter": "plater",
    "twstr": "twister",
    "twist": "twister",
    "sndwch": "sandwich",
    "sandwch": "sandwich",
    "fries": "fries",
    "fry": "fries",
    "cok": "coke",
    "coka": "coke",
    "cola": "coke",
    "botl": "bottle",
    "bottl": "bottle",
    "wtr": "water",
    "reg": "regular",
    "lrg": "large",
    "lg": "large",
    "med": "medium",
    "md": "medium",
    "sml": "small",
    "sm": "small",
    "dl": "deal",
    "dlvry": "delivery",
    "delivry": "delivery",
    "delvery": "delivery",
    "chrgs": "charges",
    "chrg": "charge",
    "ktnay": "kitne",
    "ktny": "kitne",
    "kitnay": "kitne",
    "kitna": "kitne",
    "ordr": "order",
    "pymnt": "payment",
    "paymnt": "payment",
    "btaen": "batao",
    "btain": "batao",
    "btado": "batao",
    "bta": "batao",
    "krdo": "kardo",
    "kardo": "kardo",
    "kardein": "kardo",
    "krdein": "kardo",
    "krna": "karna",
    "nikl": "nikal",
    "nikaal": "nikal",
    "nikalo": "nikal",
    "hatao": "hata",
    "hatado": "hata",
    "crt": "cart",
    "chckout": "checkout",
    "chkout": "checkout",
    "adrs": "address",
    "addres": "address",
    "trck": "track",
    "cncl": "cancel",
    "mngwana": "mangwana",
    "plz": "please",
    "pls": "please",
    "thx": "thanks",
    "tysm": "thanks",
    "thnx": "thanks",
    "thnk": "thanks",
    "shukrya": "shukriya",
    "slm": "salam",
    "aslam": "assalam",
    "asslamualikum": "assalam o alaikum",
    "hlo": "hello",
    "helo": "hello",
    "hye": "hi",
    "hfz": "hafiz",
    "mnu": "menu",
    "dkhao": "dikhao",
    "dkhna": "dekhna",
    "qty": "quantity",
    "pcs": "pieces",
    "pc": "piece",
    "1.5l": "1.5l",
    "0.5l": "0.5l",
    "2.25l": "2.25l",
    "spcy": "spicy",
    "spice": "spicy",
    "teekha": "spicy",
    "tikha": "spicy",
    "chatpata": "spicy",
    "masaledar": "spicy",
    "mirch": "spicy",
    "crspy": "crispy",
    "crunchy": "crispy",
    "chzy": "cheesy",
    "chezy": "cheesy",
    "sasta": "cheap",
    "sasti": "cheap",
    "sasty": "cheap",
}

# Urdu script phrase / word -> Latin transliteration bridge (used for feature normalization + entity lookup)
URDU_PHRASE_BRIDGE: list[tuple[str, str]] = [
    ("السلام علیکم", "assalam o alaikum salam"),
    ("اسلام و علیکم", "assalam o alaikum salam"),
    ("اللہ حافظ", "allah hafiz bye"),
    ("خدا حافظ", "khuda hafiz bye"),
    ("جزاک اللہ", "jazakallah thanks"),
    ("شکریہ", "shukriya thanks"),
    ("ہیلو", "hello"),
    ("سلام", "salam"),
    ("زنگر برگر", "zinger burger"),
    ("زنگر شوارما", "zinger shawarma"),
    ("چکن شوارما", "chicken shawarma"),
    ("پلاٹر شوارما", "plater shawarma"),
    ("ملائی بوٹی", "malai boti"),
    ("کراؤن کرسٹ", "crown crust"),
    ("چکن ٹکہ", "chicken tikka"),
    ("چکن فجیتا", "chicken fajitta"),
    ("چکن سپریم", "chicken supreme"),
    ("پیزا برگر", "pizza burger"),
    ("ڈبل پیٹی چیز برگر", "double patty cheese burger"),
    ("کلب سینڈوچ", "club sandwich"),
    ("فیملی فرینچ فرائز", "family french fries"),
    ("ریگولر فرائز", "reg french fries"),
    ("لوڈڈ فرائز", "loaded fries"),
    ("فرینچ فرائز", "french fries"),
    ("فرائز", "fries"),
    ("پراٹھا رول", "paratha roll"),
    ("ٹوئسٹر رول", "twister roll"),
    ("ہاٹ ونگز", "hot wings"),
    ("چکن پیس", "chicken piece"),
    ("چکن ونگز", "chicken wings"),
    ("ونگز", "wings"),
    ("نگٹس", "nuggets"),
    ("شوارما", "shawarma"),
    ("برگر", "burger"),
    ("پیزا", "pizza"),
    ("سینڈوچ", "sandwich"),
    ("کوک", "coke"),
    ("ڈیڑھ لیٹر", "1.5l"),
    ("آدھا لیٹر", "0.5l"),
    ("سوا دو لیٹر", "2.25l"),
    ("ریڈ بل", "red bull"),
    ("کولڈ ڈرنک", "cold drink"),
    ("کولڈ ڈرنکس", "cold drinks"),
    ("ڈرنک", "drink"),
    ("پانی", "water"),
    ("ڈیل", "deal"),
    ("لارج", "large"),
    ("میڈیم", "medium"),
    ("سمال", "small"),
    ("کارٹ", "cart"),
    ("باسکٹ", "basket"),
    ("چیک آؤٹ", "checkout"),
    ("آرڈر", "order"),
    ("ڈلیوری", "delivery"),
    ("فیس", "fee charges"),
    ("چارجز", "charges"),
    ("قیمت", "price"),
    ("ریٹ", "price rate"),
    ("کتنے کا", "kitne price"),
    ("کتنے کی", "kitne price"),
    ("کتنے روپے", "kitne price"),
    ("مینو", "menu"),
    ("دکھائیں", "dikhao show"),
    ("بتائیں", "batao tell"),
    ("شامل کریں", "add kardo"),
    ("ڈال دیں", "add kardo"),
    ("ہٹا دیں", "remove hata"),
    ("نکال دیں", "remove nikal"),
    ("خالی کر دیں", "clear empty"),
    ("صاف کر دیں", "clear"),
    ("تعداد", "quantity"),
    ("مقدار", "quantity"),
    ("ایک اور", "ek aur add one more"),
    ("پہلا", "pehla first"),
    ("پچھلا", "pichla previous last"),
    ("آخری", "aakhri last"),
    ("وہی", "wohi same that"),
    ("منسوخ", "cancel"),
    ("کینسل", "cancel"),
    ("ریفنڈ", "refund"),
    ("ٹریکنگ", "tracking track"),
    ("اسٹیٹس", "status"),
    ("کہاں پہنچا", "kahan pohancha track status"),
    ("رائیڈر", "rider"),
    ("ایزی پیسہ", "easypaisa"),
    ("جاز کیش", "jazzcash"),
    ("کیش آن ڈلیوری", "cash on delivery cod"),
    ("ادائیگی", "payment"),
    ("پیمنٹ", "payment"),
    ("پتہ", "address location"),
    ("اوقات", "hours timing"),
    ("وقت", "time hours"),
    ("فون", "phone"),
    ("واٹس ایپ", "whatsapp"),
    ("نمبر", "number"),
    ("دستیاب", "available"),
    ("کھلا", "open"),
    ("بند", "closed"),
    ("تجویز", "recommend suggest"),
    ("بہترین", "best recommend"),
    ("کمبو", "combo deal"),
    ("کل بل", "total bill subtotal"),
    ("کل رقم", "total subtotal"),
    ("ایک", "1 ek"),
    ("دو", "2 do"),
    ("تین", "3 teen"),
    ("چار", "4 char"),
    ("پانچ", "5 paanch"),
    ("وزیراعظم", "prime minister"),
    ("حکومت", "government"),
    ("پاکستان", "pakistan"),
    ("سیاست", "politics"),
    ("الیکشن", "election"),
    ("موسم", "weather"),
    ("بارش", "rain weather"),
    ("بیماری", "disease medicine"),
    ("علاج", "treatment medicine"),
    ("لیپ ٹاپ", "laptop"),
    ("موبائل", "mobile phone"),
    ("کرکٹ", "cricket match"),
    ("بلی", "cat"),
    ("کتا", "dog"),
    ("تمام چیزیں", "all items everything"),
    ("کیسے ہیں", "kaise ho how are you"),
    ("کیا حال", "kya haal how are you"),
    ("حال کیسا", "haal kaisa how are you"),
    ("بھوک", "bhook hungry"),
    ("صبح بخیر", "subah bakhair good morning"),
    ("معاف کیجیے", "maaf kijiye sorry"),
    ("ٹھیک ہے", "theek hai ok"),
    ("زبردست", "zabardast awesome"),
    ("کون ہیں", "who are you"),
    ("کیا کر سکتے", "what can you do"),
]

NUMBER_WORDS: dict[str, int] = {
    "one": 1, "ek": 1, "aik": 1, "ik": 1, "1x": 1, "x1": 1, "ایک": 1,
    "two": 2, "do": 2, "2x": 2, "x2": 2, "دو": 2,
    "three": 3, "teen": 3, "3x": 3, "x3": 3, "تین": 3,
    "four": 4, "char": 4, "chaar": 4, "4x": 4, "x4": 4, "چار": 4,
    "five": 5, "paanch": 5, "panch": 5, "5x": 5, "x5": 5, "پانچ": 5,
    "six": 6, "chay": 6, "che": 6,
    "seven": 7, "saat": 7,
    "eight": 8, "aath": 8,
    "nine": 9, "nau": 9,
    "ten": 10, "das": 10,
}

DO_VERB_PRECEDING = {
    "how", "what", "when", "why", "where", "who", "you", "i", "we", "they", "to", "not",
    "kar", "kr", "bhej", "daal", "dal", "nikaal", "nikal", "hata", "rakh", "de", "la",
}
DO_NUMBER_FOLLOWING = {
    "burger", "burgers", "zinger", "pizza", "pizzas", "shawarma", "fries", "wings",
    "roll", "rolls", "paratha", "coke", "pepsi", "water", "bottle", "bottles", "drink",
    "drinks", "deal", "deals", "sandwich", "sandwiches", "item", "items", "piece", "pieces",
    "pcs", "wala", "wali", "nuggets", "pasta", "red", "plate", "plater", "platter",
}

ROMAN_URDU_MARKERS = {
    "kya", "hai", "hain", "ka", "ki", "ke", "kitne", "kitna", "kitni", "batao", "btayein", "btao",
    "dikhao", "dikhayein", "dikha", "kardo", "krdo", "karna", "kro", "karein", "chahiye", "hatao", "nikaal", "nikal",
    "mera", "mere", "meri", "aap", "tum", "tumhara", "tumhari", "bhai", "yaar", "shukriya", "salam", "assalam", "aoa", "aslam", "aur", "nahi",
    "nhi", "abhi", "kahan", "kaisa", "kaise", "kaun", "kaunsa", "kaunsi", "wala", "wali", "mein", "par", "ko", "se", "tak",
    "ek", "do", "teen", "pehla", "pehle", "pichla", "pichle", "aakhri", "dukaan", "khana", "khani", "paise",
    "rupay", "keemat", "jazakallah", "allah", "khuda", "hafiz", "haan", "han", "jee", "ji",
    "bhej", "bhejo", "bhejna", "daal", "dal", "pohancha", "mil", "jayega", "khaali", "sab", "wohi", "yahi",
    "ho", "hoon", "hu", "haal", "chaal", "bhook", "subah", "bakhair", "maaf", "kijiye", "theek", "achha", "acha",
    "zabardast", "sahi", "samajh", "lagti", "lagegi", "mangwana", "pata", "kr",
    "teekha", "chatpata", "masaledar", "sasta", "sasti", "kam", "barish", "mausam", "waqt",
}

ANAPHORA_MARKERS = [
    "that one", "that item", "that deal", "that burger", "that pizza", "same item",
    "the same", "same one", "woh", "wohi", "wahi", "yahi", "yehi", "iska", "iski", "isko",
    "use", "usay", "isay", "usi", "اسی", "وہی", "اس کی", "اسے",
]

POSITIONAL_FIRST = ["first", "1st", "pehla", "pehli", "pehle", "پہلا", "پہلی"]
POSITIONAL_SECOND = ["second", "2nd", "doosra", "doosri", "dusra", "دوسرا"]
POSITIONAL_LAST = ["last", "previous", "prev", "pichla", "pichli", "pichle", "aakhri", "akhri", "پچھلا", "آخری"]

GENERIC_CATEGORY_MAP: dict[str, tuple[str, str]] = {
    "burger": ("cat_burgers", "Burger"),
    "burgers": ("cat_burgers", "Burger"),
    "shawarma": ("cat_shawarma", "Shawarma"),
    "shawarmas": ("cat_shawarma", "Shawarma"),
    "pizza": ("cat_pizza", "Pizza"),
    "pizzas": ("cat_pizza", "Pizza"),
    "deal": ("cat_deals", "Deals"),
    "deals": ("cat_deals", "Deals"),
    "combo": ("cat_deals", "Deals"),
    "combos": ("cat_deals", "Deals"),
    "fries": ("cat_sandwiches_fries", "Fries & Sandwiches"),
    "sandwich": ("cat_sandwiches_fries", "Sandwiches"),
    "sandwiches": ("cat_sandwiches_fries", "Sandwiches"),
    "chicken": ("cat_chicken", "Chicken"),
    "drink": ("cat_drinks", "Cold Drinks"),
    "drinks": ("cat_drinks", "Cold Drinks"),
    "beverage": ("cat_drinks", "Cold Drinks"),
    "beverages": ("cat_drinks", "Cold Drinks"),
}

PREFERENCE_KEYWORDS: dict[str, tuple[str, ...]] = {
    "spicy": ("spicy", "hot", "mirch", "masala", "teekha", "chatpata", "تیکھا", "سپائسی", "مصالحہ", "zinger", "hot shot"),
    "crispy": ("crispy", "crunchy", "karara", "broast", "کرسپی", "کرنچی"),
    "cheesy": ("cheese", "cheesy", "creamy", "crown", "چیز"),
    "budget": ("cheap", "cheapest", "budget", "affordable", "low price", "kam price", "kam rate", "سستا", "کم قیمت"),
    "family": ("family", "friends", "sharing", "group", "party", "large", "فیملی"),
    "light": ("light", "mild", "classic", "simple", "plain", "not spicy", "less spicy", "سادہ", "ہلکا"),
}


def extract_preferences(text: str) -> dict[str, Any]:
    """Extract taste, texture, budget, and portion preferences in English and Urdu/Roman Urdu."""
    norm = normalize_for_nlp(text)
    tags: list[str] = []
    # Check mild/not spicy before spicy so "not spicy" maps cleanly to light
    is_negated_spicy = any(p in norm for p in ("not spicy", "less spicy", "no spice", "kam mirch", "spicy nahi", "mirch nahi"))
    for pref, kws in PREFERENCE_KEYWORDS.items():
        if pref == "spicy" and is_negated_spicy:
            continue
        if any((kw in norm if kw.isascii() else kw in text) for kw in kws):
            tags.append(pref)

    budget_match = re.search(r"\b(?:under|below|within|max|around|budget|rs|pkr|kam az kam|se kam)?\s*(\d{3,4})\b", norm)
    max_budget = int(budget_match.group(1)) if budget_match else None
    if max_budget and 100 <= max_budget <= 10000 and "budget" not in tags:
        tags.append("budget")
    return {"tags": tags, "max_budget": max_budget if (max_budget and 100 <= max_budget <= 10000) else None}


def infer_category_hint(text: str) -> tuple[str | None, str | None]:
    """Infer specific menu category_id and display label from English/Urdu/Roman-Urdu cues."""
    norm = normalize_for_nlp(text)
    cat_keywords: list[tuple[str, str, tuple[str, ...]]] = [
        ("cat_deals", "Deals & Combos", ("deal", "deals", "combo", "combos", "pack", "platter", "ڈیل")),
        ("cat_burgers", "Burgers", ("burger", "burgers", "zinger", "chapli", "patty", "برگر")),
        ("cat_shawarma", "Shawarma & Rolls", ("shawarma", "paratha", "roll", "rolls", "plater", "شوارما", "پراٹھا")),
        ("cat_pizza", "Pizza", ("pizza", "pizzas", "tikka", "fajitta", "supreme", "crown", "پیزا")),
        ("cat_chicken", "Chicken & Sides", ("chicken", "wings", "nuggets", "hot shot", "چکن", "ونگز")),
        ("cat_sandwiches_fries", "Sandwiches & Fries", ("sandwich", "sandwiches", "fries", "سینڈوچ", "فرائز")),
        ("cat_drinks", "Cold Drinks", ("drink", "drinks", "beverage", "beverages", "coke", "water", "red bull", "مشروبات", "کولڈ ڈرنک")),
        ("cat_specials", "Specials", ("special", "specials", "pasta", "loaded", "سپیشل")),
    ]
    for cid, label, kws in cat_keywords:
        if any((kw in norm if kw.isascii() else kw in text) for kw in kws):
            return cid, label
    return None, None

SIZE_ALIASES: dict[str, str] = {
    "large": "large", "lrg": "large", "lg": "large", "bada": "large", "bara": "large", "لارج": "large",
    "medium": "medium", "med": "medium", "md": "medium", "darmiyana": "medium", "میڈیم": "medium",
    "small": "small", "sm": "small", "sml": "small", "chota": "small", "سمال": "small",
    "0.5l": "0.5l", "half liter": "0.5l", "500ml": "0.5l", "آدھا لیٹر": "0.5l",
    "1.5l": "1.5l", "1.5 liter": "1.5l", "1.5 litre": "1.5l", "ڈیڑھ لیٹر": "1.5l",
    "2.25l": "2.25l", "2.25 liter": "2.25l", "jumbo": "2.25l", "سوا دو لیٹر": "2.25l",
    "regular": "reg", "reg": "reg", "nr": "reg",
}


def bridge_urdu_script(text: str) -> str:
    """Appends Latin bridged tokens alongside Urdu script so TF-IDF + RapidFuzz match seamlessly."""
    if not re.search(r"[\u0600-\u06FF]", text):
        return text
    # Bridge "ڈیل 12" -> "ڈیل 12 deal 12" immediately before phrase scan so deal numbers stay attached
    patched = re.sub(r"ڈیل\s*(\d{1,2})", r"ڈیل \1 deal \1", text)
    bridged = [patched]
    for ur_phrase, en_tokens in URDU_PHRASE_BRIDGE:
        if ur_phrase in text:
            bridged.append(en_tokens)
    return " ".join(bridged)


def normalize_for_nlp(text: str) -> str:
    """Normalize typos/abbreviations/Urdu while preserving word boundaries."""
    base = bridge_urdu_script(text).lower().strip()
    # Normalize "1.5 liter" -> "1.5l", "half liter" -> "0.5l"
    base = re.sub(r"\b1\.5\s*(l|liter|litre)\b", "1.5l", base)
    base = re.sub(r"\b0\.5\s*(l|liter|litre)\b", "0.5l", base)
    base = re.sub(r"\bhalf\s*(l|liter|litre)\b", "0.5l", base)
    base = re.sub(r"\b2\.25\s*(l|liter|litre)\b", "2.25l", base)
    # Split attached number+word like "2x" or "2zngr"
    base = re.sub(r"(\d+)(x)?([a-z]+)", lambda m: f"{m.group(1)} {m.group(3)}" if m.group(3) not in {"l", "ml", "km", "am", "pm", "pc", "pcs", "st", "nd", "rd", "th"} else m.group(0), base)
    tokens = re.findall(r"[\w.+-]+|[\u0600-\u06FF]+", base)
    mapped = [TOKEN_NORMALIZATION_MAP.get(tok, tok) for tok in tokens]
    return " ".join(mapped)


def detect_script(text: str) -> str:
    """Detect customer writing script: 'urdu_script', 'roman_urdu', or 'latin'."""
    if re.search(r"[\u0600-\u06FF]", text):
        return "urdu_script"
    norm = normalize_for_nlp(text)
    words = set(re.findall(r"[a-z]+", norm))
    if words & ROMAN_URDU_MARKERS:
        return "roman_urdu"
    return "latin"


def detect_language(text: str) -> str:
    """Strictly detect language: 'en' (English) or 'ur' (Urdu, covering both Urdu script and Roman Urdu)."""
    script = detect_script(text)
    if script in ("urdu_script", "roman_urdu"):
        return "ur"
    return "en"


def extract_quantities(text: str) -> list[int]:
    norm = normalize_for_nlp(text)
    qtys: list[int] = []
    # Avoid treating Deal 1..20, bottle sizes, currencies, ratings, or piece descriptions ("6 piece hot wings") inconsistently
    cleaned = re.sub(r"\bdeal\s*\d{1,2}\b", "", norm)
    cleaned = re.sub(r"\b(?:0\.5l|1\.5l|2\.25l|\d+\s*(?:km|pkr|rs|rupay|rupees|am|pm|ml))\b", "", cleaned)
    # Remove price-question budgets like "under 1000" / "below 500"
    cleaned = re.sub(r"\b(?:under|below|around|budget)\s+\d+\b", "", cleaned)
    toks = re.findall(r"[a-z0-9]+|[\u0600-\u06FF]+", cleaned)
    for idx, tok in enumerate(toks):
        if tok.isdigit():
            val = int(tok)
            if 1 <= val <= 20:
                # Avoid treating "6 piece" inside product inquiry as cart qty unless action verbs exist
                nxt = toks[idx + 1] if idx + 1 < len(toks) else ""
                if nxt in {"piece", "pieces", "pc", "pcs"} and any(w in cleaned for w in ("kitne", "price", "rate", "cost", "how much")):
                    continue
                qtys.append(val)
        elif tok == "do":
            prev_tok = toks[idx - 1] if idx > 0 else ""
            nxt_tok = toks[idx + 1] if idx + 1 < len(toks) else ""
            if prev_tok not in DO_VERB_PRECEDING and nxt_tok in DO_NUMBER_FOLLOWING:
                qtys.append(2)
        elif tok in NUMBER_WORDS:
            qtys.append(NUMBER_WORDS[tok])
    return qtys


def extract_sizes(text: str) -> list[str]:
    norm = normalize_for_nlp(text)
    found: list[str] = []
    for k, canonical in SIZE_ALIASES.items():
        if re.search(rf"(?<!\w){re.escape(k)}(?!\w)", norm):
            if canonical not in found:
                found.append(canonical)
    return found


def extract_positional_and_delta(text: str) -> dict[str, Any]:
    norm = normalize_for_nlp(text)
    positional: int | None = None
    if any(re.search(rf"\b{re.escape(p)}\b", norm) or (re.search(r"[\u0600-\u06FF]", p) and p in text) for p in POSITIONAL_FIRST):
        positional = 0
    elif any(re.search(rf"\b{re.escape(p)}\b", norm) or (re.search(r"[\u0600-\u06FF]", p) and p in text) for p in POSITIONAL_SECOND):
        positional = 1
    elif any(re.search(rf"\b{re.escape(p)}\b", norm) or (re.search(r"[\u0600-\u06FF]", p) and p in text) for p in POSITIONAL_LAST):
        positional = -1

    delta = 0
    if any(p in norm for p in ["ek aur", "one more", "another", "aur add", "barha", "plus 1", "bump"]):
        delta = 1
    elif any(p in norm for p in ["ek kam", "minus 1", "ghata"]):
        delta = -1

    has_anaphora = any(
        (re.search(rf"\b{re.escape(a)}\b", norm) if a.isascii() else a in text)
        for a in ANAPHORA_MARKERS
    )
    return {"positional": positional, "delta": delta, "has_anaphora": has_anaphora}


def _clean_item_name_for_match(name: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9.\s]", " ", name.lower())).strip()


def match_menu_entities(
    text: str,
    live_menu: list[dict[str, Any]],
    last_mentioned_item: str | None = None,
    cart_items: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Extract candidate items, deals, sizes, quantities and disambiguation candidates from live menu."""
    norm = normalize_for_nlp(text)
    sizes = extract_sizes(text)
    ref_info = extract_positional_and_delta(text)
    clauses = [c.strip() for c in re.split(r"\b(?:and|aur|or|,|\+|&|اور)\b", norm) if c.strip()]
    if not clauses:
        clauses = [norm]

    matched_items: list[dict[str, Any]] = []
    ambiguous_groups: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    # Fast lookup maps over LIVE Supabase items only
    available_menu = [m for m in live_menu if m.get("is_available", True)]

    for clause in clauses:
        clause_sizes = extract_sizes(clause) or sizes
        clause_qtys = extract_quantities(clause)
        qty = clause_qtys[0] if clause_qtys else 1

        # 1. Exact Deal <num> pattern first (prevents Deal 1 matching Deal 11!)
        deal_matches = re.findall(r"\bdeal\s*(\d{1,2})\b", clause)
        if deal_matches:
            for dnum in deal_matches:
                target_name = f"deal {dnum}"
                exact_deal = next((m for m in available_menu if m["name"].lower().strip() == target_name), None)
                if exact_deal and exact_deal["id"] not in seen_ids:
                    matched_items.append({"item": exact_deal, "qty": qty, "score": 100.0})
                    seen_ids.add(exact_deal["id"])
            continue

        # 2. Check generic single-category / underspecified requests (must NOT guess!)
        clause_words = set(clause.split())
        if clause_words & {"drink", "drinks", "beverage", "beverages"} and not any(k in clause for k in ["coke", "water", "red bull", "0.5l", "1.5l", "2.25l", "reg"]):
            drink_cands = [m for m in available_menu if m.get("category_id") == "cat_drinks"]
            if drink_cands:
                ambiguous_groups.append({"query": "cold drinks", "candidates": drink_cands[:8], "qty": qty})
            continue

        # Score live menu items against clause using RapidFuzz + size compatibility
        scored: list[tuple[float, dict[str, Any]]] = []
        # Strip noise action & pure size words from clause so size-only follow-ups fall through to context
        item_probe = re.sub(
            r"\b(?:i|a|an|some|any|get|need|have|could|you|would|like|mujhe|chahiye|koi|aik|ik|add|order|put|give|me|want|to|cart|my|in|please|the|price|of|how|much|is|are|kitne|ka|ki|ke|hain|hai|kya|batao|kar|karo|kardo|kr|krdo|shamil|daal|dal|do|dein|remove|hata|hatao|nikal|nikalo|delete|cancel|change|set|lower|reduce|down|count|quantity|make|from|basket|bottle|bottles|piece|pieces|pcs|ek|one|two|three|four|five|wala|wali|small|medium|large|reg|regular|0\.5l|1\.5l|2\.25l|lrg|med|sml)\b",
            " ",
            clause,
        )
        item_probe = re.sub(r"\b\d+\b", " ", item_probe)
        item_probe = re.sub(r"\s+", " ", item_probe).strip()
        if not item_probe or len(item_probe) < 2:
            continue

        # Check if user typed a pure generic category word (e.g. "burger", "pizza", "shawarma") without qualifiers
        clean_probe_words = set(item_probe.split())
        if item_probe in GENERIC_CATEGORY_MAP or (len(clean_probe_words) == 1 and item_probe in GENERIC_CATEGORY_MAP):
            cat_id, cat_label = GENERIC_CATEGORY_MAP[item_probe]
            cat_cands = [m for m in available_menu if m.get("category_id") == cat_id]
            if not cat_cands:
                cat_cands = [m for m in available_menu if item_probe.rstrip("s") in m["name"].lower()]
            if len(cat_cands) > 1:
                ambiguous_groups.append({"query": cat_label, "category_id": cat_id, "candidates": cat_cands[:9], "qty": qty})
                continue

        for item in available_menu:
            cname = _clean_item_name_for_match(item["name"])
            base_part = cname.split(" - ")[0].strip()
            full_score = fuzz.token_set_ratio(item_probe, cname)
            base_score = fuzz.token_set_ratio(item_probe, base_part) if base_part else full_score
            # Prefer exact substring matches & length alignment
            score = max(full_score * 0.6 + fuzz.ratio(item_probe, cname) * 0.4, base_score * 0.85)
            if item_probe == cname:
                score = 100.0
            elif len(item_probe) >= 4 and item_probe in cname:
                score = max(score, 88.0)

            # Apply size preference boost or mismatch penalty when user specifies size
            if clause_sizes:
                for sz in clause_sizes:
                    if sz in cname or (sz == "reg" and ("reg" in cname or "regular" in cname)):
                        score += 12.0
                    elif any(other in cname for other in ("small", "medium", "large", "0.5l", "1.5l", "2.25l", "reg") if other != sz):
                        score -= 18.0

            if score >= 68.0:
                scored.append((score, item))

        if not scored:
            continue
        scored.sort(key=lambda x: (-x[0], x[1]["name"]))

        # Check if multiple size variants of the SAME base dish tie without user specifying a size
        top_score, top_item = scored[0]
        top_base = top_item["name"].split(" - ")[0].lower().strip()
        same_family_sizes = [
            it for sc, it in scored
            if it["name"].split(" - ")[0].lower().strip() == top_base and sc >= top_score - 10.0
        ]
        # Also handle Coke / Water / Pizza family when no size word was given
        if not clause_sizes:
            if item_probe in {"coke", "water"}:
                family = [m for m in available_menu if m["name"].lower().startswith(item_probe + " ")]
                if len(family) > 1:
                    ambiguous_groups.append({"query": item_probe.title(), "candidates": family, "qty": qty})
                    continue
            if item_probe == "pizza":
                pizzas = [m for m in available_menu if m.get("category_id") == "cat_pizza"]
                ambiguous_groups.append({"query": "Pizza", "candidates": pizzas[:9], "qty": qty})
                continue
            if len(same_family_sizes) > 1 and (" - " in top_item["name"] or item_probe in {"coke", "water"}):
                ambiguous_groups.append({"query": top_item["name"].split(" - ")[0], "candidates": same_family_sizes, "qty": qty})
                continue

        if top_item["id"] not in seen_ids:
            matched_items.append({"item": top_item, "qty": qty, "score": round(top_score, 1)})
            seen_ids.add(top_item["id"])

    # Context fallback: if user picked only size ("large wala") or said "that one" / "ek aur", resolve against last_mentioned_item or cart
    if not matched_items and not ambiguous_groups:
        ref_target_name = last_mentioned_item
        if ref_info["positional"] is not None and cart_items:
            idx = ref_info["positional"]
            if -len(cart_items) <= idx < len(cart_items):
                ref_target_name = cart_items[idx].get("name") or ref_target_name
        elif not ref_target_name and cart_items and (ref_info["has_anaphora"] or ref_info["delta"] != 0):
            ref_target_name = cart_items[-1].get("name")

        if ref_target_name:
            ref_base = ref_target_name.split(" - ")[0].lower().strip()
            family = [m for m in available_menu if m["name"].split(" - ")[0].lower().strip() == ref_base or m["name"].lower() == ref_target_name.lower()]
            if sizes and len(family) > 1:
                sz_match = [m for m in family if any(s in m["name"].lower() for s in sizes)]
                if sz_match:
                    matched_items.append({"item": sz_match[0], "qty": (extract_quantities(text) or [1])[0], "score": 95.0, "from_context": True})
            elif len(family) == 1 or (family and any(m["name"].lower() == ref_target_name.lower() for m in family)):
                exact = next((m for m in family if m["name"].lower() == ref_target_name.lower()), family[0])
                matched_items.append({"item": exact, "qty": (extract_quantities(text) or [1])[0], "score": 95.0, "from_context": True})

    return {
        "matched_items": matched_items,
        "ambiguous_groups": ambiguous_groups,
        "quantities": extract_quantities(text),
        "sizes": sizes,
        **ref_info,
    }
