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
    amber: { label: "CONFIRM?", sub: "Say Yes / Haan / Avunu or tap below" },
    green: { label: "SENT", sub: "Action completed safely" },
    red: { label: "WIND RETRY", sub: "Speak clearly or pause safely" },
  };

  const INTENT_LABELS = {
    reply: "Reply",
    share_location: "Share Location",
    log_cash: "Log Cash",
    disambiguate: "Disambiguate",
    ignore_alert: "Ignore Alert",
    confirm: "Confirmed",
    cancel: "Cancelled",
    unknown: "Retry",
  };

  const dom = {
    engineStatusPill: document.getElementById("engineStatusPill"),
    muteToggleBtn: document.getElementById("muteToggleBtn"),
    languageSelect: document.getElementById("languageSelect"),
    hudCashValue: document.getElementById("hudCashValue"),
    hudMessagesCount: document.getElementById("hudMessagesCount"),
    enableMicBtn: document.getElementById("enableMicBtn"),
    rideModeBtn: document.getElementById("rideModeBtn"),
    resumeSafetyBtn: document.getElementById("resumeSafetyBtn"),
    micStatusBanner: document.getElementById("micStatusBanner"),
    activeAlertBanner: document.getElementById("activeAlertBanner"),
    alertChannelBadge: document.getElementById("alertChannelBadge"),
    alertTitle: document.getElementById("alertTitle"),
    alertBody: document.getElementById("alertBody"),
    statusOrb: document.getElementById("statusOrb"),
    orbLabel: document.getElementById("orbLabel"),
    orbSubLabel: document.getElementById("orbSubLabel"),
    confirmActionDeck: document.getElementById("confirmActionDeck"),
    confirmPromptHint: document.getElementById("confirmPromptHint"),
    confirmButtonsGroup: document.getElementById("confirmButtonsGroup"),
    disambigButtonsGroup: document.getElementById("disambigButtonsGroup"),
    confirmYesBtn: document.getElementById("confirmYesBtn"),
    confirmCancelBtn: document.getElementById("confirmCancelBtn"),
    chooseCustomerBtn: document.getElementById("chooseCustomerBtn"),
    chooseBrotherBtn: document.getElementById("chooseBrotherBtn"),
    disambigCancelBtn: document.getElementById("disambigCancelBtn"),
    senderTag: document.getElementById("senderTag"),
    intentTag: document.getElementById("intentTag"),
    langTag: document.getElementById("langTag"),
    replyStateTag: document.getElementById("replyStateTag"),
    transcriptPreview: document.getElementById("transcriptPreview"),
    copilotReply: document.getElementById("copilotReply"),
    drawerToggleBtn: document.getElementById("drawerToggleBtn"),
    drawerChevron: document.getElementById("drawerChevron"),
    drawerContent: document.getElementById("drawerContent"),
    simulatorForm: document.getElementById("simulatorForm"),
    simTranscriptInput: document.getElementById("simTranscriptInput"),
    windNoiseToggle: document.getElementById("windNoiseToggle"),
    windThresholdHint: document.getElementById("windThresholdHint"),
    confidenceSlider: document.getElementById("confidenceSlider"),
    confidenceVal: document.getElementById("confidenceVal"),
    durationSlider: document.getElementById("durationSlider"),
    durationVal: document.getElementById("durationVal"),
    resetDemoBtn: document.getElementById("resetDemoBtn"),
    shiftCashTotal: document.getElementById("shiftCashTotal"),
    sentMessagesBadge: document.getElementById("sentMessagesBadge"),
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
    shift_cash_total: 0,
    sent_messages: [],
  };

  let currentNoiseLevel = "low";
  let currentOrbState = "idle";
  let isMuted = false;
  let isSpeaking = false;
  let isListening = false;
  let micBlocked = false;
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
      // Ignore Web Audio autoplay blocks.
    }
  }

  function updateOrbAnimation() {
    const animate =
      isListening ||
      isSpeaking ||
      currentOrbState === "blue" ||
      currentOrbState === "amber";
    dom.statusOrb.classList.toggle("is-animating", animate);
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
    updateOrbAnimation();

    utterance.onend = () => {
      isSpeaking = false;
      updateOrbAnimation();
      if (openWindowAfter && appState.ride_mode_active && !appState.paused_for_safety) {
        startListeningWindow(6000);
      }
    };
    utterance.onerror = () => {
      isSpeaking = false;
      updateOrbAnimation();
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
    updateOrbAnimation();
  }

  function setMicBlockedState(blocked, message = "") {
    micBlocked = blocked;
    dom.enableMicBtn.classList.toggle("hidden", !blocked);
    if (message) {
      dom.micStatusBanner.textContent = message;
      dom.micStatusBanner.classList.remove("hidden");
    } else if (!blocked) {
      dom.micStatusBanner.classList.add("hidden");
    }
  }

  function startListeningWindow(durationMs = 6000) {
    if (!SpeechRecognitionAPI) {
      setMicBlockedState(
        true,
        "Live browser mic unsupported here — use Enable Mic or the Live Voice Simulator."
      );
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
      setMicBlockedState(false);
      updateOrbAnimation();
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
      updateOrbAnimation();
      if (
        event.error === "not-allowed" ||
        event.error === "service-not-allowed" ||
        event.error === "audio-capture"
      ) {
        setMicBlockedState(
          true,
          "Microphone permission blocked — click Enable Mic or use the Voice Simulator."
        );
      }
    };

    rec.onend = async () => {
      isListening = false;
      updateOrbAnimation();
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
      setMicBlockedState(
        true,
        "Microphone permission blocked — click Enable Mic or use the Voice Simulator."
      );
    }
  }

  async function retryMicrophoneAccess() {
    ensureAudioContext();
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((track) => track.stop());
        setMicBlockedState(false);
      } catch (_) {
        setMicBlockedState(
          true,
          "Mic permission still blocked in browser settings — allow mic & click Enable Mic, or use Voice Simulator."
        );
        return;
      }
    }

    if (!SpeechRecognitionAPI) {
      dom.micStatusBanner.textContent =
        "Browser speech recognition API unavailable in this browser — use the Live Voice Simulator on the right.";
      dom.micStatusBanner.classList.remove("hidden");
      return;
    }

    if (!appState.ride_mode_active) {
      await toggleRideMode(true);
    } else {
      startListeningWindow(6000);
    }
  }

  function setOrbState(orbState, customLabel = null, customSub = null) {
    const valid = ["idle", "blue", "amber", "green", "red"].includes(orbState) ? orbState : "idle";
    currentOrbState = valid;
    dom.statusOrb.className = `status-orb state-${valid}`;
    const info = ORB_TITLES[valid];
    dom.orbLabel.textContent = customLabel || info.label;
    dom.orbSubLabel.textContent = customSub || info.sub;
    updateOrbAnimation();
  }

  function updateDialogueTags(state, meta = {}) {
    // Sender Tag
    let sender = meta.sender || "Rider";
    if (state.pending_action) {
      sender = state.pending_action.contact || state.pending_action.note || sender;
    } else if (state.pending_disambiguation) {
      sender = "Ravi (Choose Contact)";
    } else if (state.active_alert) {
      sender = state.active_alert.sender || state.active_alert.location_ref || sender;
    }
    dom.senderTag.textContent = sender;

    // Intent Tag
    let rawIntent = meta.intent || null;
    if (!rawIntent && state.pending_action) {
      rawIntent = state.pending_action.intent;
    } else if (!rawIntent && state.pending_disambiguation) {
      rawIntent = "disambiguate";
    }
    const intentText =
      meta.intentLabel ||
      (rawIntent ? INTENT_LABELS[rawIntent] || rawIntent : state.ride_mode_active ? "Listening" : "Standby");
    dom.intentTag.textContent = intentText;

    // Language Tag
    const lang = meta.language || (state.pending_action && state.pending_action.language);
    if (lang) {
      dom.langTag.textContent = lang.charAt(0).toUpperCase() + lang.slice(1);
      dom.langTag.classList.remove("hidden");
    } else {
      dom.langTag.classList.add("hidden");
    }
  }

  function renderState(state, orbOverride = null, meta = {}) {
    appState = state;

    // Top HUD live badges
    const cashTotal = Number(state.shift_cash_total || 0);
    const sentCount = (state.sent_messages || []).length;
    dom.hudCashValue.textContent = `₹${cashTotal}`;
    dom.hudMessagesCount.textContent = String(sentCount);
    dom.sentMessagesBadge.textContent = String(sentCount);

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

    // Active alert banner + highlight matching pill
    const activeType = state.active_alert ? state.active_alert.alert_type : null;
    document.querySelectorAll(".pill-alert[data-alert]").forEach((pill) => {
      pill.classList.toggle("is-active", pill.dataset.alert === activeType);
    });

    if (state.active_alert) {
      dom.activeAlertBanner.classList.remove("hidden");
      dom.alertChannelBadge.textContent = state.active_alert.channel;
      dom.alertTitle.textContent = state.active_alert.title;
      dom.alertBody.textContent = state.active_alert.body;
    } else {
      dom.activeAlertBanner.classList.add("hidden");
    }

    // Confirmation Deck lighting up during Amber
    const showConfirm = Boolean(state.pending_action);
    const showDisambig = Boolean(state.pending_disambiguation);
    const isAmberPending = showConfirm || showDisambig;

    dom.confirmActionDeck.classList.toggle("is-amber-active", isAmberPending);
    dom.confirmButtonsGroup.classList.toggle("hidden", showDisambig);
    dom.disambigButtonsGroup.classList.toggle("hidden", !showDisambig);
    dom.disambigButtonsGroup.classList.toggle("has-three", showDisambig);

    dom.confirmYesBtn.disabled = !showConfirm;
    dom.confirmCancelBtn.disabled = !showConfirm;
    dom.confirmYesBtn.classList.toggle("is-lit", showConfirm);
    dom.confirmCancelBtn.classList.toggle("is-lit", showConfirm);

    if (showConfirm) {
      dom.confirmPromptHint.textContent =
        "Amber Confirmation Active — say Yes / Haan / Avunu or tap below";
    } else if (showDisambig) {
      dom.confirmPromptHint.textContent =
        "Multiple contacts matched 'Ravi' — choose one below or speak aloud";
    } else {
      dom.confirmPromptHint.textContent =
        "Voice Confirmation Ready — Yes / Cancel light up during Amber confirmation";
    }

    // Determine Orb State
    let resolvedOrb = orbOverride;
    if (!resolvedOrb) {
      if (state.paused_for_safety) resolvedOrb = "red";
      else if (isAmberPending) resolvedOrb = "amber";
      else if (state.ride_mode_active) resolvedOrb = "blue";
      else resolvedOrb = "idle";
    }

    let customLabel = null;
    let customSub = null;
    if (resolvedOrb === "red") {
      if (state.paused_for_safety) {
        customLabel = "SAFETY PAUSE";
        customSub = "Tap Resume After Stop to continue";
      } else {
        customLabel = "WIND RETRY";
        customSub = "Wind noise too high — repeat clearly";
      }
    }
    setOrbState(resolvedOrb, customLabel, customSub);

    const stateLabels = {
      idle: "Idle",
      blue: "Listening",
      amber: "Confirming",
      green: "Sent",
      red: state.paused_for_safety ? "Safety Pause" : "Wind Retry",
    };
    dom.replyStateTag.textContent = stateLabels[resolvedOrb] || "Ready";

    updateDialogueTags(state, meta);

    // Shift Cash Total & Ledger
    dom.shiftCashTotal.textContent = `₹${cashTotal}`;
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
        <span class="item-meta">${escapeHtml(c.phone)} • ${escapeHtml(c.preferred_language)}</span>`;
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

  function setWindNoiseLevel(level) {
    currentNoiseLevel = ["low", "medium", "high"].includes(level) ? level : "low";
    dom.windNoiseToggle.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.noise === currentNoiseLevel);
    });
    const threshold = currentNoiseLevel === "high" ? "0.70" : "0.55";
    dom.windThresholdHint.textContent = `Gate ≥ ${threshold}`;
  }

  async function toggleRideMode(forceActive = null) {
    ensureAudioContext();
    const nextActive = forceActive !== null ? forceActive : !appState.ride_mode_active;
    const data = await apiRequest("/api/ride-mode", "POST", {
      active: nextActive,
      language: dom.languageSelect.value,
    });
    dom.copilotReply.textContent = data.spoken_reply;
    renderState(data.state, data.orb_state, {
      sender: "Rider",
      intentLabel: nextActive ? "Ride Active" : "Standby",
    });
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
    dom.copilotReply.textContent = data.spoken_reply;
    renderState(data.state, data.orb_state, {
      sender: data.alert && data.alert.sender,
      intentLabel: data.alert && data.alert.channel,
    });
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

    dom.transcriptPreview.textContent = transcript || "(silence)";

    const data = await apiRequest("/api/parse-voice", "POST", {
      transcript,
      confidence,
      duration_ms: durationMs,
      noise_level: currentNoiseLevel,
      language: dom.languageSelect.value,
    });

    if (data.status === "ignored_spike") {
      dom.copilotReply.textContent = "Ignored short horn/bump spike (<400ms).";
      renderState(data.state, data.orb_state, {
        sender: "NoiseGuard",
        intentLabel: "Horn Spike Ignored",
      });
      return;
    }

    dom.copilotReply.textContent = data.spoken_reply || "Ready.";

    const meta = {
      intent: data.intent,
      language: data.language,
      sender:
        (data.pending_action && (data.pending_action.contact || data.pending_action.note)) ||
        (data.executed_entry && (data.executed_entry.contact || data.executed_entry.note)) ||
        undefined,
    };
    if (data.status === "low_confidence_retry" || data.status === "paused_for_safety") {
      meta.sender = "NoiseGuard";
      meta.intentLabel =
        data.status === "paused_for_safety" ? "Safety Pause" : "Wind Retry";
    }

    renderState(data.state, data.orb_state, meta);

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
    const pendingBefore = appState.pending_action;
    const data = await apiRequest("/api/confirm", "POST", { reply: replyText });
    dom.transcriptPreview.textContent = replyText;
    dom.copilotReply.textContent = data.spoken_reply;
    renderState(data.state, data.orb_state, {
      sender:
        (data.entry && (data.entry.contact || data.entry.note)) ||
        (pendingBefore && (pendingBefore.contact || pendingBefore.note)) ||
        "Rider",
      intentLabel: data.status === "executed" ? "Sent / Logged" : "Cancelled",
    });
    if (data.orb_state === "green") {
      playChime("confirm");
    }
    speakText(data.spoken_reply, false);
  }

  async function initMicPermissionWatcher() {
    if (!SpeechRecognitionAPI) {
      setMicBlockedState(true);
      return;
    }
    if (navigator.permissions && navigator.permissions.query) {
      try {
        const status = await navigator.permissions.query({ name: "microphone" });
        const sync = () => {
          if (status.state === "denied") {
            setMicBlockedState(
              true,
              "Microphone permission blocked — click Enable Mic or use the Voice Simulator."
            );
          } else if (status.state === "granted") {
            setMicBlockedState(false);
          }
        };
        sync();
        status.onchange = sync;
      } catch (_) {
        // Permissions API query for microphone is not supported in all browsers.
      }
    }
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
    dom.enableMicBtn.addEventListener("click", () => retryMicrophoneAccess());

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
      const collapsed = dom.drawerContent.classList.toggle("mobile-collapsed");
      dom.drawerToggleBtn.setAttribute("aria-expanded", String(!collapsed));
      dom.drawerChevron.textContent = collapsed ? "▼ Expand" : "▲ Collapse";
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

    dom.windNoiseToggle.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => setWindNoiseLevel(btn.dataset.noise));
    });

    dom.confidenceSlider.addEventListener("input", () => {
      dom.confidenceVal.textContent = parseFloat(dom.confidenceSlider.value).toFixed(2);
    });

    dom.durationSlider.addEventListener("input", () => {
      dom.durationVal.textContent = `${dom.durationSlider.value}ms`;
    });

    dom.confirmYesBtn.addEventListener("click", () => {
      if (!dom.confirmYesBtn.disabled) submitConfirmation("Yes");
    });
    dom.confirmCancelBtn.addEventListener("click", () => {
      if (!dom.confirmCancelBtn.disabled) submitConfirmation("Cancel");
    });
    dom.chooseCustomerBtn.addEventListener("click", () => submitVoiceCommand("Ravi Customer"));
    dom.chooseBrotherBtn.addEventListener("click", () => submitVoiceCommand("Ravi Brother"));
    dom.disambigCancelBtn.addEventListener("click", () => submitConfirmation("Cancel"));

    dom.resetDemoBtn.addEventListener("click", async () => {
      const data = await apiRequest("/api/reset", "POST", {});
      dom.transcriptPreview.textContent = "Ready when you start Ride Mode.";
      dom.copilotReply.textContent = data.spoken_reply;
      renderState(data.state, "idle", { sender: "Rider", intentLabel: "Standby" });
    });
  }

  async function init() {
    bindEvents();
    setWindNoiseLevel("low");
    initMicPermissionWatcher();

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
