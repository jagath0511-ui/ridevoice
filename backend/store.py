"""Thread-safe in-memory session state for RideVoice."""

from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timezone
from threading import RLock
from typing import Any, Optional
from uuid import uuid4


PRESET_CONTACTS: list[dict[str, Any]] = [
    {
        "id": "mom",
        "name": "Mom",
        "aliases": ["mom", "amma", "mother", "mummy"],
        "role": "Family",
        "phone": "+91 98480 11223",
        "preferred_language": "tenglish",
    },
    {
        "id": "ravi_customer",
        "name": "Ravi Customer",
        "aliases": ["ravi customer", "customer ravi", "flat 302", "ravi 302"],
        "role": "Customer (Flat 302)",
        "phone": "+91 98765 43210",
        "preferred_language": "hinglish",
    },
    {
        "id": "ravi_brother",
        "name": "Ravi Brother",
        "aliases": ["ravi brother", "brother ravi", "ravi anna", "ravi bhai"],
        "role": "Family",
        "phone": "+91 98490 55443",
        "preferred_language": "hinglish",
    },
    {
        "id": "store_manager",
        "name": "Store Manager",
        "aliases": ["store manager", "manager", "hub manager", "supervisor"],
        "role": "Hub Lead",
        "phone": "+91 90001 77889",
        "preferred_language": "english",
    },
]


ALERT_TEMPLATES: dict[str, dict[str, Any]] = {
    "whatsapp": {
        "alert_type": "whatsapp",
        "channel": "WhatsApp",
        "sender_id": "ravi_customer",
        "sender": "Ravi Customer",
        "title": "WhatsApp from Ravi Customer",
        "body": "Where are you? Gate is closing soon.",
        "spoken_summary": "WhatsApp from Ravi Customer: Where are you? Say Reply or Ignore.",
        "suggested_amount": None,
        "location_ref": "Flat 302",
    },
    "delivery": {
        "alert_type": "delivery",
        "channel": "Delivery COD",
        "sender_id": "ravi_customer",
        "sender": "Ravi Customer",
        "title": "Order #4082 • Flat 302 COD",
        "body": "Order #4082 delivered to Flat 302. Cash on delivery ₹350.",
        "spoken_summary": "Delivery alert for Flat 302: ₹350 cash. Say Log Cash or Ignore.",
        "suggested_amount": 350,
        "location_ref": "Flat 302",
    },
    "call": {
        "alert_type": "call",
        "channel": "Missed Call",
        "sender_id": "mom",
        "sender": "Mom",
        "title": "Missed Call from Mom",
        "body": "Missed call from Mom — checking if you reached safely.",
        "spoken_summary": "Missed call from Mom. Say Share Location, Reply, or Ignore.",
        "suggested_amount": None,
        "location_ref": None,
    },
}


def _now_iso() -> str:
    """Return a clean local/UTC timestamp string for ledger and message logs."""
    return datetime.now(timezone.utc).strftime("%H:%M:%S UTC")


class RideStore:
    """Thread-safe in-memory session state for the active rider shift."""

    def __init__(self) -> None:
        self._lock = RLock()
        self.contacts: list[dict[str, Any]] = deepcopy(PRESET_CONTACTS)
        self.ride_mode_active: bool = False
        self.preferred_language: str = "auto"
        self.active_alert: Optional[dict[str, Any]] = None
        self.pending_action: Optional[dict[str, Any]] = None
        self.pending_disambiguation: Optional[dict[str, Any]] = None
        self.retry_count: int = 0
        self.paused_for_safety: bool = False
        self.shift_cash_total: int = 0
        self.cash_ledger: list[dict[str, Any]] = []
        self.sent_messages: list[dict[str, Any]] = []
        self.event_log: list[dict[str, Any]] = []

    def reset(self) -> dict[str, Any]:
        """Reset all mutable shift state back to clean initial defaults."""
        with self._lock:
            self.contacts = deepcopy(PRESET_CONTACTS)
            self.ride_mode_active = False
            self.preferred_language = "auto"
            self.active_alert = None
            self.pending_action = None
            self.pending_disambiguation = None
            self.retry_count = 0
            self.paused_for_safety = False
            self.shift_cash_total = 0
            self.cash_ledger = []
            self.sent_messages = []
            self.event_log = []
            self._append_event("system", "Session reset to clean shift defaults.")
            return self.get_state()

    def _append_event(self, kind: str, summary: str) -> None:
        """Append a bounded event log entry while holding the lock."""
        self.event_log.insert(
            0,
            {
                "id": uuid4().hex[:8],
                "kind": kind,
                "summary": summary,
                "timestamp": _now_iso(),
            },
        )
        if len(self.event_log) > 30:
            self.event_log = self.event_log[:30]

    def log_event(self, kind: str, summary: str) -> None:
        """Public thread-safe event logger."""
        with self._lock:
            self._append_event(kind, summary)

    def get_state(self) -> dict[str, Any]:
        """Return a consistent snapshot of the session state."""
        with self._lock:
            return {
                "ride_mode_active": self.ride_mode_active,
                "preferred_language": self.preferred_language,
                "active_alert": deepcopy(self.active_alert),
                "pending_action": deepcopy(self.pending_action),
                "pending_disambiguation": deepcopy(self.pending_disambiguation),
                "retry_count": self.retry_count,
                "paused_for_safety": self.paused_for_safety,
                "shift_cash_total": self.shift_cash_total,
                "cash_ledger": deepcopy(self.cash_ledger),
                "sent_messages": deepcopy(self.sent_messages),
                "contacts": deepcopy(self.contacts),
                "event_log": deepcopy(self.event_log),
            }

    def set_ride_mode(self, active: bool, language: Optional[str] = None) -> dict[str, Any]:
        """Toggle Ride Mode and reset safety-pause counters when started."""
        with self._lock:
            self.ride_mode_active = bool(active)
            if language:
                self.preferred_language = language
            if self.ride_mode_active:
                self.retry_count = 0
                self.paused_for_safety = False
                self._append_event(
                    "ride_mode",
                    f"Ride Mode started (language={self.preferred_language}).",
                )
            else:
                self._append_event("ride_mode", "Ride Mode stopped.")
            return self.get_state()

    def set_language(self, language: str) -> dict[str, Any]:
        """Update preferred speech language without altering active Ride Mode."""
        with self._lock:
            self.preferred_language = language
            self._append_event("language", f"Language set to {language}.")
            return self.get_state()

    def simulate_alert(self, alert_type: str) -> dict[str, Any]:
        """Create and store a simulated incoming rider alert."""
        template = ALERT_TEMPLATES.get(alert_type)
        if not template:
            raise ValueError(f"Unknown alert_type: {alert_type}")

        with self._lock:
            alert = deepcopy(template)
            alert["id"] = uuid4().hex[:8]
            alert["timestamp"] = _now_iso()
            self.active_alert = alert
            self.pending_disambiguation = None
            self._append_event("alert", f"Simulated {alert['channel']} alert from {alert['sender']}.")
            return deepcopy(alert)

    def dismiss_alert(self) -> None:
        """Clear the active incoming alert."""
        with self._lock:
            if self.active_alert:
                sender = self.active_alert.get("sender", "alert")
                self._append_event("alert", f"Dismissed alert from {sender}.")
            self.active_alert = None
            self.pending_action = None
            self.pending_disambiguation = None
            self.retry_count = 0

    def set_pending_action(self, action: Optional[dict[str, Any]]) -> None:
        """Store or clear a parsed intent awaiting rider confirmation."""
        with self._lock:
            self.pending_action = deepcopy(action)
            self.pending_disambiguation = None
            self.retry_count = 0
            self.paused_for_safety = False
            if action:
                self._append_event("pending", f"Awaiting confirmation for {action.get('intent')}.")

    def set_pending_disambiguation(self, data: Optional[dict[str, Any]]) -> None:
        """Store or clear contact disambiguation state."""
        with self._lock:
            self.pending_disambiguation = deepcopy(data)
            self.retry_count = 0
            self.paused_for_safety = False
            if data:
                candidates = ", ".join(data.get("candidates", []))
                self._append_event("disambiguate", f"Asked rider to choose: {candidates}.")

    def record_retry(self, retry_count: int, paused_for_safety: bool, reason: str) -> None:
        """Update consecutive retry counter and safety pause status."""
        with self._lock:
            self.retry_count = retry_count
            self.paused_for_safety = paused_for_safety
            self._append_event("noise_guard", f"{reason} (retries={retry_count}, paused={paused_for_safety}).")

    def reset_retries(self) -> None:
        """Reset consecutive noise/parse failure counters."""
        with self._lock:
            self.retry_count = 0
            self.paused_for_safety = False

    def execute_pending_action(self) -> dict[str, Any]:
        """Commit the currently queued pending_action and return execution summary."""
        with self._lock:
            if not self.pending_action:
                return {
                    "executed": False,
                    "spoken_reply": "Nothing pending to confirm.",
                    "orb_state": "blue",
                }

            action = deepcopy(self.pending_action)
            intent = action.get("intent")
            timestamp = _now_iso()

            if intent == "log_cash":
                amount = int(action["amount_inr"])
                note = action.get("note") or "Cash delivery"
                entry = {
                    "id": uuid4().hex[:8],
                    "amount_inr": amount,
                    "note": note,
                    "timestamp": timestamp,
                    "raw_transcript": action.get("raw_transcript", ""),
                }
                self.cash_ledger.insert(0, entry)
                self.shift_cash_total += amount
                self.pending_action = None
                self.active_alert = None
                self.retry_count = 0
                self._append_event("cash_logged", f"Logged ₹{amount} ({note}). Shift total: ₹{self.shift_cash_total}.")
                return {
                    "executed": True,
                    "intent": "log_cash",
                    "entry": entry,
                    "spoken_reply": f"Logged ₹{amount}. Shift total ₹{self.shift_cash_total}.",
                    "orb_state": "green",
                }

            if intent == "share_location":
                contact = action.get("contact") or "Mom"
                msg_entry = {
                    "id": uuid4().hex[:8],
                    "contact": contact,
                    "intent": "share_location",
                    "message_text": f"Live location shared (ETA {action.get('eta_minutes', 12)} mins): {action.get('tracking_url')}",
                    "timestamp": timestamp,
                    "language": action.get("language", "english"),
                }
                self.sent_messages.insert(0, msg_entry)
                self.pending_action = None
                self.active_alert = None
                self.retry_count = 0
                self._append_event("location_shared", f"Shared live location with {contact}.")
                return {
                    "executed": True,
                    "intent": "share_location",
                    "entry": msg_entry,
                    "spoken_reply": f"Live location sent to {contact}.",
                    "orb_state": "green",
                }

            if intent == "reply":
                contact = action.get("contact") or "Ravi Customer"
                msg_text = action.get("message_text") or "On my way."
                msg_entry = {
                    "id": uuid4().hex[:8],
                    "contact": contact,
                    "intent": "reply",
                    "message_text": msg_text,
                    "timestamp": timestamp,
                    "language": action.get("language", "english"),
                }
                self.sent_messages.insert(0, msg_entry)
                self.pending_action = None
                self.active_alert = None
                self.retry_count = 0
                self._append_event("message_sent", f"Sent reply to {contact}: {msg_text}")
                return {
                    "executed": True,
                    "intent": "reply",
                    "entry": msg_entry,
                    "spoken_reply": f"Sent to {contact}.",
                    "orb_state": "green",
                }

            self.pending_action = None
            return {
                "executed": False,
                "spoken_reply": "Action cleared.",
                "orb_state": "blue",
            }

    def cancel_pending_action(self) -> dict[str, Any]:
        """Abort any pending action or disambiguation safely."""
        with self._lock:
            had_pending = bool(self.pending_action or self.pending_disambiguation)
            self.pending_action = None
            self.pending_disambiguation = None
            self.retry_count = 0
            if had_pending:
                self._append_event("cancelled", "Cancelled pending voice action.")
                return {
                    "cancelled": True,
                    "spoken_reply": "Cancelled.",
                    "orb_state": "blue",
                }
            return {
                "cancelled": False,
                "spoken_reply": "Nothing to cancel.",
                "orb_state": "blue",
            }


store = RideStore()
