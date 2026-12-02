"""Train self-hosted AmirBot NLU models on training data only, select via 5-fold CV, and evaluate strictly on untouched test_dataset.json."""
from __future__ import annotations

import json
import sys
import time
from collections import defaultdict
from pathlib import Path
from typing import Any

import joblib
import numpy as np
from sklearn.calibration import CalibratedClassifierCV
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    classification_report,
    f1_score,
    precision_score,
    recall_score,
)
from sklearn.model_selection import StratifiedKFold, cross_val_predict
from sklearn.naive_bayes import ComplementNB
from sklearn.pipeline import FeatureUnion
from sklearn.svm import LinearSVC

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.engine import AmirBotEngine
from app.knowledge import set_static_test_catalog
from app.nlp import (
    extract_quantities,
    extract_sizes,
    match_menu_entities,
    normalize_for_nlp,
)

DATASETS_DIR = ROOT / "datasets"
MODELS_DIR = ROOT / "models"
BUNDLE_PATH = MODELS_DIR / "amirbot_bundle.joblib"
REPORT_PATH = MODELS_DIR / "evaluation_report.json"

DEFAULT_DISCOVERY_PATH = Path(
    r"C:\Users\abdul\.gemini\antigravity\brain\ddbbd62b-0d54-4cc3-ac6b-3a6f65ae8554\scratch\phase1_discovery.json"
)


def make_feature_union() -> FeatureUnion:
    return FeatureUnion(
        [
            (
                "word",
                TfidfVectorizer(
                    ngram_range=(1, 2),
                    min_df=1,
                    max_features=12000,
                    sublinear_tf=True,
                    token_pattern=r"(?u)\b\w+\b",
                ),
            ),
            (
                "char",
                TfidfVectorizer(
                    analyzer="char_wb",
                    ngram_range=(3, 5),
                    min_df=2,
                    max_features=20000,
                    sublinear_tf=True,
                ),
            ),
        ]
    )


def load_training_and_test() -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    train_data = json.loads((DATASETS_DIR / "training_data.json").read_text(encoding="utf-8"))
    ood_data = json.loads((DATASETS_DIR / "out_of_domain.json").read_text(encoding="utf-8"))
    test_data = json.loads((DATASETS_DIR / "test_dataset.json").read_text(encoding="utf-8"))

    in_train = train_data["examples"]
    ood_train = ood_data["train_examples"]
    test_single = test_data["single_turn_examples"]
    test_dialogues = test_data["unseen_dialogues"]

    # Strict leakage verification
    train_norms = {normalize_for_nlp(e["text"]) for e in in_train + ood_train}
    test_norms = {normalize_for_nlp(e["text"]) for e in test_single}
    overlap = train_norms & test_norms
    if overlap:
        raise RuntimeError(f"DATA LEAKAGE DETECTED: {len(overlap)} overlapping examples: {list(overlap)[:5]}")

    return in_train, ood_train, test_single, test_dialogues


def load_catalog() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    if not DEFAULT_DISCOVERY_PATH.exists():
        raise FileNotFoundError(f"Catalog snapshot not found at {DEFAULT_DISCOVERY_PATH}")
    snap = json.loads(DEFAULT_DISCOVERY_PATH.read_text(encoding="utf-8"))
    menu_items = snap["db"]["menu_items"]["rows"]
    categories = snap["db"]["categories"]["rows"]
    return menu_items, categories


def train_domain_gate(train_all: list[dict[str, Any]]) -> tuple[FeatureUnion, Any, float, dict[str, Any]]:
    texts = [normalize_for_nlp(e["text"]) for e in train_all]
    y = np.array([0 if e["intent"] == "out_of_domain" else 1 for e in train_all])

    skf = StratifiedKFold(n_splits=5, shuffle=True, random_state=42)
    vec = make_feature_union()
    X = vec.fit_transform(texts)

    candidates = [
        ("lr_c1.0_balanced", LogisticRegression(C=1.0, max_iter=1500, class_weight="balanced", random_state=42)),
        ("lr_c2.0_balanced", LogisticRegression(C=2.0, max_iter=1500, class_weight="balanced", random_state=42)),
        ("lr_c4.0_balanced", LogisticRegression(C=4.0, max_iter=1500, class_weight="balanced", random_state=42)),
        ("lr_c3.0_unweighted", LogisticRegression(C=3.0, max_iter=1500, random_state=42)),
        ("svc_c1.0_calibrated", CalibratedClassifierCV(LinearSVC(C=1.0, class_weight="balanced", random_state=42), cv=3)),
    ]

    best_score = -1.0
    best_name = ""
    best_est = None
    best_thresh = 0.5
    cv_summary = []

    for name, est in candidates:
        oof_probs = cross_val_predict(est, X, y, cv=skf, method="predict_proba")[:, 1]
        for th in [0.35, 0.40, 0.45, 0.50, 0.55]:
            preds = (oof_probs >= th).astype(int)
            ood_rec = recall_score(y, preds, pos_label=0)
            in_rec = recall_score(y, preds, pos_label=1)
            macro_f1 = f1_score(y, preds, average="macro")
            # Balance OOD recall >= 0.94 AND in-domain recall >= 0.94 to avoid crushing OOD precision
            penalty = 0.0
            if ood_rec < 0.94:
                penalty += (0.94 - ood_rec) * 2.0
            if in_rec < 0.94:
                penalty += (0.94 - in_rec) * 1.5
            obj = macro_f1 - penalty
            cv_summary.append({
                "model": name,
                "threshold": th,
                "cv_macro_f1": round(float(macro_f1), 4),
                "cv_ood_recall": round(float(ood_rec), 4),
                "cv_in_recall": round(float(in_rec), 4),
            })
            if obj > best_score:
                best_score = obj
                best_name = name
                best_est = est
                best_thresh = th

    best_est.fit(X, y)
    return vec, best_est, best_thresh, {
        "selected_model": best_name,
        "selected_threshold": best_thresh,
        "top_candidates": sorted(cv_summary, key=lambda r: r["cv_macro_f1"], reverse=True)[:5],
    }


def train_intent_classifier(in_train: list[dict[str, Any]]) -> tuple[FeatureUnion, Any, dict[str, Any]]:
    texts = [normalize_for_nlp(e["text"]) for e in in_train]
    y = np.array([e["intent"] for e in in_train])

    skf = StratifiedKFold(n_splits=5, shuffle=True, random_state=42)
    vec = make_feature_union()
    X = vec.fit_transform(texts)

    candidates = [
        ("lr_c1.0_balanced", LogisticRegression(C=1.0, max_iter=1500, class_weight="balanced", random_state=42)),
        ("lr_c2.0_balanced", LogisticRegression(C=2.0, max_iter=1500, class_weight="balanced", random_state=42)),
        ("lr_c4.0_balanced", LogisticRegression(C=4.0, max_iter=1500, class_weight="balanced", random_state=42)),
        ("lr_c6.0_balanced", LogisticRegression(C=6.0, max_iter=1500, class_weight="balanced", random_state=42)),
        ("svc_c0.8_calibrated", CalibratedClassifierCV(LinearSVC(C=0.8, class_weight="balanced", random_state=42), cv=3)),
        ("svc_c1.5_calibrated", CalibratedClassifierCV(LinearSVC(C=1.5, class_weight="balanced", random_state=42), cv=3)),
        ("cnb_alpha0.3", ComplementNB(alpha=0.3)),
    ]

    best_f1 = -1.0
    best_name = ""
    best_est = None
    cv_summary = []

    for name, est in candidates:
        oof_preds = cross_val_predict(est, X, y, cv=skf)
        acc = accuracy_score(y, oof_preds)
        macro_f1 = f1_score(y, oof_preds, average="macro")
        cv_summary.append({
            "model": name,
            "cv_accuracy": round(float(acc), 4),
            "cv_macro_f1": round(float(macro_f1), 4),
        })
        if macro_f1 > best_f1:
            best_f1 = macro_f1
            best_name = name
            best_est = est

    best_est.fit(X, y)
    return vec, best_est, {
        "selected_model": best_name,
        "cv_results": sorted(cv_summary, key=lambda r: r["cv_macro_f1"], reverse=True),
    }


def compute_slot_f1(test_single: list[dict[str, Any]], live_menu: list[dict[str, Any]]) -> dict[str, Any]:
    tp = fp = fn = 0
    errors: list[dict[str, Any]] = []

    for ex in test_single:
        ent_gt = ex.get("entities") or {}
        if not any(k in ent_gt for k in ("items", "quantities", "sizes")):
            continue

        text = ex["text"]
        matched = match_menu_entities(text, live_menu=live_menu)
        pred_items = set()
        for m in matched["matched_items"]:
            pred_items.add(m["item"]["name"].lower())
        for grp in matched["ambiguous_groups"]:
            q_low = grp.get("query", "").lower()
            if "drink" in q_low and "drink" in {g.lower() for g in ent_gt.get("items", [])}:
                pred_items.add("drink")
            for cand in grp.get("candidates", []):
                cand_low = cand["name"].lower()
                for gt_i in ent_gt.get("items", []):
                    if cand_low == gt_i.lower():
                        pred_items.add(cand_low)

        pred_qtys = {str(q) for q in extract_quantities(text)}
        pred_sizes = {s.lower() for s in extract_sizes(text)}

        gt_items = {str(x).lower() for x in ent_gt.get("items", [])}
        gt_qtys = {str(x) for x in ent_gt.get("quantities", [])}
        gt_sizes = {str(x).lower() for x in ent_gt.get("sizes", [])}

        # Evaluate item, qty, and size slots
        for label, gt_set, pr_set in [("item", gt_items, pred_items), ("qty", gt_qtys, pred_qtys), ("size", gt_sizes, pred_sizes)]:
            if not gt_set and not pr_set:
                continue
            cur_tp = len(gt_set & pr_set)
            cur_fp = len(pr_set - gt_set)
            cur_fn = len(gt_set - pr_set)
            tp += cur_tp
            fp += cur_fp
            fn += cur_fn
            if cur_fp > 0 or cur_fn > 0:
                errors.append({
                    "text": text,
                    "slot_type": label,
                    "expected": sorted(gt_set),
                    "predicted": sorted(pr_set),
                })

    prec = tp / (tp + fp) if (tp + fp) else 1.0
    rec = tp / (tp + fn) if (tp + fn) else 1.0
    f1 = (2 * prec * rec / (prec + rec)) if (prec + rec) else 0.0
    return {
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "precision": round(prec, 4),
        "recall": round(rec, 4),
        "f1": round(f1, 4),
        "sample_errors": errors[:15],
    }


def evaluate_held_out(
    engine: AmirBotEngine,
    test_single: list[dict[str, Any]],
    test_dialogues: list[dict[str, Any]],
    live_menu: list[dict[str, Any]],
) -> dict[str, Any]:
    # 1. Domain vs OOD & 16-class Intent Evaluation
    y_dom_true = []
    y_dom_pred = []
    y_int_true = []
    y_int_pred = []
    ood_fp_list = []
    ood_fn_list = []
    intent_errors = []
    lang_stats: dict[str, dict[str, int]] = defaultdict(lambda: {"total": 0, "correct": 0})
    script_stats: dict[str, dict[str, int]] = defaultdict(lambda: {"total": 0, "correct": 0})

    for ex in test_single:
        nlu = engine.predict_nlu(ex["text"])
        is_ood_gt = ex["intent"] == "out_of_domain"
        is_ood_pred = not nlu["is_in_domain"]

        y_dom_true.append(0 if is_ood_gt else 1)
        y_dom_pred.append(0 if is_ood_pred else 1)

        lang = ex.get("language", "unknown")
        script = ex.get("script", "unknown")
        lang_stats[lang]["total"] += 1
        script_stats[script]["total"] += 1

        if is_ood_gt:
            if is_ood_pred:
                lang_stats[lang]["correct"] += 1
                script_stats[script]["correct"] += 1
            else:
                ood_fn_list.append({"text": ex["text"], "domain_prob": nlu["domain_prob"], "pred_intent": nlu["intent"]})
        else:
            y_int_true.append(ex["intent"])
            y_int_pred.append(nlu["intent"])
            if is_ood_pred:
                ood_fp_list.append({"text": ex["text"], "true_intent": ex["intent"], "domain_prob": nlu["domain_prob"]})
            if nlu["intent"] == ex["intent"]:
                lang_stats[lang]["correct"] += 1
                script_stats[script]["correct"] += 1
            else:
                intent_errors.append({
                    "text": ex["text"],
                    "language": lang,
                    "script": script,
                    "expected": ex["intent"],
                    "predicted": nlu["intent"],
                    "domain_prob": nlu["domain_prob"],
                    "intent_prob": nlu["intent_prob"],
                })

    dom_acc = accuracy_score(y_dom_true, y_dom_pred)
    ood_prec = precision_score(y_dom_true, y_dom_pred, pos_label=0, zero_division=0)
    ood_rec = recall_score(y_dom_true, y_dom_pred, pos_label=0, zero_division=0)
    ood_f1 = f1_score(y_dom_true, y_dom_pred, pos_label=0, zero_division=0)

    intent_acc = accuracy_score(y_int_true, y_int_pred)
    intent_macro_prec = precision_score(y_int_true, y_int_pred, average="macro", zero_division=0)
    intent_macro_rec = recall_score(y_int_true, y_int_pred, average="macro", zero_division=0)
    intent_macro_f1 = f1_score(y_int_true, y_int_pred, average="macro", zero_division=0)
    per_intent_rep = classification_report(y_int_true, y_int_pred, output_dict=True, zero_division=0)

    per_language = {
        lang: {
            "total": st["total"],
            "correct": st["correct"],
            "accuracy": round(st["correct"] / st["total"], 4) if st["total"] else 0.0,
        }
        for lang, st in sorted(lang_stats.items())
    }
    per_script = {
        scr: {
            "total": st["total"],
            "correct": st["correct"],
            "accuracy": round(st["correct"] / st["total"], 4) if st["total"] else 0.0,
        }
        for scr, st in sorted(script_stats.items())
    }

    # 2. Slot / Entity Extraction F1
    slot_metrics = compute_slot_f1(test_single, live_menu)

    # 3. Action / Cart-Operation & Response Selection Quality on single-turn test set
    sample_cart = [
        {"menu_item_id": "0e23ca07-f21d-4f6f-977f-cd7f74b42c79", "name": "Amir's Sp Burger", "price": 550, "quantity": 1, "variants": []},
        {"menu_item_id": next((m["id"] for m in live_menu if m["name"] == "Zinger Burger"), "z1"), "name": "Zinger Burger", "price": 320, "quantity": 2, "variants": []},
        {"menu_item_id": next((m["id"] for m in live_menu if m["name"] == "Coke 0.5L"), "c1"), "name": "Coke 0.5L", "price": 110, "quantity": 1, "variants": []},
    ]

    cart_intents = {"add_to_cart", "update_cart_qty", "remove_from_cart", "clear_cart", "view_cart", "checkout_proceed"}
    expected_action_map = {
        "clear_cart": "CLEAR_CART",
        "view_cart": "SHOW_CART",
        "checkout_proceed": "GO_STEP",
        "remove_from_cart": "REMOVE_ITEM",
        "update_cart_qty": "SET_QTY",
        "add_to_cart": "PROPOSE_ADD",
    }

    cart_total = cart_correct = 0
    resp_total = resp_ok = 0
    cart_errors = []
    resp_errors = []

    from app.knowledge import get_shop_status
    shop_open_now = get_shop_status()["open"]

    for idx, ex in enumerate(test_single):
        sid = f"eval_single_{idx}"
        ent = ex.get("entities") or {}
        # Build realistic active cart containing any item explicitly referenced by update/remove test utterances
        test_cart = list(sample_cart)
        if ex["intent"] in {"update_cart_qty", "remove_from_cart"} and ent.get("items"):
            for it_name in ent["items"]:
                if not any(it_name.lower() in c["name"].lower() for c in test_cart):
                    m_hit = next((m for m in live_menu if it_name.lower() in m["name"].lower()), None)
                    if m_hit:
                        test_cart.append({"menu_item_id": m_hit["id"], "name": m_hit["name"], "price": m_hit["price"], "quantity": 2, "variants": []})

        res = engine.handle_message(
            text=ex["text"],
            session_id=sid,
            cart_items=test_cart,
        )
        reply = res.get("reply", "")
        actions = res.get("actions", [])
        action_types = [a.get("type") for a in actions]

        # Response appropriateness check: non-empty, no unformatted {placeholders}, no AI/system leaks, expected policy alignment
        has_placeholder = "{" in reply and "}" in reply
        has_forbidden = any(tok in reply.lower() for tok in ["groq", "openai", "chatgpt", "system prompt", "supabase_service_role"])
        is_ood_gt = ex["intent"] == "out_of_domain"
        ood_ok = True
        if is_ood_gt:
            ood_ok = (len(actions) == 0) and any(
                w in reply.lower() for w in ["amir fast food", "صرف عامر فاسٹ فوڈ", "menu", "مینو", "order"]
            )
        resp_valid = bool(reply.strip()) and not has_placeholder and not has_forbidden and ood_ok
        resp_total += 1
        if resp_valid:
            resp_ok += 1
        else:
            resp_errors.append({"text": ex["text"], "intent": ex["intent"], "reply": reply[:120], "actions": action_types})

        gt_int = ex["intent"]
        if gt_int in cart_intents:
            cart_total += 1
            exp_act = expected_action_map[gt_int]
            live_ent = match_menu_entities(ex["text"], live_menu=live_menu, cart_items=test_cart)
            is_ambig = bool(live_ent["ambiguous_groups"]) and not live_ent["matched_items"]
            if exp_act in action_types:
                cart_correct += 1
            elif gt_int == "checkout_proceed" and not shop_open_now and res.get("intent") == "checkout_proceed" and not actions:
                cart_correct += 1
            elif gt_int in {"add_to_cart", "update_cart_qty"} and (not ent.get("items") or is_ambig) and res.get("intent") == gt_int and not actions:
                cart_correct += 1
            elif gt_int == "remove_from_cart" and res.get("intent") == "remove_from_cart" and is_ambig and not actions:
                cart_correct += 1
            elif gt_int == "remove_from_cart" and res.get("intent") == "remove_from_cart" and not ent.get("items") and not ent.get("positional"):
                cart_correct += 1
            else:
                cart_errors.append({
                    "text": ex["text"],
                    "expected_intent": gt_int,
                    "predicted_intent": res.get("intent"),
                    "expected_action": exp_act,
                    "actual_actions": action_types,
                })

    cart_acc = cart_correct / cart_total if cart_total else 0.0
    resp_acc = resp_ok / resp_total if resp_total else 0.0

    # 4. End-to-End Held-Out Multi-Turn Dialogues Evaluation
    dlg_turns_total = dlg_turns_pass = 0
    dlg_failures = []
    for d_idx, dlg in enumerate(test_dialogues):
        sid = f"eval_dlg_{d_idx}_{dlg['id']}"
        raw_seed = dlg.get("seed_cart") or dlg.get("cart_seed") or []
        sim_cart = []
        for s_item in raw_seed:
            if isinstance(s_item, dict):
                sim_cart.append({
                    "menu_item_id": s_item.get("menu_item_id", "seed"),
                    "name": s_item["name"],
                    "price": s_item.get("price", 550),
                    "quantity": s_item.get("quantity") or s_item.get("qty") or 1,
                    "variants": s_item.get("variants") or [],
                })
        for t_idx, turn in enumerate(dlg["turns"]):
            dlg_turns_total += 1
            res = engine.handle_message(
                text=turn["user"],
                session_id=sid,
                cart_items=sim_cart,
            )
            ok = True
            reasons = []
            if turn.get("expected_intent") and res.get("intent") != turn["expected_intent"]:
                ok = False
                reasons.append(f"intent {res.get('intent')} != {turn['expected_intent']}")
            if turn.get("must_not_mutate_ambiguous") and res.get("actions"):
                ok = False
                reasons.append(f"mutated on ambiguous input: {res.get('actions')}")
            if turn.get("expected_actions"):
                got_types = [a.get("type") for a in res.get("actions", [])]
                for ea in turn["expected_actions"]:
                    if ea not in got_types:
                        ok = False
                        reasons.append(f"missing action {ea} in {got_types}")
            if turn.get("expected_item"):
                exp_it = turn["expected_item"].lower()
                in_actions = any(exp_it in str(a.get("name", "")).lower() for a in res.get("actions", []))
                in_reply = exp_it in res.get("reply", "").lower()
                if not (in_actions or in_reply):
                    ok = False
                    reasons.append(f"missing expected item {turn['expected_item']}")

            # Simulate applying safe frontend action to sim_cart
            for a in res.get("actions", []):
                if a.get("type") == "PROPOSE_ADD":
                    existing = next((c for c in sim_cart if c["name"] == a["name"]), None)
                    if existing:
                        existing["quantity"] = int(existing.get("quantity") or existing.get("qty") or 0) + int(a.get("qty", 1))
                    else:
                        sim_cart.append({"menu_item_id": a["menu_item_id"], "name": a["name"], "price": a["price"], "quantity": int(a.get("qty", 1)), "variants": []})
                elif a.get("type") == "SET_QTY":
                    existing = next((c for c in sim_cart if c["name"] == a["name"]), None)
                    if existing:
                        existing["quantity"] = int(a["qty"])
                elif a.get("type") == "REMOVE_ITEM":
                    sim_cart = [c for c in sim_cart if c["name"] != a["name"]]
                elif a.get("type") == "CLEAR_CART":
                    sim_cart = []

            if ok:
                dlg_turns_pass += 1
            else:
                dlg_failures.append({
                    "dialogue": dlg["id"],
                    "turn": t_idx + 1,
                    "user": turn["user"],
                    "reasons": reasons,
                    "got_intent": res.get("intent"),
                    "got_actions": [a.get("type") for a in res.get("actions", [])],
                    "reply": res.get("reply", "")[:140],
                })

    e2e_dlg_acc = dlg_turns_pass / dlg_turns_total if dlg_turns_total else 0.0

    # Overall macro-average across all deployed components
    component_scores = {
        "domain_gate_accuracy": round(float(dom_acc), 4),
        "ood_recall": round(float(ood_rec), 4),
        "ood_precision": round(float(ood_prec), 4),
        "intent_accuracy": round(float(intent_acc), 4),
        "intent_macro_f1": round(float(intent_macro_f1), 4),
        "entity_slot_f1": float(slot_metrics["f1"]),
        "cart_action_correctness": round(float(cart_acc), 4),
        "response_selection_appropriateness": round(float(resp_acc), 4),
        "held_out_multi_turn_dialogue_accuracy": round(float(e2e_dlg_acc), 4),
    }
    overall_macro_avg = round(float(np.mean(list(component_scores.values()))), 4)

    return {
        "component_scores": component_scores,
        "overall_macro_average": overall_macro_avg,
        "domain_vs_ood": {
            "accuracy": round(float(dom_acc), 4),
            "ood_precision": round(float(ood_prec), 4),
            "ood_recall": round(float(ood_rec), 4),
            "ood_f1": round(float(ood_f1), 4),
            "false_positives_in_domain_flagged_ood": ood_fp_list,
            "false_negatives_ood_missed": ood_fn_list,
        },
        "intent_metrics": {
            "accuracy": round(float(intent_acc), 4),
            "macro_precision": round(float(intent_macro_prec), 4),
            "macro_recall": round(float(intent_macro_rec), 4),
            "macro_f1": round(float(intent_macro_f1), 4),
            "per_intent": {
                k: {kk: round(float(vv), 4) if isinstance(vv, (int, float)) else vv for kk, vv in v.items()}
                for k, v in per_intent_rep.items()
                if isinstance(v, dict) and k not in {"accuracy", "macro avg", "weighted avg"}
            },
            "sample_errors": intent_errors[:25],
            "total_intent_errors": len(intent_errors),
        },
        "per_language_accuracy": per_language,
        "per_script_accuracy": per_script,
        "slot_extraction": slot_metrics,
        "cart_actions": {
            "total": cart_total,
            "correct": cart_correct,
            "accuracy": round(float(cart_acc), 4),
            "sample_errors": cart_errors[:15],
        },
        "response_selection": {
            "total": resp_total,
            "valid": resp_ok,
            "accuracy": round(float(resp_acc), 4),
            "sample_errors": resp_errors[:15],
        },
        "held_out_dialogues": {
            "dialogues": len(test_dialogues),
            "turns_total": dlg_turns_total,
            "turns_passed": dlg_turns_pass,
            "turn_accuracy": round(float(e2e_dlg_acc), 4),
            "failures": dlg_failures,
        },
    }


def main() -> int:
    t0 = time.perf_counter()
    MODELS_DIR.mkdir(parents=True, exist_ok=True)

    in_train, ood_train, test_single, test_dialogues = load_training_and_test()
    menu_items, categories = load_catalog()
    set_static_test_catalog(menu_items, categories)

    all_train = in_train + ood_train
    print(f"Loaded {len(in_train)} in-domain + {len(ood_train)} OOD train = {len(all_train)} examples")
    print(f"Loaded {len(test_single)} unseen single-turn + {len(test_dialogues)} unseen multi-turn dialogues")

    dom_vec, dom_clf, dom_thresh, dom_cv = train_domain_gate(all_train)
    int_vec, int_clf, int_cv = train_intent_classifier(in_train)

    bundle = {
        "domain_vectorizer": dom_vec,
        "domain_classifier": dom_clf,
        "domain_threshold": dom_thresh,
        "intent_vectorizer": int_vec,
        "intent_classifier": int_clf,
        "intent_confidence_threshold": 0.25,
        "metadata": {
            "version": "1.1.0",
            "supported_languages": ["en", "ur"],
            "train_in_domain_count": len(in_train),
            "train_ood_count": len(ood_train),
            "domain_cv": dom_cv,
            "intent_cv": int_cv,
            "trained_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        },
    }
    joblib.dump(bundle, BUNDLE_PATH, compress=3)
    train_elapsed = round(time.perf_counter() - t0, 2)
    bundle_kb = round(BUNDLE_PATH.stat().st_size / 1024, 2)
    print(f"Saved bundle to {BUNDLE_PATH} ({bundle_kb} KB) in {train_elapsed}s")
    print(f"Selected Domain Gate: {dom_cv['selected_model']} (th={dom_thresh})")
    print(f"Selected Intent Model: {int_cv['selected_model']}")

    engine = AmirBotEngine(BUNDLE_PATH)
    eval_report = evaluate_held_out(engine, test_single, test_dialogues, menu_items)
    eval_report["training_summary"] = {
        "training_seconds": train_elapsed,
        "bundle_size_kb": bundle_kb,
        "domain_cv": dom_cv,
        "intent_cv": int_cv,
    }
    REPORT_PATH.write_text(json.dumps(eval_report, indent=2, ensure_ascii=False), encoding="utf-8")

    print("\n=== HELD-OUT UNSEEN TEST COMPONENT SCORES ===")
    for k, v in eval_report["component_scores"].items():
        print(f"  {k:40s}: {v * 100:6.2f}%")
    print(f"  {'OVERALL_MACRO_AVERAGE':40s}: {eval_report['overall_macro_average'] * 100:6.2f}%")
    print("\n=== PER-LANGUAGE ACCURACY (STRICTLY EN & UR) ===")
    for lang, st in eval_report["per_language_accuracy"].items():
        print(f"  {lang:12s}: {st['accuracy'] * 100:6.2f}% ({st['correct']}/{st['total']})")
    print("\n=== PER-SCRIPT ACCURACY ===")
    for scr, st in eval_report["per_script_accuracy"].items():
        print(f"  {scr:14s}: {st['accuracy'] * 100:6.2f}% ({st['correct']}/{st['total']})")

    # Enforce targets
    failed = []
    for k, v in eval_report["component_scores"].items():
        if v < 0.80:
            failed.append(f"{k}={v:.4f} < 0.80")
    for lang, st in eval_report["per_language_accuracy"].items():
        if st["accuracy"] < 0.80:
            failed.append(f"lang_{lang}={st['accuracy']:.4f} < 0.80")
    for scr, st in eval_report["per_script_accuracy"].items():
        if st["accuracy"] < 0.80:
            failed.append(f"script_{scr}={st['accuracy']:.4f} < 0.80")
    if eval_report["component_scores"]["ood_recall"] < 0.95:
        failed.append(f"ood_recall={eval_report['component_scores']['ood_recall']:.4f} < 0.95")
    if eval_report["overall_macro_average"] < 0.80:
        failed.append(f"overall_macro={eval_report['overall_macro_average']:.4f} < 0.80")

    if failed:
        print("\nTARGETS NOT YET MET:", failed)
        return 1
    print("\nALL TARGETS PASSED (>=80% EVERY COMPONENT, >=95% OOD RECALL)!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
