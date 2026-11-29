(() => {
  "use strict";

  /* ─── dial build (identical to design) ─────────────────────────────── */
  const NS = "http://www.w3.org/2000/svg";
  (function () {
    const t = document.querySelector("#ticks");
    for (let i = 0; i < 72; i++) {
      const a = i * 5, long = i % 6 === 0, l = document.createElementNS(NS, "line");
      l.setAttribute("x1", 160); l.setAttribute("x2", 160);
      l.setAttribute("y1", long ? 4 : 10); l.setAttribute("y2", long ? 20 : 16);
      l.setAttribute("transform", "rotate(" + a + " 160 160)");
      if (long) l.setAttribute("class", "l");
      t.appendChild(l);
    }
    const b = document.querySelector("#bars");
    for (let i = 0; i < 48; i++) {
      const g = document.createElementNS(NS, "g"), l = document.createElementNS(NS, "line");
      g.setAttribute("transform", "rotate(" + (i * 7.5) + " 160 160)");
      l.setAttribute("x1", 160); l.setAttribute("x2", 160);
      l.setAttribute("y1", 72); l.setAttribute("y2", 40);
      l.setAttribute("class", "bar-v");
      l.style.setProperty("--d", (0.7 + Math.random() * 0.9).toFixed(2) + "s");
      l.style.setProperty("--dl", (-Math.random() * 1.5).toFixed(2) + "s");
      g.appendChild(l); b.appendChild(g);
    }
  })();

  /* ─── state ─────────────────────────────────────────────────────────── */
  let ride = false, voiceOn = true, startedAt = 0;
  let micOK = true, recObj = null, paused = false;
  let windHigh = false;        // local only – affects the confidence threshold hint chip label
  let shiftSent = 0, shiftCash = 0;
  let wakeLock = null;

  async function acquireWakeLock() {
    if ("wakeLock" in navigator) {
      try {
        wakeLock = await navigator.wakeLock.request("screen");
      } catch (e) { /* ignore unsupported or denied wake lock */ }
    }
  }

  async function releaseWakeLock() {
    if (wakeLock) {
      try { await wakeLock.release(); } catch (e) { /* ignore */ }
      wakeLock = null;
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && ride) {
      acquireWakeLock();
    }
  });

  /* ─── lang helper ───────────────────────────────────────────────────── */
  const $ = s => document.querySelector(s);
  function bcp47() {
    const v = $("#lang").value;
    if (v === "hinglish" || v === "tenglish" || v === "auto") return "en-IN";
    if (v === "hindi") return "hi-IN";
    if (v === "telugu") return "te-IN";
    return "en-IN";
  }
  function apiLang() { return $("#lang").value || "auto"; }

  /* ─── API helpers ───────────────────────────────────────────────────── */
  async function api(path, method = "GET", body = null) {
    const opts = { method, headers: { "Content-Type": "application/json" } };
    if (body) opts.body = JSON.stringify(body);
    const r = await fetch(path, opts);
    if (!r.ok) throw new Error("HTTP " + r.status + " " + path);
    return r.json();
  }

  /* ─── notices ───────────────────────────────────────────────────────── */
  function notice(msg) {
    const n = $("#notice");
    n.textContent = msg;
    n.classList.toggle("on", !!msg);
  }

  /* ─── log ───────────────────────────────────────────────────────────── */
  function addLog(text, isAlert) {
    const ul = $("#log");
    const e = ul.querySelector(".empty");
    if (e) e.remove();
    const li = document.createElement("li");
    if (isAlert) li.className = "alert";
    const d = new Date(), tm = document.createElement("time");
    tm.textContent = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const s = document.createElement("span");
    s.textContent = text;
    if (text && text.includes("ridevoice.app/live/eta-12m")) {
      const badge = document.createElement("span");
      badge.className = "demo-badge";
      badge.textContent = "Demo link";
      s.appendChild(badge);
    }
    li.append(tm, s);
    ul.prepend(li);
    while (ul.children.length > 7) ul.lastChild.remove();
  }

  /* ─── stats display ─────────────────────────────────────────────────── */
  function updateStats(state) {
    if (state) {
      shiftSent = (state.sent_messages || []).length;
      shiftCash = state.shift_cash_total || 0;
    }
    $("#sTrips").textContent = shiftSent;
    $("#sEarn").textContent = "₹" + shiftCash;
    const m = ride ? Math.floor((Date.now() - startedAt) / 60000) : 0;
    $("#sTime").textContent = m + "m";
  }
  setInterval(updateStats, 30000);

  /* ─── stage state helpers (design's visual states) ───────────────────── */
  function setState(s, label, hint) {
    $("#stage").dataset.state = s;
    $("#coreLabel").textContent = label;
    $("#coreHint").textContent = hint || "";
  }
  function idleLook() { setState("idle", "Ready", "Tap to start ride mode"); }
  function listenLook() { setState("listening", "Listening", "Speak Hinglish, Tenglish or English"); }

  /* ─── TTS ───────────────────────────────────────────────────────────── */
  function say(text, after) {
    $("#reply").textContent = text;
    if (voiceOn && "speechSynthesis" in window) {
      try {
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = bcp47(); u.rate = 1.02;
        if ($("#stage").dataset.state !== "alert") setState("speaking", "Speaking", "");
        u.onend = u.onerror = () => {
          if (ride && !paused) listenLook();
          if (after) after();
        };
        speechSynthesis.speak(u);
        return;
      } catch (e) { /* fall through */ }
    }
    if (ride && !paused) setTimeout(listenLook, 900);
    if (after) setTimeout(after, 900);
  }

  /* ─── chime ─────────────────────────────────────────────────────────── */
  function chime() {
    try {
      const a = new (window.AudioContext || window.webkitAudioContext)();
      [880, 1175].forEach((f, i) => {
        const o = a.createOscillator(), g = a.createGain(), t = a.currentTime + i * 0.14;
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.15, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
        o.connect(g); g.connect(a.destination);
        o.start(t); o.stop(t + 0.3);
      });
    } catch (e) { /* silent fail */ }
  }

  /* ─── apply backend state snapshot ──────────────────────────────────── */
  function applyState(state, orbOverride) {
    // paused / safety
    paused = !!state.paused_for_safety;
    $("#resume").hidden = !paused;

    // alert banner in alert state
    if (state.paused_for_safety) {
      setState("alert", "Paused", "Tap I'm stopped to resume");
    } else if (state.pending_action || state.pending_disambiguation) {
      setState("thinking", "Confirm?", "Say Yes or Cancel");
    } else if (state.ride_mode_active) {
      listenLook();
    } else {
      idleLook();
    }

    // override if explicitly supplied
    if (orbOverride === "green") setState("speaking", "Sent ✓", "");
    if (orbOverride === "red") setState("alert", paused ? "Paused" : "Retry", paused ? "Tap I'm stopped to resume" : "Say it again");

    updateStats(state);
  }

  /* ─── main voice / command dispatch via API ──────────────────────────── */
  async function handle(raw, conf = 1, dur = 1000) {
    const text = (raw || "").trim();
    if (!text) return;

    if (!ride) await startRide(true);
    if (paused) return;

    if (dur < 400) {
      addLog("Horn spike ignored (under 400 ms)");
      return;
    }

    $("#said").textContent = text;
    setState("thinking", "Thinking", "");

    try {
      const data = await api("/api/parse-voice", "POST", {
        transcript: text,
        confidence: conf,
        duration_ms: dur,
        noise_level: windHigh ? "high" : "low",
        language: apiLang(),
      });

      if (data.status === "ignored_spike") {
        addLog("Horn spike ignored (under 400 ms)");
        if (ride && !paused) listenLook();
        return;
      }

      const st = data.state || {};
      applyState(st, data.orb_state);

      if (data.orb_state === "red" || data.status === "paused_for_safety") {
        addLog(data.spoken_reply || "Safety pause", true);
        say(data.spoken_reply || "Paused for safety.");
        return;
      }

      if (data.status === "low_confidence_retry") {
        addLog("Low confidence – " + data.spoken_reply, true);
        setState("alert", "Too noisy", "Say it again slowly");
        say(data.spoken_reply || "Too much wind noise. Say that again.");
        return;
      }

      if (data.orb_state === "green") chime();
      const logLine =
        data.executed_entry &&
        data.executed_entry.message_text &&
        data.executed_entry.message_text.includes("ridevoice.app/live/eta-12m")
          ? `To ${data.executed_entry.contact}: ${data.executed_entry.message_text}`
          : data.spoken_reply;
      if (logLine) addLog(logLine, false);
      say(data.spoken_reply || "Done.");

    } catch (err) {
      addLog("Error: " + err.message, true);
      say("Sorry, something went wrong.");
    }
  }

  /* ─── simulate incoming WhatsApp alert via API ───────────────────────── */
  async function simAlert() {
    if (!ride) await startRide(true);
    chime();
    $("#said").textContent = "Incoming WhatsApp";
    try {
      const data = await api("/api/simulate-alert", "POST", { alert_type: "whatsapp" });
      addLog("WhatsApp from Ravi Customer");
      applyState(data.state || {}, data.orb_state);
      say(data.spoken_reply || "WhatsApp from Ravi Customer. Say Reply or Ignore.");
    } catch (err) {
      addLog("Alert error: " + err.message, true);
      say("WhatsApp from Ravi Customer: Where are you? Say Reply or Ignore.");
    }
  }

  /* ─── chip builder ───────────────────────────────────────────────────── */
  function addChip(box, label, fn) {
    const b = document.createElement("button");
    b.className = "chip";
    b.textContent = label;
    b.onclick = () => fn(b);
    document.querySelector(box).appendChild(b);
  }

  // Voice command chips (#chips)
  addChip("#chips", "Reply (Hinglish)", () => handle("Tell Ravi main signal pe hoon paanch minute lagenge", 0.89, 1700));
  addChip("#chips", "Reply (Tenglish)", () => handle("Ravi ki cheppu 5 minutes lo main gate daggara untanu", 0.88, 1800));
  addChip("#chips", "Live location",   () => handle("Send my live location to Mom", 0.92, 1400));
  addChip("#chips", "Log cash",        () => handle("Log 350 rupees cash collected from Flat 302", 0.90, 1600));
  addChip("#chips", "Yes",             () => handle("Yes"));
  addChip("#chips", "Cancel",          () => handle("Cancel"));

  // Scenario chips (#scen)
  addChip("#scen", "Incoming WhatsApp",  () => simAlert());
  addChip("#scen", "Horn burst",         () => handle("(horn)", 1, 250));
  addChip("#scen", "Muffled speech",     () => handle("mmm sig...", 0.4, 1200));
  addChip("#scen", "High wind: off",     b => {
    windHigh = !windHigh;
    b.textContent = "High wind: " + (windHigh ? "on" : "off");
    addLog("Confidence gate set to " + (windHigh ? "0.70" : "0.55"));
  });

  /* ─── ride mode start / stop (via API) ──────────────────────────────── */
  async function startRide(silent) {
    if (ride) return;
    ride = true; startedAt = Date.now();
    $("#rideBtn").textContent = "Stop ride mode";
    $("#rideBtn").className = "btn quiet";
    $("#head").textContent = "Ride mode is on.";
    $("#subline").textContent = "Say a command. I will answer out loud so you never look down.";
    listenLook();
    startRec();
    acquireWakeLock();

    try {
      const data = await api("/api/ride-mode", "POST", { active: true, language: apiLang() });
      applyState(data.state || {}, data.orb_state);
      if (!silent) {
        addLog("Ride mode started");
        say(data.spoken_reply || "Ride mode active. Listening.");
      }
    } catch (err) {
      addLog("Ride mode error: " + err.message, true);
    }
  }

  async function stopRide() {
    paused = false;
    ride = false;
    releaseWakeLock();
    try { recObj && recObj.stop(); } catch (e) { /* ignore */ }
    try { speechSynthesis.cancel(); } catch (e) { /* ignore */ }
    $("#resume").hidden = true;
    $("#rideBtn").textContent = "Start ride mode";
    $("#rideBtn").className = "btn";
    $("#head").textContent = "Keep your eyes on the road.";
    $("#subline").textContent = "Start ride mode and talk in Hinglish, Tenglish or English. RideVoice handles the phone.";
    idleLook();

    try {
      const data = await api("/api/ride-mode", "POST", { active: false, language: apiLang() });
      updateStats(data.state || {});
    } catch (err) { /* ignore */ }
  }

  /* ─── speech recognition ─────────────────────────────────────────────── */
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  function startRec() {
    if (!SR) {
      micOK = false;
      notice("This browser has no speech input. Use the test panel and every command still works.");
      return;
    }
    try {
      recObj = new SR();
      recObj.lang = bcp47();
      recObj.interimResults = false;
      recObj.continuous = false;
      recObj.onresult = e => handle(e.results[0][0].transcript, e.results[0][0].confidence || 1);
      recObj.onerror = e => {
        if (e.error === "not-allowed" || e.error === "service-not-allowed") {
          micOK = false;
          notice("Mic permission is blocked. Allow it in the address bar, or use the test panel.");
        }
      };
      recObj.onend = () => {
        if (ride && micOK && $("#stage").dataset.state === "listening") {
          try { recObj.start(); } catch (e) { /* ignore */ }
        }
      };
      recObj.start();
    } catch (e) {
      micOK = false;
      notice("Mic could not start. Use the test panel.");
    }
  }

  /* ─── resume from safety pause (via API) ────────────────────────────── */
  $("#resume").onclick = async () => {
    paused = false;
    $("#resume").hidden = true;
    addLog("Resumed");
    listenLook();
    try {
      const data = await api("/api/ride-mode", "POST", { active: true, language: apiLang() });
      applyState(data.state || {}, data.orb_state);
    } catch (err) { /* ignore */ }
    say("Resumed. Listening.");
  };

  /* ─── hints ──────────────────────────────────────────────────────────── */
  const HINTS = {
    "auto":    "Start with Incoming WhatsApp, then say: \u201cTell Ravi I\u2019m at the signal, five minutes\u201d.",
    "english": "Say: \u201cTell Ravi I\u2019m at the signal, five minutes\u201d.",
    "hinglish":"Bolo: \u201cRavi ko bol main signal pe hoon, paanch minute\u201d.",
    "hindi":   "Bolo: \u201cRavi ko bol main signal pe hoon, paanch minute\u201d.",
    "tenglish":"Cheppandi: \u201cRavi ki cheppu 5 minutes lo main gate daggara untanu\u201d.",
    "telugu":  "Cheppandi: \u201cRavi ki cheppu 5 minutes lo vastanu\u201d.",
  };
  $("#hint").textContent = HINTS.auto;

  /* ─── event bindings ─────────────────────────────────────────────────── */
  $("#rideBtn").onclick  = () => ride ? stopRide() : startRide();
  $("#core").onclick     = () => ride ? stopRide() : startRide();

  $("#send").onclick = () => { const v = $("#txt").value; handle(v); $("#txt").value = ""; };
  $("#txt").addEventListener("keydown", e => {
    if (e.key === "Enter") { handle($("#txt").value); $("#txt").value = ""; }
  });

  $("#voiceBtn").onclick = () => {
    voiceOn = !voiceOn;
    $("#voiceBtn").setAttribute("aria-pressed", voiceOn);
    $("#voiceTxt").textContent = voiceOn ? "Voice on" : "Voice off";
    if (!voiceOn) try { speechSynthesis.cancel(); } catch (e) { /* ignore */ }
  };

  $("#lang").onchange = () => {
    $("#hint").textContent = HINTS[$("#lang").value] || HINTS.auto;
    if (ride) { try { recObj && recObj.stop(); } catch (e) { /* ignore */ } }
  };

  $("#themeBtn").onclick = () => {
    const r = document.documentElement;
    const dark = r.dataset.theme ? r.dataset.theme === "dark" : matchMedia("(prefers-color-scheme:dark)").matches;
    r.dataset.theme = dark ? "light" : "dark";
  };

  /* ─── boot: load initial state from backend ──────────────────────────── */
  (async () => {
    try {
      const [health, state] = await Promise.all([api("/api/health"), api("/api/state")]);
      updateStats(state);
      if (health.cloud_ai_configured) {
        // keep default pill text as is (design uses a static pill)
      }
    } catch (err) {
      notice("Could not reach RideVoice backend. Start the server first.");
    }
  })();
})();
