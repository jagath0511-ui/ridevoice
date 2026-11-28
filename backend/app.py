"""FastAPI application and REST API for RideVoice."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Literal, Optional

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend import __version__
from backend.intent_parser import is_cloud_ai_configured, match_confirmation_reply, parse_intent
from backend.noise_guard import evaluate_audio
from backend.store import store


BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = BASE_DIR / "frontend"


class RideModeRequest(BaseModel):
    active: bool
    language: Optional[str] = "auto"


class SimulateAlertRequest(BaseModel):
    alert_type: Literal["whatsapp", "delivery", "call"]


class ParseVoiceRequest(BaseModel):
    transcript: str = ""
    confidence: float = Field(default=0.90, ge=0.0, le=1.0)
    duration_ms: int = Field(default=1500, ge=0, le=30000)
    noise_level: Literal["low", "medium", "high"] = "low"
    language: Optional[str] = "auto"


class ConfirmRequest(BaseModel):
    reply: str


app = FastAPI(
    title="RideVoice",
    description="Hands-free, noise-resilient voice co-pilot for Indian two-wheeler riders.",
    version=__version__,
)

app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")


@app.get("/", include_in_schema=False)
def serve_index() -> FileResponse:
    """Serve the single-page RideVoice mobile-first web application."""
    return FileResponse(str(FRONTEND_DIR / "index.html"))


@app.get("/api/health")
def health_check() -> dict[str, Any]:
    """Return engine health without requiring any external keys or .env files."""
    return {
        "status": "ok",
        "engine": "local",
        "cloud_ai_configured": is_cloud_ai_configured(),
        "version": __version__,
    }


@app.get("/api/state")
def get_state() -> dict[str, Any]:
    """Return the complete current shift session state."""
    return store.get_state()


@app.post("/api/ride-mode")
def toggle_ride_mode(payload: RideModeRequest) -> dict[str, Any]:
    """Start or stop Ride Mode and reset safety pause when started."""
    state = store.set_ride_mode(payload.active, payload.language)
    spoken_reply = (
        "Ride mode active. Listening."
        if state["ride_mode_active"]
        else "Ride mode stopped."
    )
    return {
        "status": "ok",
        "orb_state": "blue" if state["ride_mode_active"] else "idle",
        "spoken_reply": spoken_reply,
        "state": state,
    }


@app.post("/api/simulate-alert")
def simulate_alert(payload: SimulateAlertRequest) -> dict[str, Any]:
    """Trigger a realistic incoming WhatsApp, COD delivery, or missed-call alert."""
    try:
        alert = store.simulate_alert(payload.alert_type)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return {
        "status": "alert_received",
        "alert": alert,
        "spoken_reply": alert["spoken_summary"],
        "orb_state": "blue",
        "state": store.get_state(),
    }


@app.post("/api/parse-voice")
def parse_voice(payload: ParseVoiceRequest) -> dict[str, Any]:
    """Run NoiseGuard acoustic gating followed by deterministic multilingual intent parsing."""
    current_state = store.get_state()
    if payload.language:
        store.set_language(payload.language)

    # Gate 1: NoiseGuard checks duration spikes and ASR confidence under road noise
    guard_result = evaluate_audio(
        transcript=payload.transcript,
        confidence=payload.confidence,
        duration_ms=payload.duration_ms,
        noise_level=payload.noise_level,
        current_retries=current_state["retry_count"],
    )

    if not guard_result["passed"]:
        if guard_result.get("increment_retry"):
            store.record_retry(
                retry_count=guard_result["retry_count"],
                paused_for_safety=guard_result["paused_for_safety"],
                reason=guard_result["status"],
            )
        else:
            store.log_event("noise_guard", f"Ignored short horn/bump spike ({payload.duration_ms}ms).")

        return {
            "status": guard_result["status"],
            "orb_state": guard_result["orb_state"],
            "spoken_reply": guard_result["spoken_reply"],
            "retry_count": guard_result["retry_count"],
            "paused_for_safety": guard_result["paused_for_safety"],
            "noise_guard": guard_result,
            "state": store.get_state(),
        }

    parsed = parse_intent(
        transcript=payload.transcript,
        contacts=current_state["contacts"],
        active_alert=current_state["active_alert"],
        pending_action=current_state["pending_action"],
        pending_disambiguation=current_state["pending_disambiguation"],
        current_retries=current_state["retry_count"],
    )

    status = parsed["status"]
    if status not in ("unrecognized_command", "paused_for_safety"):
        store.reset_retries()

    if status == "execute_confirmed":
        exec_res = store.execute_pending_action()
        return {
            "status": "executed" if exec_res["executed"] else "ok",
            "intent": exec_res.get("intent", "confirm"),
            "language": parsed.get("language", "english"),
            "orb_state": exec_res["orb_state"],
            "spoken_reply": exec_res["spoken_reply"],
            "executed_entry": exec_res.get("entry"),
            "state": store.get_state(),
        }

    if status == "cancelled":
        cancel_res = store.cancel_pending_action()
        return {
            "status": "cancelled",
            "intent": "cancel",
            "language": parsed.get("language", "english"),
            "orb_state": cancel_res["orb_state"],
            "spoken_reply": cancel_res["spoken_reply"],
            "state": store.get_state(),
        }

    if status == "alert_ignored":
        store.dismiss_alert()
        return {
            "status": "alert_ignored",
            "intent": "ignore_alert",
            "language": parsed.get("language", "english"),
            "orb_state": "blue",
            "spoken_reply": parsed["spoken_reply"],
            "state": store.get_state(),
        }

    if status == "needs_disambiguation":
        store.set_pending_disambiguation(parsed["pending_disambiguation"])
        return {
            "status": "needs_disambiguation",
            "intent": "disambiguate",
            "language": parsed.get("language", "english"),
            "orb_state": "amber",
            "spoken_reply": parsed["spoken_reply"],
            "candidates": parsed.get("candidates", []),
            "state": store.get_state(),
        }

    if status == "needs_confirmation":
        store.set_pending_action(parsed["pending_action"])
        return {
            "status": "needs_confirmation",
            "intent": parsed["intent"],
            "language": parsed.get("language", "english"),
            "orb_state": "amber",
            "spoken_reply": parsed["spoken_reply"],
            "pending_action": parsed["pending_action"],
            "state": store.get_state(),
        }

    # Unrecognized command fallback
    store.record_retry(
        retry_count=parsed.get("retry_count", 1),
        paused_for_safety=parsed.get("paused_for_safety", False),
        reason="unrecognized_command",
    )
    return {
        "status": status,
        "intent": "unknown",
        "language": parsed.get("language", "english"),
        "orb_state": parsed.get("orb_state", "red"),
        "spoken_reply": parsed["spoken_reply"],
        "retry_count": parsed.get("retry_count", 1),
        "paused_for_safety": parsed.get("paused_for_safety", False),
        "state": store.get_state(),
    }


@app.post("/api/confirm")
def confirm_action(payload: ConfirmRequest) -> dict[str, Any]:
    """Execute or cancel the active pending_action using voice or button confirmation."""
    decision = match_confirmation_reply(payload.reply)
    if decision == "confirm":
        result = store.execute_pending_action()
        return {
            "status": "executed" if result["executed"] else "noop",
            "orb_state": result["orb_state"],
            "spoken_reply": result["spoken_reply"],
            "entry": result.get("entry"),
            "state": store.get_state(),
        }

    if decision == "cancel":
        result = store.cancel_pending_action()
        return {
            "status": "cancelled",
            "orb_state": result["orb_state"],
            "spoken_reply": result["spoken_reply"],
            "state": store.get_state(),
        }

    return {
        "status": "unrecognized_confirmation",
        "orb_state": "amber",
        "spoken_reply": "Say Yes or Cancel.",
        "state": store.get_state(),
    }


@app.post("/api/reset")
def reset_session() -> dict[str, Any]:
    """Reset the in-memory session state cleanly."""
    state = store.reset()
    return {
        "status": "reset",
        "orb_state": "idle",
        "spoken_reply": "Session reset.",
        "state": state,
    }
