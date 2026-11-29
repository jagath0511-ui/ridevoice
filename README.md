# RideVoice — Hands-Free Co-Pilot for Indian Two-Wheeler Riders

**RideVoice** solves the dangerous everyday reality of millions of Indian delivery partners (Swiggy, Zomato, Blinkit, Rapido), field technicians, and daily bike commuters who constantly receive urgent customer messages, missed family calls, and COD cash updates while riding at 20–50 km/h on noisy roads. Instead of pulling over or typing one-handed in traffic, riders interact eyes-free over a regular Bluetooth earbud or helmet mic using natural Hinglish, Tenglish, and English voice commands—backed by **NoiseGuard** wind/horn spike gating, unambiguous contact resolution, and mandatory short voice confirmation before any action is executed. Voice comes first because two-wheeler riders cannot look at a screen while balancing in traffic; spoken confirmation keeps hands on the handlebars and eyes on the road.

---

## One-Command Quick Start (Docker)

No `.env` file, no secrets, and no external API keys are required.

```bash
docker compose up --build
```

Open **http://localhost:3000** in your browser. The app uses no API keys; speech recognition is provided by the browser and shows **"Command engine runs locally. No API keys needed."**.

---

## Local Python Run & Tests

```bash
pip install -r requirements.txt
uvicorn backend.app:app --host 0.0.0.0 --port 3000
```

Run the automated test suite:

```bash
pytest -v
```

---

## 30-Second Judge Walkthrough

You can test RideVoice hands-free via Chrome/Edge microphone **or** without a microphone using the collapsible **Judge Test Panel** drawer at the bottom of **http://localhost:3000**:

1. **Simulate an Incoming Alert**: Expand **Judge Test Panel** and click **WhatsApp: Ravi Customer** (`"Where are you? Gate is closing soon."`). RideVoice speaks the alert summary and turns the orb blue.
2. **Hinglish & Tenglish Parsing**:
   - Click `"Tell Ravi main signal pe hoon paanch minute lagenge"` → resolves to **Ravi Customer** via active alert context and asks for voice confirmation (`"Send to Ravi Customer: reaching in 5 minutes. Yes or Cancel?"`).
   - Say or click **Yes / Haan / Avunu** to execute and log it in **Sent Messages**.
   - Try `"Ravi ki cheppu 5 minutes lo main gate daggara untanu"` → detects `tenglish` and translates cleanly.
3. **Live Location & Cash Ledger**:
   - Click `"Send my live location to Mom"` → confirm with **Avunu** / **Yes**.
   - Click `"Log 350 rupees cash collected from Flat 302"` (or type `"three fifty cash flat 302"`) → confirm with **Haan** / **Yes** to update **Shift Cash Total** (`₹350`).
4. **Contact Disambiguation**:
   - With no active alert (or after Reset Demo), click `"Tell Ravi I am outside"` → orb turns amber and asks `"Ravi Customer or Ravi Brother?"`. Choose either contact to continue.
5. **NoiseGuard Wind & Horn Protection**:
   - Click `"Horn Spike (250ms)"` → ignored silently (`ignored_spike`) without incrementing retry count.
   - Set **Wind / Traffic Noise** to `High`, lower **ASR Confidence** below `0.70`, and send twice → triggers `"Paused for safety. Try again when stopped."` until you tap **Resume After Stop**.

---

## Architecture & Fallback Summary

- **`backend/app.py`**: FastAPI + Uvicorn server serving static Vanilla HTML5/CSS3/ES6 frontend and REST endpoints (`/api/health`, `/api/state`, `/api/ride-mode`, `/api/simulate-alert`, `/api/parse-voice`, `/api/confirm`, `/api/reset`) on port `3000`.
- **`backend/noise_guard.py`**: Pure acoustic gating (`<400ms` horn spike rejection, `0.55` base / `0.70` high-wind confidence thresholds, 2-retry safety pause).
- **`backend/intent_parser.py`**: 100% deterministic local multilingual parser (Hinglish, Tenglish, English, Hindi/Telugu script detection, spoken INR extractor, contact disambiguator, street-phrase cleaner). Optional `LLM_API_KEY` in `.env.example` is strictly unrequired.
- **`backend/store.py`**: Thread-safe in-memory shift state (`RideStore`), preset contacts, simulated alerts, cash ledger, and sent message history.
- **`frontend/`**: Mobile-first dark high-contrast Ride Mode UI using Web Speech API (`SpeechRecognition` + `speechSynthesis`) with Web Audio chimes and a zero-mic Judge Test Panel fallback.

---

## Limitations and roadmap

- Alerts are simulated in this prototype.
- Needs screen on in a browser tab (wake lock helps).
- Next: Android foreground service, real WhatsApp/call/location integrations, real-road noise testing with riders.
