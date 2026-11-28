(() => {
  "use strict";

  const SpeechRecognitionAPI =
    window.SpeechRecognition || window.webkitSpeechRecognition || null;

  const LANGUAGE_TO_BCP47 = {
    auto: "en-IN",
    english: "en-IN",
    hinglish: "en-IN",
    tenglish: "en-IN",
    hindi: "hi-IN",
    telugu: "te-IN",
  };

  const ORB_TITLES = {
    idle: { label: "TAP TO START RIDE MODE", sub: "Hands-free • Zero-touch safety" },
    blue: { label: "LISTENING", sub: "Speak Hinglish, Tenglish, or English" },
    amber: { label: "CONFIRM?", sub: "Say Yes / Haan / Avunu or Cancel" },
    green: { label: "SENT", sub: "Action completed safely" },
    red: { label: "PAUSED FOR SAFETY", sub: "Slow down or resume after stopping" },
  };

  const dom = {
    engineStatusPill: document.getElementById("engineStatusPill"),
    muteToggleBtn: document.getElementById("muteToggleBtn"),
    languageSelect: document.getElementById("languageSelect"),
    micStatusBanner: document.getElementById("micStatusBanner"),
    activeAlertBanner: document.getElementById("activeAlertBanner"),
    alertChannelBadge: document.getElementById("alertChannelBadge"),
    alertTitle: document.getElementById("alertTitle"),
    alertBody: document.getElementById("alertBody"),
    statusOrb: document.getElementById("statusOrb"),
    orbLabel: document.getElementById("orbLabel"),
    orbSubLabel: document.getElementById("orbSubLabel"),
    transcriptPreview: document.getElementById("transcriptPreview"),
    copilotReply: document.getElementById("copilotReply"),
    rideModeBtn: document.getElementById("rideModeBtn"),
    resumeSafetyBtn: document.getElementById("resumeSafetyBtn"),
    confirmFallbackBar: document.getElementById("confirmFallbackBar"),
    confirmButtonsGroup: document.getElementById("confirmButtonsGroup"),
    disambigButtonsGroup: document.getElementById("disambigButtonsGroup"),
    confirmYesBtn: document.getElementById("confirmYesBtn"),
    confirmCancelBtn: document.getElementById("confirmCancelBtn"),
    chooseCustomerBtn: document.getElementById("chooseCustomerBtn"),
    chooseBrotherBtn: document.getElementById("chooseBrotherBtn"),
    drawerToggleBtn: document.getElementById("drawerToggleBtn"),
    drawerChevron: document.getElementById("drawerChevron"),
    drawerContent: document.getElementById("drawerContent"),
    simulatorForm: document.getElementById("simulatorForm"),
    simTranscriptInput: document.getElementById("simTranscriptInput"),
    noiseLevelSelect: document.getElementById("noiseLevelSelect"),
    confidenceSlider: document.getElementById("confidenceSlider"),
    confidenceVal: document.getElementById("confidenceVal"),
    durationSlider: document.getElementById("durationSlider"),
    durationVal: document.getElementById("durationVal"),
    resetDemoBtn: document.getElementById("resetDemoBtn"),
    shiftCashTotal: document.getElementById("shiftCashTotal"),
    cashLedgerList: document.getElementById("cashLedgerList"),
    sentMessagesList: document.getElementById("sentMessagesList"),
    contactsList: document.getElementById("contactsList"),
  };

  let appState = {
    ride_mode_active: false,
    preferred_language: "auto",
    active_alert: null,
    pending_action: null,
    pending_disambiguation: null,
    paused_for_safety: false,
  };

  let isMuted = false;
  let isSpeaking = false;
  let isListening = false;
  let recognition = null;
  let listenTimeoutId = null;
  let audioCtx = null;

  async function apiRequest(path, method = "GET", body = null) {
    const options = {
      method,
      headers: { "Content-Type": "application/json" },
    };
    if (body !== null) {
      options.body = JSON.stringify(body);
    }
    const response = await fetch(path, options);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} on ${path}`);
    }
    return response.json();
  }

  function ensureAudioContext() {
    if (!audioCtx && (window.AudioContext || window.webkitAudioContext)) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
  }

  function playChime(type) {
    if (isMuted) return;
    try {
      ensureAudioContext();
      if (!audioCtx) return;

      const playTone = (freq, startOffset, duration, gainPeak = 0.08) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, audioCtx.currentTime + startOffset);
        gain.gain.setValueAtTime(0.001, audioCtx.currentTime + startOffset);
        gain.gain.exponentialRampToValueAtTime(gainPeak, audioCtx.currentTime + startOffset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + startOffset + duration);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(audioCtx.currentTime + startOffset);
        osc.stop(audioCtx.currentTime + startOffset + duration);
      };

      if (type === "alert") {
        playTone(740, 0, 0.16);
      } else if (type === "confirm") {
        playTone(587, 0, 0.11);
        playTone(880, 0.12, 0.16);
      } else if (type === "retry") {
        playTone(260, 0, 0.22, 0.09);
      }
    } catch (_) {
      // Ignore Web Audio restrictions if autoplay has not unlocked yet.
    }
  }

  function speakText(text, openWindowAfter = false) {
    if (!text) {
      if (openWindowAfter && appState.ride_mode_active && !appState.paused_for_safety) {
        startListeningWindow(6000);
      }
      return;
    }

    if (isMuted || !("speechSynthesis" in window)) {
      if (openWindowAfter && appState.ride_mode_active && !appState.paused_for_safety) {
        startListeningWindow(6000);
      }
      return;
    }

    stopListening();
    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1.05;
    utterance.lang = LANGUAGE_TO_BCP47[dom.languageSelect.value] || "en-IN";

    const voices = window.speechSynthesis.getVoices();
    const indianVoice = voices.find((v) => v.lang && v.lang.toLowerCase() === "en-in");
    if (indianVoice) {
      utterance.voice = indianVoice;
    }

    isSpeaking = true;
    utterance.onend = () => {
      isSpeaking = false;
      if (openWindowAfter && appState.ride_mode_active && !appState.paused_for_safety) {
        startListeningWindow(6000);
      }
    };
    utterance.onerror = () => {
      isSpeaking = false;
    };

    window.speechSynthesis.speak(utterance);
  }

  function stopListening() {
    if (listenTimeoutId) {
      clearTimeout(listenTimeoutId);
      listenTimeoutId = null;
    }
    if (recognition && isListening) {
      try {
        recognition.stop();
      } catch (_) {}
    }
    isListening = false;
  }

  function startListeningWindow(durationMs = 6000) {
    if (!SpeechRecognitionAPI) {
      showMicUnavailable("Browser mic unavailable — use Judge Test Panel below");
      return;
    }
    if (isSpeaking || appState.paused_for_safety) return;

    stopListening();

    const rec = new SpeechRecognitionAPI();
    recognition = rec;
    rec.lang = LANGUAGE_TO_BCP47[dom.languageSelect.value] || "en-IN";
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.continuous = false;

    const startedAt = Date.now();
    let finalTranscript = "";
    let finalConfidence = 0.88;

    rec.onstart = () => {
      isListening = true;
      dom.micStatusBanner.classList.add("hidden");
    };

    rec.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        if (res.isFinal) {
          finalTranscript += `${res[0].transcript} `;
          if (typeof res[0].confidence === "number" && res[0].confidence > 0) {
            finalConfidence = res[0].confidence;
          }
        } else {
          interim += res[0].transcript;
        }
      }
      const preview = (finalTranscript || interim).trim();
      if (preview) {
        dom.transcriptPreview.textContent = preview;
      }
    };

    rec.onerror = (event) => {
      isListening = false;
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        showMicUnavailable("Browser mic unavailable — use Judge Test Panel below");
      }
    };

    rec.onend = async () => {
      isListening = false;
      if (listenTimeoutId) {
        clearTimeout(listenTimeoutId);
        listenTimeoutId = null;
      }
      const cleaned = finalTranscript.trim();
      if (cleaned) {
        const elapsed = Math.max(450, Date.now() - startedAt);
        await submitVoiceCommand(cleaned, finalConfidence, elapsed);
      }
    };

    try {
      rec.start();
      listenTimeoutId = setTimeout(() => {
        stopListening();
      }, durationMs);
    } catch (_) {
      showMicUnavailable("Browser mic unavailable — use Judge Test Panel below");
    }
  }

  function showMicUnavailable(message) {
    dom.micStatusBanner.textContent = message;
    dom.micStatusBanner.classList.remove("hidden");
  }

  function setOrbState(orbState, customLabel = null) {
    const valid = ["idle", "blue", "amber", "green", "red"].includes(orbState) ? orbState : "idle";
    dom.statusOrb.className = `status-orb state-${valid}`;
    const info = ORB_TITLES[valid];
    dom.orbLabel.textContent = customLabel || info.label;
    dom.orbSubLabel.textContent = info.sub;
  }

  function renderState(state, orbOverride = null) {
    appState = state;

    // Ride Mode button state
    if (state.ride_mode_active) {
      dom.rideModeBtn.textContent = "Stop Ride Mode";
      dom.rideModeBtn.classList.add("active-stop");
    } else {
      dom.rideModeBtn.textContent = "Start Ride Mode";
      dom.rideModeBtn.classList.remove("active-stop");
    }

    // Safety pause button
    dom.resumeSafetyBtn.classList.toggle("hidden", !state.paused_for_safety);

    // Active alert banner
    if (state.active_alert) {
      dom.activeAlertBanner.classList.remove("hidden");
      dom.alertChannelBadge.textContent = state.active_alert.channel;
      dom.alertTitle.textContent = state.active_alert.title;
      dom.alertBody.textContent = state.active_alert.body;
    } else {
      dom.activeAlertBanner.classList.add("hidden");
    }

    // Optional keyboard fallback buttons
    const showConfirm = Boolean(state.pending_action);
    const showDisambig = Boolean(state.pending_disambiguation);
    dom.confirmFallbackBar.classList.toggle("hidden", !showConfirm && !showDisambig);
    dom.confirmButtonsGroup.classList.toggle("hidden", !showConfirm);
    dom.disambigButtonsGroup.classList.toggle("hidden", !showDisambig);

    // Determine Orb State
    let resolvedOrb = orbOverride;
    if (!resolvedOrb) {
      if (state.paused_for_safety) resolvedOrb = "red";
      else if (state.pending_action || state.pending_disambiguation) resolvedOrb = "amber";
      else if (state.ride_mode_active) resolvedOrb = "blue";
      else resolvedOrb = "idle";
    }
    const customLabel =
      resolvedOrb === "red" && !state.paused_for_safety ? "RETRY VOICE" : null;
    setOrbState(resolvedOrb, customLabel);

    // Shift Cash Total & Ledger
    dom.shiftCashTotal.textContent = `₹${state.shift_cash_total}`;
    renderLedger(state.cash_ledger);
    renderMessages(state.sent_messages);
    renderContacts(state.contacts);
  }

  function renderLedger(entries) {
    dom.cashLedgerList.innerHTML = "";
    if (!entries || entries.length === 0) {
      dom.cashLedgerList.innerHTML = `<li class="empty-item">No COD cash logged yet.</li>`;
      return;
    }
    entries.forEach((item) => {
      const li = document.createElement("li");
      li.innerHTML = `<strong>₹${item.amount_inr}</strong> — ${escapeHtml(item.note)}
        <span class="item-meta">${escapeHtml(item.timestamp)}</span>`;
      dom.cashLedgerList.appendChild(li);
    });
  }

  function renderMessages(messages) {
    dom.sentMessagesList.innerHTML = "";
    if (!messages || messages.length === 0) {
      dom.sentMessagesList.innerHTML = `<li class="empty-item">No replies or locations sent yet.</li>`;
      return;
    }
    messages.forEach((msg) => {
      const li = document.createElement("li");
      li.innerHTML = `<strong>To ${escapeHtml(msg.contact)}</strong> (${escapeHtml(msg.intent)})
        <div>${escapeHtml(msg.message_text)}</div>
        <span class="item-meta">${escapeHtml(msg.timestamp)} • ${escapeHtml(msg.language)}</span>`;
      dom.sentMessagesList.appendChild(li);
    });
  }

  function renderContacts(contacts) {
    dom.contactsList.innerHTML = "";
    (contacts || []).forEach((c) => {
      const li = document.createElement("li");
      li.innerHTML = `<strong>${escapeHtml(c.name)}</strong> — ${escapeHtml(c.role)}
        <span class="item-meta">${escapeHtml(c.phone)} • Pref: ${escapeHtml(c.preferred_language)}</span>`;
      dom.contactsList.appendChild(li);
    });
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function toggleRideMode(forceActive = null) {
    ensureAudioContext();
    const nextActive = forceActive !== null ? forceActive : !appState.ride_mode_active;
    const data = await apiRequest("/api/ride-mode", "POST", {
      active: nextActive,
      language: dom.languageSelect.value,
    });
    renderState(data.state, data.orb_state);
    dom.copilotReply.textContent = data.spoken_reply;
    if (nextActive) {
      playChime("alert");
      speakText(data.spoken_reply, true);
    } else {
      stopListening();
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    }
  }

  async function triggerSimulatedAlert(alertType) {
    ensureAudioContext();
    const data = await apiRequest("/api/simulate-alert", "POST", { alert_type: alertType });
    renderState(data.state, data.orb_state);
    dom.copilotReply.textContent = data.spoken_reply;
    playChime("alert");
    speakText(data.spoken_reply, true);
  }

  async function submitVoiceCommand(transcript, confidenceOverride = null, durationOverride = null) {
    ensureAudioContext();
    const confidence =
      confidenceOverride !== null
        ? confidenceOverride
        : parseFloat(dom.confidenceSlider.value);
    const durationMs =
      durationOverride !== null
        ? durationOverride
        : parseInt(dom.durationSlider.value, 10);
    const noiseLevel = dom.noiseLevelSelect.value;

    dom.transcriptPreview.textContent = transcript || "(silence)";

    const data = await apiRequest("/api/parse-voice", "POST", {
      transcript,
      confidence,
      duration_ms: durationMs,
      noise_level: noiseLevel,
      language: dom.languageSelect.value,
    });

    renderState(data.state, data.orb_state);

    if (data.status === "ignored_spike") {
      dom.copilotReply.textContent = "Ignored short horn/bump spike (<400ms).";
      return;
    }

    dom.copilotReply.textContent = data.spoken_reply || "Ready.";

    if (data.orb_state === "green") {
      playChime("confirm");
    } else if (data.orb_state === "red") {
      playChime("retry");
    } else if (data.orb_state === "amber") {
      playChime("alert");
    }

    const shouldReopenMic =
      data.status === "needs_confirmation" ||
      data.status === "needs_disambiguation" ||
      data.status === "low_confidence_retry" ||
      data.status === "unrecognized_command";
    speakText(data.spoken_reply, shouldReopenMic);
  }

  async function submitConfirmation(replyText) {
    ensureAudioContext();
    const data = await apiRequest("/api/confirm", "POST", { reply: replyText });
    dom.transcriptPreview.textContent = replyText;
    dom.copilotReply.textContent = data.spoken_reply;
    renderState(data.state, data.orb_state);
    if (data.orb_state === "green") {
      playChime("confirm");
    }
    speakText(data.spoken_reply, false);
  }

  function bindEvents() {
    dom.statusOrb.addEventListener("click", () => {
      if (!appState.ride_mode_active || appState.paused_for_safety) {
        toggleRideMode(true);
      } else {
        startListeningWindow(6000);
      }
    });

    dom.rideModeBtn.addEventListener("click", () => toggleRideMode());
    dom.resumeSafetyBtn.addEventListener("click", () => toggleRideMode(true));

    dom.muteToggleBtn.addEventListener("click", () => {
      isMuted = !isMuted;
      dom.muteToggleBtn.setAttribute("aria-pressed", String(isMuted));
      dom.muteToggleBtn.textContent = isMuted ? "🔇 Muted" : "🔊 Voice On";
      if (isMuted && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    });

    dom.languageSelect.addEventListener("change", () => {
      if (appState.ride_mode_active) {
        apiRequest("/api/ride-mode", "POST", {
          active: true,
          language: dom.languageSelect.value,
        }).then((data) => renderState(data.state));
      }
    });

    dom.drawerToggleBtn.addEventListener("click", () => {
      const isHidden = dom.drawerContent.classList.toggle("hidden");
      dom.drawerToggleBtn.setAttribute("aria-expanded", String(!isHidden));
      dom.drawerChevron.textContent = isHidden ? "▼ Expand" : "▲ Collapse";
    });

    document.querySelectorAll("[data-alert]").forEach((btn) => {
      btn.addEventListener("click", () => triggerSimulatedAlert(btn.dataset.alert));
    });

    document.querySelectorAll(".btn-preset").forEach((btn) => {
      btn.addEventListener("click", () => {
        const transcript = btn.dataset.transcript || "";
        const duration = parseInt(btn.dataset.duration || "1600", 10);
        submitVoiceCommand(transcript, parseFloat(dom.confidenceSlider.value), duration);
      });
    });

    dom.simulatorForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const text = dom.simTranscriptInput.value.trim();
      submitVoiceCommand(text);
    });

    dom.confidenceSlider.addEventListener("input", () => {
      dom.confidenceVal.textContent = parseFloat(dom.confidenceSlider.value).toFixed(2);
    });

    dom.durationSlider.addEventListener("input", () => {
      dom.durationVal.textContent = `${dom.durationSlider.value}ms`;
    });

    dom.confirmYesBtn.addEventListener("click", () => submitConfirmation("Yes"));
    dom.confirmCancelBtn.addEventListener("click", () => submitConfirmation("Cancel"));
    dom.chooseCustomerBtn.addEventListener("click", () => submitVoiceCommand("Ravi Customer"));
    dom.chooseBrotherBtn.addEventListener("click", () => submitVoiceCommand("Ravi Brother"));

    dom.resetDemoBtn.addEventListener("click", async () => {
      const data = await apiRequest("/api/reset", "POST", {});
      dom.transcriptPreview.textContent = "Ready when you start Ride Mode.";
      dom.copilotReply.textContent = data.spoken_reply;
      renderState(data.state, "idle");
    });
  }

  async function init() {
    bindEvents();

    if (!SpeechRecognitionAPI) {
      showMicUnavailable("Browser mic unavailable — use Judge Test Panel below");
    }

    try {
      const [health, state] = await Promise.all([
        apiRequest("/api/health"),
        apiRequest("/api/state"),
      ]);
      if (!health.cloud_ai_configured) {
        dom.engineStatusPill.textContent = "Local Voice Engine Active (No API Key Needed)";
      } else {
        dom.engineStatusPill.textContent = "Local + Cloud Hybrid Voice Engine Active";
      }
      renderState(state);
    } catch (_) {
      dom.copilotReply.textContent = "Unable to connect to RideVoice backend.";
    }
  }

  init();
})();
