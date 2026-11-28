"""Deterministic Indian multilingual intent parser for Hinglish, Tenglish, and English."""

from __future__ import annotations

import os
import re
from typing import Any, Optional

from backend.noise_guard import evaluate_unrecognized_command


TENGLISH_MARKERS = (
    "cheppu",
    "cheppandi",
    "unnanu",
    "untanu",
    "daggara",
    "pampu",
    "avunu",
    "vaddu",
    "anna",
    "nenu",
    "lo ",
    "ki ",
    "ayindi",
    "ayyanu",
    "paisalu",
    "dabbulu",
    "nimishalu",
    "vandala",
    "vandalu",
    "yabhai",
    "moodu",
    "ayidu",
    "vadiley",
)

HINGLISH_MARKERS = (
    "hoon",
    "hun",
    "mein",
    "pe ",
    "paanch",
    "batao",
    "bol ",
    "bhej",
    "bhejo",
    "haan",
    "nahi",
    "bhaiya",
    "rupaye",
    "lagenge",
    "pahunch",
    "raha",
    "phasa",
    "chhod",
    "karo",
    "sau",
    "pachas",
    "teen",
    "das",
    "mat",
)

POSITIVE_CONFIRM_WORDS = {
    "yes",
    "yeah",
    "yep",
    "haan",
    "ha",
    "avunu",
    "send",
    "confirm",
    "ok",
    "okay",
    "done",
    "karo",
    "pampu",
}

NEGATIVE_CANCEL_WORDS = {
    "no",
    "cancel",
    "nahi",
    "vaddu",
    "stop",
    "abort",
    "nope",
    "mat bhejo",
}

IGNORE_WORDS = ("ignore", "dismiss", "skip", "chhod do", "vadiley")

CASH_TRIGGER_WORDS = (
    "log",
    "cash",
    "collected",
    "cod",
    "rupees",
    "rupee",
    "rs",
    "₹",
    "paisa",
    "paisalu",
    "dabbulu",
    "payment",
    "rupaye",
)

LOCATION_TRIGGER_PHRASES = (
    "live location",
    "share location",
    "share my location",
    "send my live location",
    "send live location",
    "location pampu",
    "location bhej",
    "where am i",
    "location",
    "eta",
)

REPLY_TRIGGER_WORDS = (
    "tell",
    "reply",
    "message",
    "whatsapp",
    "cheppu",
    "cheppandi",
    "bol",
    "batao",
    "send",
    "text",
)

SPOKEN_NUMBER_WORDS: dict[str, int] = {
    # English
    "zero": 0,
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
    "eleven": 11,
    "twelve": 12,
    "thirteen": 13,
    "fourteen": 14,
    "fifteen": 15,
    "sixteen": 16,
    "seventeen": 17,
    "eighteen": 18,
    "nineteen": 19,
    "twenty": 20,
    "thirty": 30,
    "forty": 40,
    "fifty": 50,
    "sixty": 60,
    "seventy": 70,
    "eighty": 80,
    "ninety": 90,
    # Hindi
    "ek": 1,
    "do": 2,
    "teen": 3,
    "chaar": 4,
    "char": 4,
    "paanch": 5,
    "panch": 5,
    "chhe": 6,
    "saat": 7,
    "aath": 8,
    "nau": 9,
    "das": 10,
    "bees": 20,
    "tees": 30,
    "chaalis": 40,
    "pachas": 50,
    "pachaas": 50,
    "saath": 60,
    "sattar": 70,
    "assi": 80,
    "nabbe": 90,
    # Telugu
    "oka": 1,
    "okati": 1,
    "rendu": 2,
    "moodu": 3,
    "naalugu": 4,
    "ayidu": 5,
    "aidu": 5,
    "aaru": 6,
    "edu": 7,
    "enimidi": 8,
    "tommidi": 9,
    "padi": 10,
    "iravai": 20,
    "muppai": 30,
    "nalabhai": 40,
    "yabhai": 50,
    "aravai": 60,
    "debbai": 70,
    "enabhai": 80,
    "tombai": 90,
}

HUNDRED_WORDS = {"hundred", "sau", "vandala", "vandalu", "vanda"}
THOUSAND_WORDS = {"thousand", "hazaar", "hazar", "veyi", "vela"}


def is_cloud_ai_configured() -> bool:
    """Return True only when an explicit external LLM API key and provider are configured."""
    api_key = os.environ.get("LLM_API_KEY", "").strip()
    provider = os.environ.get("LLM_PROVIDER", "none").strip().lower()
    return bool(api_key) and provider not in ("", "none")


def detect_language(text: str) -> str:
    """Detect English, Hinglish, Tenglish, Hindi, or Telugu from transcript text."""
    if not text:
        return "english"

    if re.search(r"[\u0C00-\u0C7F]", text):
        return "telugu"
    if re.search(r"[\u0900-\u097F]", text):
        return "hindi"

    padded = f" {text.lower()} "
    tenglish_hits = sum(1 for marker in TENGLISH_MARKERS if _marker_matches(padded, marker))
    hinglish_hits = sum(1 for marker in HINGLISH_MARKERS if _marker_matches(padded, marker))

    if tenglish_hits > 0 and tenglish_hits >= hinglish_hits:
        return "tenglish"
    if hinglish_hits > 0:
        return "hinglish"
    return "english"


def _marker_matches(padded_lower_text: str, marker: str) -> bool:
    """Match marker cleanly, respecting space-suffixed tokens like 'lo ' and 'pe '."""
    if marker.endswith(" "):
        return f" {marker}" in padded_lower_text
    return bool(re.search(rf"\b{re.escape(marker)}\b", padded_lower_text))


def _parse_spoken_number_tokens(tokens: list[str]) -> Optional[int]:
    """Convert a sequence of English/Hindi/Telugu number words into an integer."""
    if not tokens:
        return None

    # Handle shorthand Indian-English currency phrasing like "three fifty" -> 350
    if (
        len(tokens) == 2
        and tokens[0] in SPOKEN_NUMBER_WORDS
        and tokens[1] in SPOKEN_NUMBER_WORDS
        and 1 <= SPOKEN_NUMBER_WORDS[tokens[0]] <= 9
        and 10 <= SPOKEN_NUMBER_WORDS[tokens[1]] <= 90
    ):
        return SPOKEN_NUMBER_WORDS[tokens[0]] * 100 + SPOKEN_NUMBER_WORDS[tokens[1]]

    total = 0
    current = 0
    matched_any = False

    for token in tokens:
        if token == "and":
            continue
        if token in SPOKEN_NUMBER_WORDS:
            current += SPOKEN_NUMBER_WORDS[token]
            matched_any = True
        elif token in HUNDRED_WORDS:
            base = current if current > 0 else 1
            current = base * 100
            matched_any = True
        elif token in THOUSAND_WORDS:
            base = current if current > 0 else 1
            total += base * 1000
            current = 0
            matched_any = True

    if not matched_any:
        return None
    return total + current


def extract_rupee_amount(text: str) -> Optional[int]:
    """Extract an INR integer amount from digits or English/Hindi/Telugu spoken phrases."""
    if not text:
        return None

    lower = text.lower()

    # 1. Explicit currency digit patterns (e.g., "₹350", "Rs 350", "350 rupees", "cash 420")
    explicit_patterns = (
        r"(?:₹|rs\.?|inr)\s*(\d{1,6})\b",
        r"\b(\d{1,6})\s*(?:rupees?|rs\.?|inr|rupaye|dabbulu|paisalu)\b",
        r"\b(?:cash|cod|collected|log|amount|payment)\s+(?:of\s+)?(\d{1,6})\b",
    )
    for pattern in explicit_patterns:
        match = re.search(pattern, lower)
        if match:
            return int(match.group(1))

    # 2. Spoken word sequences (e.g., "three fifty", "paanch sau", "moodu vandala yabhai")
    words = re.findall(r"[a-z]+", lower)
    best_amount: Optional[int] = None
    idx = 0
    while idx < len(words):
        if (
            words[idx] in SPOKEN_NUMBER_WORDS
            or words[idx] in HUNDRED_WORDS
            or words[idx] in THOUSAND_WORDS
        ):
            end = idx
            while end < len(words) and (
                words[end] in SPOKEN_NUMBER_WORDS
                or words[end] in HUNDRED_WORDS
                or words[end] in THOUSAND_WORDS
                or words[end] == "and"
            ):
                end += 1
            span = words[idx:end]
            while span and span[-1] == "and":
                span.pop()
            parsed = _parse_spoken_number_tokens(span)
            if parsed and parsed > 0:
                if best_amount is None or parsed > best_amount:
                    best_amount = parsed
            idx = end
        else:
            idx += 1

    if best_amount is not None:
        return best_amount

    # 3. Standalone digits not preceded by flat/order/gate/minute indicators
    cleaned = re.sub(
        r"\b(?:flat|order|room|gate|block|sector|floor|apt|#)\s*#?\d+\b",
        "",
        lower,
    )
    cleaned = re.sub(r"\b\d+\s*(?:mins?|minutes?|nimishalu|km|km/h)\b", "", cleaned)
    fallback_digit = re.search(r"\b(\d{2,6})\b", cleaned)
    if fallback_digit:
        return int(fallback_digit.group(1))

    return None


def extract_cash_note(text: str, active_alert: Optional[dict[str, Any]] = None) -> str:
    """Extract a concise reference note such as 'Flat 302' or 'Order #4082'."""
    flat_match = re.search(r"\b(flat\s*\d+[a-z]?)\b", text, re.IGNORECASE)
    if flat_match:
        normalized = re.sub(r"\s+", " ", flat_match.group(1)).strip().title()
        return normalized

    order_match = re.search(r"\border\s*#?(\d+)\b", text, re.IGNORECASE)
    if order_match:
        return f"Order #{order_match.group(1)}"

    from_match = re.search(r"\bfrom\s+([A-Za-z0-9 ]{2,28})$", text.strip(), re.IGNORECASE)
    if from_match:
        return from_match.group(1).strip().title()

    if active_alert and active_alert.get("location_ref"):
        return str(active_alert["location_ref"])
    if active_alert and active_alert.get("sender"):
        return str(active_alert["sender"])
    return "Cash delivery"


def resolve_contact(
    text: str,
    contacts: list[dict[str, Any]],
    active_alert: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """Resolve a contact by alias, active alert context, or flag ambiguity."""
    lower = text.lower()

    # Check longest aliases first so "ravi customer" matches before "ravi"
    alias_pairs: list[tuple[str, dict[str, Any]]] = []
    for contact in contacts:
        for alias in contact.get("aliases", []):
            alias_pairs.append((alias.lower(), contact))
    alias_pairs.sort(key=lambda pair: len(pair[0]), reverse=True)

    for alias, contact in alias_pairs:
        if re.search(rf"\b{re.escape(alias)}\b", lower):
            return {"resolved": True, "contact": contact, "ambiguous": []}

    # Bare "ravi" without customer/brother qualifier
    if re.search(r"\bravi\b", lower):
        if active_alert and active_alert.get("sender") == "Ravi Customer":
            for contact in contacts:
                if contact["name"] == "Ravi Customer":
                    return {"resolved": True, "contact": contact, "ambiguous": []}
        return {
            "resolved": False,
            "contact": None,
            "ambiguous": ["Ravi Customer", "Ravi Brother"],
        }

    # No contact named, but active alert provides an implicit reply recipient
    if active_alert and active_alert.get("sender"):
        sender_name = active_alert["sender"]
        for contact in contacts:
            if contact["name"] == sender_name:
                return {"resolved": True, "contact": contact, "ambiguous": []}

    return {"resolved": False, "contact": None, "ambiguous": []}


def clean_reply_message(text: str, contact_name: Optional[str] = None) -> str:
    """Translate natural Hinglish/Tenglish street phrasing into a crisp reply."""
    cleaned = text.strip()
    lower = cleaned.lower()

    # Canonical Indian street phrasing templates
    if "signal" in lower and ("5" in lower or "paanch" in lower or "five" in lower or "ayidu" in lower):
        return "Stuck at the signal, reaching in 5 minutes."

    if "main gate" in lower and ("5" in lower or "five" in lower or "paanch" in lower or "ayidu" in lower):
        return "I will be at the main gate in 5 minutes."

    if "traffic" in lower and any(tok in lower for tok in ("stuck", "phasa", "ayyanu", "lo", "mein")):
        return "Stuck in traffic, reaching shortly."

    # Strip command prefixes and recipient mentions cleanly
    stripped = cleaned
    strip_patterns = [
        r"^(?:hey\s+|hi\s+)?(?:please\s+)?(?:tell|reply\s+to|reply|message|whatsapp|send\s+to|send|text)\s+",
        r"^(?:ravi\s+customer|ravi\s+brother|store\s+manager|ravi|mom|amma|mummy|manager)\s+(?:ki\s+cheppu|ki\s+cheppandi|ko\s+bol|ko\s+batao|ko\s+bhej|ko)\s+",
        r"^(?:ravi\s+customer|ravi\s+brother|store\s+manager|ravi|mom|amma|mummy|manager)\s+",
        r"^(?:that|ki|ko)\s+",
    ]
    for pattern in strip_patterns:
        stripped = re.sub(pattern, "", stripped, flags=re.IGNORECASE).strip()

    if contact_name:
        escaped_name = re.escape(contact_name)
        stripped = re.sub(rf"^(?:to\s+)?{escaped_name}\s*[:,-]?\s*", "", stripped, flags=re.IGNORECASE).strip()

    # Normalize common Hinglish / Tenglish time expressions
    replacements = (
        (r"\bpaanch\s+minute\b", "5 minutes"),
        (r"\bdas\s+minute\b", "10 minutes"),
        (r"\bayidu\s+nimishalu\b", "5 minutes"),
        (r"\bpadi\s+nimishalu\b", "10 minutes"),
        (r"\b(\d+)\s+min\b", r"\1 minutes"),
    )
    for pattern, repl in replacements:
        stripped = re.sub(pattern, repl, stripped, flags=re.IGNORECASE)

    if not stripped:
        stripped = "On my way, reaching shortly"

    stripped = stripped[0].upper() + stripped[1:]
    if stripped[-1] not in ".!?":
        stripped += "."
    return stripped


def build_short_confirmation(contact_name: str, message_text: str) -> str:
    """Keep spoken confirmation under 10 words for fast hands-free acknowledgment."""
    short = message_text.rstrip(".")
    words = short.split()
    if len(words) > 4:
        # Preserve key time/place cue when summarizing long replies
        if "5 minutes" in short:
            short = "reaching in 5 minutes"
        elif "main gate" in short.lower():
            short = "at main gate soon"
        elif "traffic" in short.lower():
            short = "stuck in traffic"
        else:
            short = " ".join(words[:4])
    return f"Send to {contact_name}: {short}. Yes or Cancel?"


def match_confirmation_reply(text: str) -> Optional[str]:
    """Return 'confirm', 'cancel', or None if the utterance is not a confirmation."""
    lower = re.sub(r"[^\w\s]", "", (text or "").lower()).strip()
    if not lower:
        return None
    if lower in NEGATIVE_CANCEL_WORDS or any(
        re.search(rf"\b{re.escape(w)}\b", lower) for w in NEGATIVE_CANCEL_WORDS
    ):
        return "cancel"
    if lower in POSITIVE_CONFIRM_WORDS or any(
        re.search(rf"\b{re.escape(w)}\b", lower) for w in POSITIVE_CONFIRM_WORDS
    ):
        return "confirm"
    return None


def _has_any_token(lower_text: str, words: tuple[str, ...]) -> bool:
    """Check whether any keyword or symbol exists in lower_text."""
    for word in words:
        if word == "₹":
            if "₹" in lower_text:
                return True
        elif re.search(rf"\b{re.escape(word)}\b", lower_text):
            return True
    return False


def parse_intent(
    transcript: str,
    contacts: list[dict[str, Any]],
    active_alert: Optional[dict[str, Any]] = None,
    pending_action: Optional[dict[str, Any]] = None,
    pending_disambiguation: Optional[dict[str, Any]] = None,
    current_retries: int = 0,
) -> dict[str, Any]:
    """Parse a rider utterance into a structured RideVoice intent and spoken reply."""
    cleaned = (transcript or "").strip()
    lower = cleaned.lower()
    detected_language = detect_language(cleaned)

    # Priority 1: Pending contact disambiguation
    if pending_disambiguation:
        decision = match_confirmation_reply(cleaned)
        if decision == "cancel":
            return {
                "status": "cancelled",
                "intent": "cancel",
                "language": detected_language,
                "orb_state": "blue",
                "spoken_reply": "Cancelled.",
                "pending_action": None,
                "pending_disambiguation": None,
            }

        chosen_contact: Optional[dict[str, Any]] = None
        if any(k in lower for k in ("customer", "flat", "302")):
            chosen_contact = next((c for c in contacts if c["name"] == "Ravi Customer"), None)
        elif any(k in lower for k in ("brother", "anna", "bhai", "family")):
            chosen_contact = next((c for c in contacts if c["name"] == "Ravi Brother"), None)

        if chosen_contact:
            orig_transcript = pending_disambiguation.get("original_transcript", cleaned)
            orig_intent = pending_disambiguation.get("intent_type", "reply")
            if orig_intent == "share_location":
                action = {
                    "intent": "share_location",
                    "contact": chosen_contact["name"],
                    "eta_minutes": 12,
                    "tracking_url": "https://ridevoice.app/live/eta-12m",
                    "language": pending_disambiguation.get("language", detected_language),
                }
                return {
                    "status": "needs_confirmation",
                    "intent": "share_location",
                    "language": action["language"],
                    "orb_state": "amber",
                    "spoken_reply": f"Share live location with {chosen_contact['name']}. Yes or Cancel?",
                    "pending_action": action,
                    "pending_disambiguation": None,
                }

            message_text = clean_reply_message(orig_transcript, chosen_contact["name"])
            action = {
                "intent": "reply",
                "contact": chosen_contact["name"],
                "message_text": message_text,
                "language": pending_disambiguation.get("language", detected_language),
                "raw_transcript": orig_transcript,
            }
            return {
                "status": "needs_confirmation",
                "intent": "reply",
                "language": action["language"],
                "orb_state": "amber",
                "spoken_reply": build_short_confirmation(chosen_contact["name"], message_text),
                "pending_action": action,
                "pending_disambiguation": None,
            }

        return {
            "status": "needs_disambiguation",
            "intent": "disambiguate",
            "language": detected_language,
            "orb_state": "amber",
            "spoken_reply": "Ravi Customer or Ravi Brother?",
            "candidates": ["Ravi Customer", "Ravi Brother"],
            "pending_disambiguation": pending_disambiguation,
        }

    # Priority 2: Voice Yes / Cancel confirmation when pending_action is active
    if pending_action:
        decision = match_confirmation_reply(cleaned)
        if decision == "confirm":
            return {
                "status": "execute_confirmed",
                "intent": "confirm",
                "language": detected_language,
                "orb_state": "green",
                "spoken_reply": "",
            }
        if decision == "cancel":
            return {
                "status": "cancelled",
                "intent": "cancel",
                "language": detected_language,
                "orb_state": "blue",
                "spoken_reply": "Cancelled.",
            }

    # Priority 3: Ignore active alert
    if any(re.search(rf"\b{re.escape(w)}\b", lower) for w in IGNORE_WORDS):
        return {
            "status": "alert_ignored",
            "intent": "ignore_alert",
            "language": detected_language,
            "orb_state": "blue",
            "spoken_reply": "Alert ignored.",
        }

    # Priority 4: Flow C — Cash Log
    has_cash_keyword = _has_any_token(lower, CASH_TRIGGER_WORDS)
    extracted_amount = extract_rupee_amount(cleaned)
    if has_cash_keyword and extracted_amount is None and active_alert and active_alert.get("suggested_amount"):
        extracted_amount = int(active_alert["suggested_amount"])

    if has_cash_keyword and extracted_amount is not None and extracted_amount > 0:
        note = extract_cash_note(cleaned, active_alert)
        action = {
            "intent": "log_cash",
            "amount_inr": extracted_amount,
            "note": note,
            "raw_transcript": cleaned,
            "language": detected_language,
        }
        return {
            "status": "needs_confirmation",
            "intent": "log_cash",
            "language": detected_language,
            "orb_state": "amber",
            "spoken_reply": f"Log ₹{extracted_amount} from {note}. Yes or Cancel?",
            "pending_action": action,
            "amount_inr": extracted_amount,
            "note": note,
        }

    # Priority 5: Flow B — Share Location / ETA
    if any(phrase in lower for phrase in LOCATION_TRIGGER_PHRASES):
        contact_info = resolve_contact(cleaned, contacts, active_alert)
        if contact_info["ambiguous"]:
            disambig = {
                "candidates": contact_info["ambiguous"],
                "original_transcript": cleaned,
                "intent_type": "share_location",
                "language": detected_language,
            }
            return {
                "status": "needs_disambiguation",
                "intent": "disambiguate",
                "language": detected_language,
                "orb_state": "amber",
                "spoken_reply": "Ravi Customer or Ravi Brother?",
                "candidates": contact_info["ambiguous"],
                "pending_disambiguation": disambig,
            }

        target_name = contact_info["contact"]["name"] if contact_info["contact"] else "Mom"
        action = {
            "intent": "share_location",
            "contact": target_name,
            "eta_minutes": 12,
            "tracking_url": "https://ridevoice.app/live/eta-12m",
            "language": detected_language,
        }
        return {
            "status": "needs_confirmation",
            "intent": "share_location",
            "language": detected_language,
            "orb_state": "amber",
            "spoken_reply": f"Share live location with {target_name}. Yes or Cancel?",
            "pending_action": action,
        }

    # Priority 6: Flow A — Reply / Send Message
    has_reply_keyword = _has_any_token(lower, REPLY_TRIGGER_WORDS)
    contact_info = resolve_contact(cleaned, contacts, active_alert)
    if has_reply_keyword or contact_info["resolved"] or contact_info["ambiguous"]:
        if contact_info["ambiguous"]:
            disambig = {
                "candidates": contact_info["ambiguous"],
                "original_transcript": cleaned,
                "intent_type": "reply",
                "language": detected_language,
            }
            return {
                "status": "needs_disambiguation",
                "intent": "disambiguate",
                "language": detected_language,
                "orb_state": "amber",
                "spoken_reply": "Ravi Customer or Ravi Brother?",
                "candidates": contact_info["ambiguous"],
                "pending_disambiguation": disambig,
            }

        target_name = (
            contact_info["contact"]["name"]
            if contact_info["contact"]
            else (active_alert["sender"] if active_alert else "Ravi Customer")
        )
        message_text = clean_reply_message(cleaned, target_name)
        action = {
            "intent": "reply",
            "contact": target_name,
            "message_text": message_text,
            "language": detected_language,
            "raw_transcript": cleaned,
        }
        return {
            "status": "needs_confirmation",
            "intent": "reply",
            "language": detected_language,
            "orb_state": "amber",
            "spoken_reply": build_short_confirmation(target_name, message_text),
            "pending_action": action,
        }

    # Priority 7: Unrecognized fallback governed by NoiseGuard retry limit
    fallback = evaluate_unrecognized_command(current_retries)
    fallback["intent"] = "unknown"
    fallback["language"] = detected_language
    return fallback
