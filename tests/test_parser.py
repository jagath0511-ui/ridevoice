"""Automated pytest suite covering RideVoice API, NoiseGuard, and multilingual parser."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from backend.app import app
from backend.intent_parser import extract_rupee_amount
from backend.store import store


client = TestClient(app)


@pytest.fixture(autouse=True)
def clean_store() -> None:
    """Ensure every test starts from a fresh in-memory session state."""
    store.reset()


def test_01_root_serves_ridevoice_html() -> None:
    response = client.get("/")
    assert response.status_code == 200
    assert "RideVoice" in response.text


def test_02_health_reports_local_engine_without_api_keys() -> None:
    response = client.get("/api/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert data["engine"] == "local"
    assert data["cloud_ai_configured"] is False


def test_03_horn_spike_under_400ms_is_ignored_without_retry_penalty() -> None:
    response = client.post(
        "/api/parse-voice",
        json={
            "transcript": "honk",
            "confidence": 0.90,
            "duration_ms": 250,
            "noise_level": "high",
        },
    )
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ignored_spike"
    assert data["retry_count"] == 0
    assert data["state"]["retry_count"] == 0


def test_04_low_confidence_triggers_wind_noise_retry_red_orb() -> None:
    response = client.post(
        "/api/parse-voice",
        json={
            "transcript": "tell ravi",
            "confidence": 0.42,
            "duration_ms": 1200,
            "noise_level": "medium",
        },
    )
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "low_confidence_retry"
    assert data["orb_state"] == "red"
    assert "wind noise" in data["spoken_reply"].lower()
    assert data["retry_count"] == 1


def test_05_two_consecutive_wind_noise_failures_pause_for_safety() -> None:
    payload = {
        "transcript": "garbled wind",
        "confidence": 0.40,
        "duration_ms": 1100,
        "noise_level": "low",
    }
    first = client.post("/api/parse-voice", json=payload).json()
    assert first["status"] == "low_confidence_retry"

    second = client.post("/api/parse-voice", json=payload).json()
    assert second["status"] == "paused_for_safety"
    assert second["orb_state"] == "red"
    assert second["paused_for_safety"] is True
    assert second["spoken_reply"] == "Paused for safety. Try again when stopped."

    # Resuming Ride Mode clears the safety pause cleanly
    resumed = client.post("/api/ride-mode", json={"active": True, "language": "auto"}).json()
    assert resumed["state"]["paused_for_safety"] is False
    assert resumed["state"]["retry_count"] == 0


def test_06_hinglish_reply_with_active_alert_resolves_ravi_customer() -> None:
    alert_res = client.post("/api/simulate-alert", json={"alert_type": "whatsapp"})
    assert alert_res.status_code == 200

    res = client.post(
        "/api/parse-voice",
        json={
            "transcript": "Tell Ravi main signal pe hoon paanch minute lagenge",
            "confidence": 0.89,
            "duration_ms": 1700,
            "noise_level": "low",
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "needs_confirmation"
    assert data["orb_state"] == "amber"
    assert data["language"] == "hinglish"
    assert data["pending_action"]["contact"] == "Ravi Customer"
    assert data["pending_action"]["message_text"] == "Stuck at the signal, reaching in 5 minutes."


def test_07_tenglish_reply_detects_tenglish_and_cleans_message() -> None:
    client.post("/api/simulate-alert", json={"alert_type": "whatsapp"})
    res = client.post(
        "/api/parse-voice",
        json={
            "transcript": "Ravi ki cheppu 5 minutes lo main gate daggara untanu",
            "confidence": 0.88,
            "duration_ms": 1800,
            "noise_level": "low",
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "needs_confirmation"
    assert data["language"] == "tenglish"
    assert data["pending_action"]["contact"] == "Ravi Customer"
    assert data["pending_action"]["message_text"] == "I will be at the main gate in 5 minutes."


def test_08_ambiguous_ravi_prompts_disambiguation_and_resolves_brother() -> None:
    first = client.post(
        "/api/parse-voice",
        json={
            "transcript": "Tell Ravi I am coming",
            "confidence": 0.91,
            "duration_ms": 1400,
            "noise_level": "low",
        },
    ).json()
    assert first["status"] == "needs_disambiguation"
    assert first["orb_state"] == "amber"
    assert first["spoken_reply"] == "Ravi Customer or Ravi Brother?"

    second = client.post(
        "/api/parse-voice",
        json={
            "transcript": "Ravi Brother",
            "confidence": 0.92,
            "duration_ms": 1000,
            "noise_level": "low",
        },
    ).json()
    assert second["status"] == "needs_confirmation"
    assert second["pending_action"]["contact"] == "Ravi Brother"


def test_09_live_location_to_mom_confirmed_with_avunu() -> None:
    parsed = client.post(
        "/api/parse-voice",
        json={
            "transcript": "Send my live location to Mom",
            "confidence": 0.92,
            "duration_ms": 1400,
            "noise_level": "low",
        },
    ).json()
    assert parsed["status"] == "needs_confirmation"
    assert parsed["pending_action"]["intent"] == "share_location"
    assert parsed["pending_action"]["contact"] == "Mom"

    confirmed = client.post("/api/confirm", json={"reply": "Avunu"}).json()
    assert confirmed["status"] == "executed"
    assert confirmed["orb_state"] == "green"
    messages = confirmed["state"]["sent_messages"]
    assert len(messages) == 1
    assert messages[0]["contact"] == "Mom"
    assert messages[0]["intent"] == "share_location"


def test_10_cash_log_digits_confirmed_with_haan_updates_ledger() -> None:
    parsed = client.post(
        "/api/parse-voice",
        json={
            "transcript": "Log 350 rupees cash collected from Flat 302",
            "confidence": 0.90,
            "duration_ms": 1600,
            "noise_level": "low",
        },
    ).json()
    assert parsed["status"] == "needs_confirmation"
    assert parsed["pending_action"]["intent"] == "log_cash"
    assert parsed["pending_action"]["amount_inr"] == 350

    confirmed = client.post("/api/confirm", json={"reply": "Haan"}).json()
    assert confirmed["status"] == "executed"
    assert confirmed["orb_state"] == "green"
    assert confirmed["state"]["shift_cash_total"] == 350
    assert len(confirmed["state"]["cash_ledger"]) == 1
    assert confirmed["state"]["cash_ledger"][0]["note"] == "Flat 302"


def test_11_cash_log_spoken_words_extracts_350_and_multilingual_amounts() -> None:
    parsed = client.post(
        "/api/parse-voice",
        json={
            "transcript": "three fifty cash flat 302",
            "confidence": 0.87,
            "duration_ms": 1500,
            "noise_level": "low",
        },
    ).json()
    assert parsed["status"] == "needs_confirmation"
    assert parsed["pending_action"]["intent"] == "log_cash"
    assert parsed["pending_action"]["amount_inr"] == 350
    assert parsed["pending_action"]["note"] == "Flat 302"

    assert extract_rupee_amount("paanch sau rupaye") == 500
    assert extract_rupee_amount("teen sau pachas") == 350
    assert extract_rupee_amount("moodu vandala yabhai dabbulu") == 350


def test_12_cancelling_pending_confirmation_aborts_cleanly() -> None:
    client.post(
        "/api/parse-voice",
        json={
            "transcript": "Log 350 rupees cash collected from Flat 302",
            "confidence": 0.90,
            "duration_ms": 1600,
            "noise_level": "low",
        },
    )
    cancelled = client.post("/api/confirm", json={"reply": "Vaddu"}).json()
    assert cancelled["status"] == "cancelled"
    assert cancelled["orb_state"] == "blue"
    assert cancelled["state"]["shift_cash_total"] == 0
    assert cancelled["state"]["sent_messages"] == []
    assert cancelled["state"]["pending_action"] is None


def test_13_high_noise_gate_requires_0_70_confidence() -> None:
    res = client.post(
        "/api/parse-voice",
        json={
            "transcript": "Send my live location to Mom",
            "confidence": 0.62,
            "duration_ms": 1500,
            "noise_level": "high",
        },
    ).json()
    assert res["status"] == "low_confidence_retry"
    assert res["orb_state"] == "red"
