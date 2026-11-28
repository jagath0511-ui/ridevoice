"""NoiseGuard: Wind, traffic, and horn-spike resilience for two-wheeler audio."""

from __future__ import annotations

from typing import Any


MIN_SPEECH_DURATION_MS = 400
BASE_CONFIDENCE_THRESHOLD = 0.55
HIGH_NOISE_CONFIDENCE_THRESHOLD = 0.70
MAX_CONSECUTIVE_RETRIES = 2


def get_confidence_threshold(noise_level: str) -> float:
    """Return the ASR confidence gate adjusted for ambient road noise."""
    normalized = (noise_level or "low").strip().lower()
    if normalized == "high":
        return HIGH_NOISE_CONFIDENCE_THRESHOLD
    return BASE_CONFIDENCE_THRESHOLD


def evaluate_audio(
    transcript: str,
    confidence: float,
    duration_ms: int,
    noise_level: str,
    current_retries: int,
) -> dict[str, Any]:
    """Evaluate incoming voice segment against duration and wind-noise thresholds.

    Short acoustic spikes (< 400ms, e.g., horns or speed-breaker bumps) are
    ignored silently without penalizing the rider's retry counter. Low-confidence
    or empty transcripts increment the retry counter and trigger a safety pause
    after MAX_CONSECUTIVE_RETRIES consecutive failures.
    """
    if duration_ms < MIN_SPEECH_DURATION_MS:
        return {
            "passed": False,
            "status": "ignored_spike",
            "orb_state": "blue",
            "spoken_reply": "",
            "increment_retry": False,
            "retry_count": current_retries,
            "paused_for_safety": False,
            "threshold": get_confidence_threshold(noise_level),
        }

    cleaned = (transcript or "").strip()
    threshold = get_confidence_threshold(noise_level)

    if not cleaned or confidence < threshold:
        new_retries = current_retries + 1
        if new_retries >= MAX_CONSECUTIVE_RETRIES:
            return {
                "passed": False,
                "status": "paused_for_safety",
                "orb_state": "red",
                "spoken_reply": "Paused for safety. Try again when stopped.",
                "increment_retry": True,
                "retry_count": new_retries,
                "paused_for_safety": True,
                "threshold": threshold,
            }
        return {
            "passed": False,
            "status": "low_confidence_retry",
            "orb_state": "red",
            "spoken_reply": "Too much wind noise. Say that again when you slow down.",
            "increment_retry": True,
            "retry_count": new_retries,
            "paused_for_safety": False,
            "threshold": threshold,
        }

    return {
        "passed": True,
        "status": "ok",
        "orb_state": "blue",
        "spoken_reply": "",
        "increment_retry": False,
        "retry_count": 0,
        "paused_for_safety": False,
        "threshold": threshold,
    }


def evaluate_unrecognized_command(current_retries: int) -> dict[str, Any]:
    """Apply retry cap when speech passed ASR gating but no intent matched."""
    new_retries = current_retries + 1
    if new_retries >= MAX_CONSECUTIVE_RETRIES:
        return {
            "status": "paused_for_safety",
            "orb_state": "red",
            "spoken_reply": "Paused for safety. Try again when stopped.",
            "retry_count": new_retries,
            "paused_for_safety": True,
        }
    return {
        "status": "unrecognized_command",
        "orb_state": "red",
        "spoken_reply": "Didn't catch that. Say Reply, Location, or Log Cash.",
        "retry_count": new_retries,
        "paused_for_safety": False,
    }
