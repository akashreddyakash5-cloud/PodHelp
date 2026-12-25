// PodHelp Content Script for supported and compatible video players
// Reads live YouTube captions (CC) or Microphone speech, detects difficult/heavy words,
// makes words clickable, and shows simple English + Telugu meanings & audio pronunciation.

(() => {
  if (window.__podhelpInitialized) return;
  window.__podhelpInitialized = true;

  const state = {
    ready: false,
    enabled: true,
    minimized: false,
    listenMode: "captions", // "captions" | "mic"
    autoEnableCaptions: true,
    activeTab: "live", // "live" | "dictionary" | "saved" | "ask-ai"
    liveTerms: [],
    savedTerms: [],
    customDictionary: {},
    teluguCache: {},
    teluguPronCache: {},
    captionHistory: [],
    fullTranscript: [],
    transcriptStatus: "idle", // "idle" | "loading" | "full" | "unavailable"
    transcriptVideoId: "",
    aiMessages: [],
    aiLanguage: "both",
    aiLoading: false,
    lastCaptionText: "",
    searchQuery: "",
    searchResult: null,
    recognition: null,
    pageUrl: "",
    panelHiddenByUser: false,
    active: false,
    micRequested: false,
    captionObserver: null,
    pollInterval: null,
    autoCaptionAttemptedForUrl: "",
    pendingLookups: new Set(),
    notFoundCache: new Set(),
    pendingTelugu: new Set()
  };

  chrome.storage.local.get(
    ["podhelpEnabled", "listenMode", "autoEnableCaptions", "savedTerms", "customDictionary", "teluguCache", "teluguPronCache"],
    (data) => {
      if (typeof data.podhelpEnabled === "boolean") state.enabled = data.podhelpEnabled;
      // Microphone is started only by a fresh explicit action on the current video.
      state.listenMode = "captions";
      if (typeof data.autoEnableCaptions === "boolean") state.autoEnableCaptions = data.autoEnableCaptions;
      if (Array.isArray(data.savedTerms)) state.savedTerms = data.savedTerms;
      if (data.customDictionary && typeof data.customDictionary === "object") {
        state.customDictionary = data.customDictionary;
      }
      if (data.teluguCache && typeof data.teluguCache === "object") {
        state.teluguCache = data.teluguCache;
      }
      if (data.teluguPronCache && typeof data.teluguPronCache === "object") {
        state.teluguPronCache = data.teluguPronCache;
      }
      state.ready = true;
      syncVideoPage();
      setInterval(syncVideoPage, 1200);
    }
  );

  function initUI() {
    if (document.getElementById("podhelp-root")) return;

    const root = document.createElement("div");
    root.id = "podhelp-root";
    if (!isWatchPage()) {
      root.classList.add("podhelp-hidden");
    }

    root.innerHTML = `
      <div class="podhelp-header">
        <div class="podhelp-brand">
          <span class="podhelp-logo-dot" id="podhelp-dot"></span>
          <span>PodHelp</span>
          <span class="podhelp-status-pill" id="podhelp-status-pill">Listening</span>
        </div>
        <div class="podhelp-header-actions">
          <button class="podhelp-icon-btn" id="podhelp-ai-header-btn" title="Ask PodHelp AI about this video">Ask AI</button>
          <button class="podhelp-icon-btn" id="podhelp-mode-btn" title="Switch between video captions and microphone">CC</button>
          <button class="podhelp-icon-btn" id="podhelp-toggle-btn" title="Pause / Resume PodHelp">Pause</button>
          <button class="podhelp-icon-btn" id="podhelp-min-btn" title="Minimize / Expand">—</button>
        </div>
      </div>

      <div class="podhelp-transcript-bar">
        <div class="podhelp-transcript-label">
          <span>Live Captions (Click any word)</span>
          <span id="podhelp-mode-label">Mode: Captions</span>
        </div>
        <div id="podhelp-transcript-text">Waiting for podcast speech or captions...</div>
      </div>

      <div class="podhelp-search-bar">
        <input type="text" class="podhelp-search-input" id="podhelp-search-input" placeholder="Look up any word (e.g. irresponsible, RAG)..." />
        <button class="podhelp-search-btn" id="podhelp-search-btn">Find</button>
      </div>

      <div class="podhelp-tabs">
        <button class="podhelp-tab active" data-tab="live">Live (<span id="podhelp-live-count">0</span>)</button>
        <button class="podhelp-tab" data-tab="dictionary">Dictionary</button>
        <button class="podhelp-tab" data-tab="saved">Saved (<span id="podhelp-saved-count">0</span>)</button>
        <button class="podhelp-tab" data-tab="ask-ai">Ask AI</button>
      </div>

      <div class="podhelp-body" id="podhelp-body"></div>

      <!-- Clean, Simple Word Explanation Popup -->
      <div class="podhelp-word-popup podhelp-hidden" id="podhelp-word-popup">
        <div class="podhelp-popup-top">
          <span id="podhelp-popup-title">Word Meaning</span>
          <button class="podhelp-popup-close" id="podhelp-popup-close" title="Close">×</button>
        </div>
        <div class="podhelp-popup-content" id="podhelp-popup-content"></div>
      </div>
    `;

    document.body.appendChild(root);
    bindUIEvents();
    updateHeaderUI();
    renderBody();
  }

  function bindUIEvents() {
    document.getElementById("podhelp-toggle-btn").addEventListener("click", () => {
      state.enabled = !state.enabled;
      chrome.storage.local.set({ podhelpEnabled: state.enabled });
      if (state.enabled) {
        startListening();
      } else {
        state.micRequested = false;
        if (state.listenMode === "mic") state.listenMode = "captions";
        stopListening();
      }
      updateHeaderUI();
    });

    document.getElementById("podhelp-min-btn").addEventListener("click", () => {
      state.minimized = !state.minimized;
      const root = document.getElementById("podhelp-root");
      root.classList.toggle("podhelp-minimized", state.minimized);
      document.getElementById("podhelp-min-btn").textContent = state.minimized ? "+" : "—";
    });

    document.getElementById("podhelp-mode-btn").addEventListener("click", () => {
      state.listenMode = state.listenMode === "captions" ? "mic" : "captions";
      state.micRequested = state.listenMode === "mic";
      chrome.storage.local.set({ listenMode: state.listenMode });
      startListening();
      updateHeaderUI();
    });

    document.getElementById("podhelp-ai-header-btn").addEventListener("click", () => {
      switchTab("ask-ai");
    });

    document.querySelectorAll(".podhelp-tab").forEach((tabBtn) => {
      tabBtn.addEventListener("click", () => {
        switchTab(tabBtn.dataset.tab);
      });
    });

    const searchInput = document.getElementById("podhelp-search-input");
    const searchBtn = document.getElementById("podhelp-search-btn");

    const runSearch = () => {
      const q = searchInput.value.trim();
      state.searchQuery = q;
      if (!q) {
        state.searchResult = null;
        renderBody();
        return;
      }
      lookupTerm(q);
    };

    searchBtn.addEventListener("click", runSearch);
    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") runSearch();
    });

    // Click any word in the Live Captions bar to open its explanation popup
    document.getElementById("podhelp-transcript-text").addEventListener("click", (e) => {
      const wordEl = e.target.closest(".podhelp-clickable-word");
      if (!wordEl) return;
      const word = wordEl.dataset.word;
      if (word) {
        openWordPopup(word);
      }
    });

    document.getElementById("podhelp-popup-close").addEventListener("click", closeWordPopup);
  }

  function updateHeaderUI() {
    const dot = document.getElementById("podhelp-dot");
    const pill = document.getElementById("podhelp-status-pill");
    const toggleBtn = document.getElementById("podhelp-toggle-btn");
    const modeBtn = document.getElementById("podhelp-mode-btn");
    const modeLabel = document.getElementById("podhelp-mode-label");
    if (!dot || !pill) return;

    if (state.enabled) {
      dot.classList.remove("paused");
      pill.classList.remove("paused");
      pill.textContent = state.listenMode === "mic" ? "Listening (Mic)" : "Listening";
      toggleBtn.textContent = "Pause";
    } else {
      dot.classList.add("paused");
      pill.classList.add("paused");
      pill.textContent = "Paused";
      toggleBtn.textContent = "Resume";
    }

    modeBtn.textContent = state.listenMode === "mic" ? "MIC" : "CC";
    modeBtn.classList.toggle("active", state.listenMode === "mic");
    modeLabel.textContent = state.listenMode === "mic" ? "Mode: Microphone" : "Mode: Captions";
    document.getElementById("podhelp-live-count").textContent = state.liveTerms.length;
    document.getElementById("podhelp-saved-count").textContent = state.savedTerms.length;
  }

  function isYouTubeWatchPage() {
    const host = location.hostname;
    return (host === "www.youtube.com" || host === "www.youtube-nocookie.com") &&
      (location.pathname === "/watch" || location.pathname.startsWith("/embed/"));
  }

  function isTedTalkPage() {
    return location.hostname === "www.ted.com" && location.pathname.startsWith("/talks/");
  }

  function isVimeoPage() {
    return location.hostname === "vimeo.com" || location.hostname === "player.vimeo.com";
  }

  // Open shadow roots are accessible; closed roots and inaccessible cross-origin frames are not.
  let rootCache = [document];
  let rootsCheckedAt = -Infinity;
  function getPlayerRoots() {
    const now = performance.now();
    if (now - rootsCheckedAt < 1800) return rootCache;
    rootsCheckedAt = now;
    const roots = [document];
    for (let i = 0; i < roots.length && roots.length < 100; i++) {
      for (const el of roots[i].querySelectorAll("*")) {
        if (el.shadowRoot && roots.length < 100) roots.push(el.shadowRoot);
      }
    }
    rootCache = roots;
    return roots;
  }

  function visibleElement(el) {
    if (!el || !el.isConnected || !el.getClientRects().length) return false;
    const style = getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden" &&
      style.visibility !== "collapse" && style.opacity !== "0";
  }

  function getMainVideo() {
    const roots = isYouTubeWatchPage() || isTedTalkPage() ? [document] : getPlayerRoots();
    const candidates = [];
    for (const root of roots) {
      for (const video of root.querySelectorAll("video")) {
        const rect = video.getBoundingClientRect();
        if (!visibleElement(video) || rect.width < 120 || rect.height < 68) continue;
        if (video.readyState < 1 && !video.videoWidth) continue;
        const area = rect.width * rect.height;
        candidates.push({ video, score: area * (video.paused || video.ended ? 1 : 3) });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0]?.video || null;
  }

  function isWatchPage() {
    // Known watch pages may initialize before metadata. Other pages require a real visible video.
    return isYouTubeWatchPage() || isTedTalkPage() || Boolean(getMainVideo());
  }

  function stopListening() {
    stopMic();
    if (state.captionObserver) state.captionObserver.disconnect();
    state.captionObserver = null;
    if (state.pollInterval !== null) clearInterval(state.pollInterval);
    state.pollInterval = null;
  }

  function startListening() {
    stopListening();
    if (!state.enabled || !state.active || !isWatchPage()) return;
    if (state.listenMode === "mic" && state.micRequested) {
      startMic();
    } else {
      state.listenMode = "captions";
      startCaptionWatcher();
    }
  }

  function isEnglishSubtitleTrack(track) {
    if (!track) return false;
    const lang = (track.language || "").toLowerCase();
    const label = (track.label || "").toLowerCase();
    const kind = (track.kind || "").toLowerCase();
    return (!kind || kind === "subtitles" || kind === "captions") &&
      (lang === "en" || lang.startsWith("en-") || label.includes("english"));
  }

  function readCuesFromTrack(track) {
    if (!track || !track.activeCues || track.activeCues.length === 0) return "";
    return Array.from(track.activeCues)
      .map(c => (c.text || "").replace(/<[^>]+>/g, " ").trim())
      .filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  }

  function readVideoTracks(video) {
    if (!video) return "";
    const tracks = Array.from(video.textTracks || []).filter(t =>
      t.mode !== "disabled" && (!t.kind || ["subtitles", "captions"].includes(t.kind))
    );
    // Prefer English, then an actively selected track with unspecified language.
    const ordered = [
      ...tracks.filter(isEnglishSubtitleTrack),
      ...tracks.filter(t => !isEnglishSubtitleTrack(t) && !t.language && !t.label)
    ];
    for (const track of ordered) {
      const text = readCuesFromTrack(track);
      if (text) return text;
    }
    return "";
  }

  function readVisibleCaptions(roots, selector, join = false) {
    const texts = [];
    for (const root of roots) {
      for (const node of root.querySelectorAll(selector)) {
        if (node.closest("#podhelp-root, button, [role='button'], nav, header") ||
            !visibleElement(node)) continue;
        const text = (node.textContent || "").replace(/\s+/g, " ").trim();
        if (text && text.length <= 500 && !texts.includes(text)) {
          if (!join) return text;
          texts.push(text);
        }
      }
    }
    return texts.join(" ");
  }

  function getTedSubtitleText() {
    // Preserve the selector verified on TED by the user.
    return readVisibleCaptions([document], "#subtitles-container .whitespace-pre-line", true) ||
      readVideoTracks(getMainVideo()) ||
      readVisibleCaptions([document], ".vjs-text-track-display", true);
  }

  function getVimeoSubtitleText(video) {
    const roots = getPlayerRoots();
    return readVideoTracks(video) ||
      readVisibleCaptions(roots, ".vp-captions, .vp-caption, [data-testid='captions']", true) ||
      getUniversalSubtitleText(video);
  }

  function getUniversalSubtitleText(video = getMainVideo()) {
    if (!video) return "";
    const trackText = readVideoTracks(video);
    if (trackText) return trackText;
    // Exact player-caption selectors, scoped to a video player or its open shadow root.
    // Do not search arbitrary page text, comments, form fields or transcripts.
    const scope = video.closest(".video-js, .plyr, .jwplayer, .mejs__container, [data-player], [data-testid='video-player']") ||
      (video.getRootNode() instanceof ShadowRoot ? video.getRootNode() : video.parentElement);
    if (!scope) return "";
    return readVisibleCaptions([scope],
      ".vjs-text-track-display, .plyr__captions, .jw-captions-text, .mejs__captions-text", true);
  }

  function startCaptionWatcher() {
    tryAutoEnableCaptions();
    const checkCaptions = () => {
      if (!state.enabled || !state.active || state.listenMode !== "captions" || !isWatchPage()) return;
      let text = "";
      if (isYouTubeWatchPage()) {
        text = readVisibleCaptions([document], ".ytp-caption-segment, .captions-text span", true);
      } else if (isTedTalkPage()) {
        text = getTedSubtitleText();
      } else if (isVimeoPage()) {
        text = getVimeoSubtitleText(getMainVideo());
      } else {
        text = getUniversalSubtitleText();
      }
      if (!text) {
        state.lastCaptionText = "";
        return;
      }
      if (text !== state.lastCaptionText) {
        state.lastCaptionText = text;
        processSpokenText(text);
      }
    };
    // Polling handles native cues, DOM captions, and open shadow roots without
    // observing PodHelp's own text changes or duplicating cuechange handlers.
    checkCaptions();
    state.pollInterval = setInterval(checkCaptions, 350);
  }

  function tryAutoEnableCaptions() {
    if (!state.autoEnableCaptions || !isYouTubeWatchPage()) return;
    if (state.autoCaptionAttemptedForUrl === location.href) return;
    const url = location.href;
    const attempt = (remaining) => {
      if (location.href !== url || !state.enabled || !state.autoEnableCaptions ||
          state.listenMode !== "captions" || !state.active) return;
      const ccBtn = document.querySelector(".ytp-subtitles-button");
      if (!ccBtn) {
        if (remaining > 0) setTimeout(() => attempt(remaining - 1), 1000);
        return;
      }
      if (ccBtn.getAttribute("aria-pressed") === "false") ccBtn.click();
      state.autoCaptionAttemptedForUrl = url;
    };
    setTimeout(() => attempt(4), 1000);
  }

  function startMic() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const transcriptEl = document.getElementById("podhelp-transcript-text");
    if (!SpeechRecognition) {
      if (transcriptEl) {
        transcriptEl.textContent = "Speech Recognition is not supported in this browser. Switch to CC mode.";
      }
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-US";

    recognition.onresult = (event) => {
      let combined = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        combined += event.results[i][0].transcript + " ";
      }
      const clean = combined.trim();
      if (clean) {
        processSpokenText(clean);
      }
    };

    recognition.onerror = (e) => {
      if (transcriptEl) {
        transcriptEl.textContent = `Mic error (${e.error}). Ensure mic permission is allowed or switch to CC mode.`;
      }
    };

    recognition.onend = () => {
      if (state.enabled && state.active && state.micRequested && state.listenMode === "mic") {
        try {
          recognition.start();
        } catch (_) { }
      }
    };

    try {
      recognition.start();
      state.recognition = recognition;
    } catch (_) { }
  }

  function stopMic() {
    if (state.recognition) {
      try {
        state.recognition.onend = null;
        state.recognition.stop();
      } catch (_) { }
      state.recognition = null;
    }
  }

  function ensureTelugu(item) {
    const key = (item.key || item.term || "").toLowerCase();
    if (!key) return;
    if (!item.telugu && state.teluguCache[key]) item.telugu = state.teluguCache[key];
    if (!item.teluguPronunciation && state.teluguPronCache[key]) {
      item.teluguPronunciation = state.teluguPronCache[key];
    }
    if (item.telugu && item.teluguPronunciation) return;
    if (state.pendingTelugu.has(key)) return;
    state.pendingTelugu.add(key);

    chrome.runtime.sendMessage({ type: "TRANSLATE_TELUGU", text: item.term || key, definition: item.definition || "" }, (res) => {
      state.pendingTelugu.delete(key);
      if (res && (res.telugu || res.teluguPronunciation)) {
        if (res.telugu) {
          item.telugu = res.telugu;
          state.teluguCache[key] = res.telugu;
        }
        if (res.teluguPronunciation) {
          item.teluguPronunciation = res.teluguPronunciation;
          state.teluguPronCache[key] = res.teluguPronunciation;
        }
        chrome.storage.local.set({
          teluguCache: state.teluguCache,
          teluguPronCache: state.teluguPronCache
        });

        if (state.activeTab === "live") {
          renderBody();
        }
        const popup = document.getElementById("podhelp-word-popup");
        const popupTitle = document.getElementById("podhelp-popup-title");
        if (popup && !popup.classList.contains("podhelp-hidden") && popupTitle && popupTitle.dataset.key === key) {
          renderWordPopupContent(item);
        }
      }
    });
  }

  function addLiveTerm(entry, timestamp) {
    const existingIdx = state.liveTerms.findIndex((t) => t.key === entry.key);
    if (existingIdx !== -1) return false;

    const item = {
      ...entry,
      telugu: entry.telugu || state.teluguCache[entry.key] || "",
      teluguPronunciation: entry.teluguPronunciation || state.teluguPronCache[entry.key] || "",
      timestamp: timestamp || "Live",
      isNew: true
    };
    state.liveTerms.unshift(item);

    if (state.liveTerms.length > 60) {
      state.liveTerms = state.liveTerms.slice(0, 60);
    }

    ensureTelugu(item);
    return true;
  }

  function renderClickableTranscript(text, highlightSet) {
    const transcriptEl = document.getElementById("podhelp-transcript-text");
    if (!transcriptEl) return;

    // Split into words and punctuation/spaces while preserving exact text
    const tokens = text.split(/(\b[a-zA-Z][a-zA-Z'-]*\b)/g);
    transcriptEl.innerHTML = tokens
      .map((tok) => {
        if (/^[a-zA-Z][a-zA-Z'-]*$/.test(tok)) {
          const lower = tok.toLowerCase();
          const isHighlighted = highlightSet.has(lower);
          const cls = isHighlighted
            ? "podhelp-clickable-word podhelp-highlight"
            : "podhelp-clickable-word";
          return `<span class="${cls}" data-word="${escapeHtml(lower)}" title="Click for meaning">${escapeHtml(tok)}</span>`;
        }
        return escapeHtml(tok);
      })
      .join("");
  }

  function processSpokenText(text) {
    const matches = findTermsInText(text, state.customDictionary);
    const candidates = typeof findCandidateBigWords === "function"
      ? findCandidateBigWords(text, state.customDictionary)
      : [];

    const highlightSet = new Set([
      ...matches.map((m) => m.key.toLowerCase()),
      ...candidates.map((c) => c.toLowerCase())
    ]);
    renderClickableTranscript(text, highlightSet);

    const videoEl = getMainVideo() || document.querySelector("video");
    const timeStr = videoEl ? formatSeconds(videoEl.currentTime) : "Live";

    // Buffer caption lines for Ask PodHelp AI context
    const lastEntry = state.captionHistory[state.captionHistory.length - 1];
    if (!lastEntry || lastEntry.text !== text) {
      state.captionHistory.push({ time: timeStr, text });
      if (state.captionHistory.length > 60) {
        state.captionHistory.shift();
      }
    }

    let addedNew = false;
    for (const match of matches) {
      if (addLiveTerm(match, timeStr)) {
        addedNew = true;
      }
    }

    if (addedNew) {
      updateHeaderUI();
      if (state.activeTab === "live") {
        renderBody();
      }
    }

    for (const word of candidates) {
      if (state.pendingLookups.has(word) || state.notFoundCache.has(word)) continue;
      state.pendingLookups.add(word);

      chrome.runtime.sendMessage({ type: "LOOKUP_ONLINE_TERM", term: word }, (res) => {
        state.pendingLookups.delete(word);
        if (res && res.found) {
          const entry = {
            term: capitalizeWord(res.term || word),
            phonetic: res.phonetic || "",
            teluguPronunciation: res.teluguPronunciation || "",
            audioUrl: res.audioUrl || "",
            telugu: res.telugu || "",
            category: res.category || "Vocabulary",
            definition: res.definition,
            example: res.example || "",
            meanings: res.meanings || []
          };

          state.customDictionary[word] = entry;
          chrome.storage.local.set({ customDictionary: state.customDictionary });

          if (addLiveTerm({ key: word, ...entry, source: "Auto Dictionary" }, timeStr)) {
            updateHeaderUI();
            if (state.activeTab === "live") {
              renderBody();
            }
          }
        } else {
          state.notFoundCache.add(word);
        }
      });
    }
  }

  function openWordPopup(rawWord) {
    const lower = rawWord.trim().toLowerCase();
    const popup = document.getElementById("podhelp-word-popup");
    const titleEl = document.getElementById("podhelp-popup-title");
    const contentEl = document.getElementById("podhelp-popup-content");
    if (!popup || !titleEl || !contentEl) return;

    titleEl.textContent = `Word: ${capitalizeWord(lower)}`;
    titleEl.dataset.key = lower;
    popup.classList.remove("podhelp-hidden");

    const combined = Object.assign({}, PODHELP_DICTIONARY, state.customDictionary);
    if (combined[lower]) {
      const item = {
        key: lower,
        ...combined[lower],
        telugu: combined[lower].telugu || state.teluguCache[lower] || "",
        source: "Dictionary"
      };
      ensureTelugu(item);
      renderWordPopupContent(item);
      return;
    }

    contentEl.innerHTML = `<div class="podhelp-empty">Looking up "${escapeHtml(lower)}" (English + Telugu)...</div>`;

    chrome.runtime.sendMessage({ type: "LOOKUP_ONLINE_TERM", term: lower }, (res) => {
      if (res && res.found) {
        const entry = {
          key: lower,
          term: capitalizeWord(res.term || lower),
          phonetic: res.phonetic || "",
          teluguPronunciation: res.teluguPronunciation || "",
          audioUrl: res.audioUrl || "",
          telugu: res.telugu || "",
          category: res.category || "Vocabulary",
          definition: res.definition,
          example: res.example || "",
          meanings: res.meanings || [],
          source: "Dictionary"
        };
        state.customDictionary[lower] = entry;
        chrome.storage.local.set({ customDictionary: state.customDictionary });
        renderWordPopupContent(entry);
      } else {
        contentEl.innerHTML = `<div class="podhelp-empty">No dictionary entry found for "<b>${escapeHtml(lower)}</b>".</div>`;
      }
    });
  }

  function renderWordPopupContent(item) {
    const contentEl = document.getElementById("podhelp-popup-content");
    if (!contentEl) return;
    contentEl.innerHTML = "";
    contentEl.appendChild(createTermCard(item, true));
  }

  function closeWordPopup() {
    const popup = document.getElementById("podhelp-word-popup");
    if (popup) popup.classList.add("podhelp-hidden");
  }

  function lookupTerm(query) {
    const combined = Object.assign({}, PODHELP_DICTIONARY, state.customDictionary);
    const lower = query.toLowerCase();

    if (combined[lower]) {
      const item = {
        key: lower,
        ...combined[lower],
        telugu: combined[lower].telugu || state.teluguCache[lower] || "",
        source: "Local Dictionary"
      };
      ensureTelugu(item);
      state.searchResult = item;
      renderBody();
      return;
    }

    const partialKey = Object.keys(combined).find((k) => k.includes(lower));
    if (partialKey) {
      const item = {
        key: partialKey,
        ...combined[partialKey],
        telugu: combined[partialKey].telugu || state.teluguCache[partialKey] || "",
        source: "Local Dictionary"
      };
      ensureTelugu(item);
      state.searchResult = item;
      renderBody();
      return;
    }

    state.searchResult = { loading: true, term: query };
    renderBody();

    chrome.runtime.sendMessage({ type: "LOOKUP_ONLINE_TERM", term: query }, (res) => {
      if (res && res.found) {
        const entry = {
          term: capitalizeWord(res.term || query),
          phonetic: res.phonetic || "",
          teluguPronunciation: res.teluguPronunciation || "",
          audioUrl: res.audioUrl || "",
          telugu: res.telugu || "",
          category: res.category || "Online Lookup",
          definition: res.definition,
          example: res.example || "",
          meanings: res.meanings || []
        };
        state.customDictionary[lower] = entry;
        chrome.storage.local.set({ customDictionary: state.customDictionary });

        state.searchResult = {
          key: lower,
          ...entry,
          source: "Online Dictionary (Saved)"
        };
      } else {
        state.searchResult = {
          notFound: true,
          term: query
        };
      }
      renderBody();
    });
  }

  function toggleSaveTerm(item) {
    const idx = state.savedTerms.indexOf(item.key);
    if (idx === -1) {
      state.savedTerms.unshift(item.key);
      if (!PODHELP_DICTIONARY[item.key] && !state.customDictionary[item.key]) {
        state.customDictionary[item.key] = {
          term: item.term,
          phonetic: item.phonetic || "",
          audioUrl: item.audioUrl || "",
          telugu: item.telugu || "",
          category: item.category || "Saved",
          definition: item.definition,
          example: item.example || "",
          meanings: item.meanings || []
        };
        chrome.storage.local.set({ customDictionary: state.customDictionary });
      }
    } else {
      state.savedTerms.splice(idx, 1);
    }
    chrome.storage.local.set({ savedTerms: state.savedTerms });
    updateHeaderUI();
    renderBody();
  }

  function speakWord(word, audioUrl, meaning) {
    const meaningText = meaning ? `${word}. Meaning: ${meaning}` : word;
    if (audioUrl) {
      try {
        const audio = new Audio(audioUrl);
        if (meaning) {
          audio.onended = () => fallbackSpeech(`Meaning: ${meaning}`);
        }
        audio.play().catch(() => fallbackSpeech(meaningText));
        return;
      } catch (_) { }
    }
    fallbackSpeech(meaningText);
  }

  function fallbackSpeech(word) {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(word);
      utter.rate = 0.9;
      window.speechSynthesis.speak(utter);
    }
  }

  function speakTelugu(text) {
    if (!text) return;
    const clean = text.trim();
    if ("speechSynthesis" in window) {
      const voices = window.speechSynthesis.getVoices() || [];
      const teVoice = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith("te"));
      if (teVoice) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(clean);
        utter.voice = teVoice;
        utter.lang = "te-IN";
        utter.rate = 0.9;
        window.speechSynthesis.speak(utter);
        return;
      }
    }
    // Fallback: fetch Telugu TTS audio via background service worker
    chrome.runtime.sendMessage({ type: "FETCH_TELUGU_TTS", text: clean }, (res) => {
      if (res && res.audioDataUrl) {
        const audio = new Audio(res.audioDataUrl);
        audio.play().catch(() => { });
      }
    });
  }

  function renderBody() {
    const body = document.getElementById("podhelp-body");
    if (!body) return;
    body.innerHTML = "";

    if (state.searchResult) {
      if (state.searchResult.loading) {
        const div = document.createElement("div");
        div.className = "podhelp-card";
        div.textContent = `Looking up "${state.searchResult.term}"...`;
        body.appendChild(div);
      } else if (state.searchResult.notFound) {
        const div = document.createElement("div");
        div.className = "podhelp-card";
        div.innerHTML = `<strong>"${escapeHtml(state.searchResult.term)}"</strong> was not found. You can add it in the <b>Dictionary</b> tab.`;
        body.appendChild(div);
      } else {
        body.appendChild(createTermCard(state.searchResult, true));
      }
    }

    if (state.activeTab === "live") {
      if (state.liveTerms.length === 0) {
        const empty = document.createElement("div");
        empty.className = "podhelp-empty";
        empty.innerHTML =
          "Waiting for accessible video captions (CC). Turn on English subtitles in the player.<br><br>Difficult words (like <b>irresponsible</b>, <b>epigenetics</b>, <b>arbitrage</b>) will appear here automatically with simple English + Telugu meanings & audio pronunciation.<br><br>You can also <b>click any word</b> in the Live Captions bar above.";
        body.appendChild(empty);
        return;
      }
      state.liveTerms.forEach((item) => {
        body.appendChild(createTermCard(item, item.isNew));
        item.isNew = false;
      });
    } else if (state.activeTab === "dictionary") {
      body.appendChild(createAddTermForm());
      const combined = Object.assign({}, PODHELP_DICTIONARY, state.customDictionary);
      const q = state.searchQuery.toLowerCase();
      const keys = Object.keys(combined)
        .filter((k) => !q || k.includes(q) || (combined[k].definition || "").toLowerCase().includes(q))
        .sort();

      keys.slice(0, 80).forEach((k) => {
        body.appendChild(
          createTermCard(
            { key: k, ...combined[k], telugu: combined[k].telugu || state.teluguCache[k] || "" },
            false
          )
        );
      });
    } else if (state.activeTab === "saved") {
      const combined = Object.assign({}, PODHELP_DICTIONARY, state.customDictionary);
      if (state.savedTerms.length === 0) {
        const empty = document.createElement("div");
        empty.className = "podhelp-empty";
        empty.textContent = "No saved terms yet. Click 'Save' on any term card to bookmark it here.";
        body.appendChild(empty);
        return;
      }
      state.savedTerms.forEach((k) => {
        if (combined[k]) {
          body.appendChild(
            createTermCard(
              { key: k, ...combined[k], telugu: combined[k].telugu || state.teluguCache[k] || "" },
              false
            )
          );
        }
      });
    } else if (state.activeTab === "ask-ai") {
      renderAskAiView(body);
    }
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    const root = document.getElementById("podhelp-root");
    if (root) {
      root.classList.remove("podhelp-hidden");
      if (state.minimized) {
        state.minimized = false;
        root.classList.remove("podhelp-minimized");
        const minBtn = document.getElementById("podhelp-min-btn");
        if (minBtn) minBtn.textContent = "—";
      }
    }
    document.querySelectorAll(".podhelp-tab").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tabName);
    });
    renderBody();
  }

  function renderAskAiView(body) {
    const container = document.createElement("div");
    container.className = "podhelp-ai-container";

    let contextLabel = "Full transcript unavailable. AI is using captions collected so far.";
    if (state.transcriptStatus === "full" && state.fullTranscript.length > 0) {
      contextLabel = `Full video transcript loaded successfully (${state.fullTranscript.length} lines)`;
    } else if (state.transcriptStatus === "loading" || (state.transcriptStatus === "idle" && state.transcriptVideoId === "")) {
      contextLabel = "Loading full video transcript...";
    }

    const topbar = document.createElement("div");
    topbar.className = "podhelp-ai-topbar";
    topbar.innerHTML = `
            <span>${escapeHtml(contextLabel)}</span>
            <select class="podhelp-ai-lang-select" id="podhelp-ai-lang">
              <option value="both" ${state.aiLanguage === "both" ? "selected" : ""}>English + తెలుగు</option>
              <option value="english" ${state.aiLanguage === "english" ? "selected" : ""}>Simple English</option>
              <option value="telugu" ${state.aiLanguage === "telugu" ? "selected" : ""}>Telugu (తెలుగు)</option>
            </select>
          `;
    container.appendChild(topbar);

    const chips = document.createElement("div");
    chips.className = "podhelp-ai-chips";
    const starterPrompts = [
      "Summarize this video",
      "Explain the last sentence simply",
      "Explain difficult words here"
    ];
    starterPrompts.forEach((p) => {
      const btn = document.createElement("button");
      btn.className = "podhelp-ai-chip";
      btn.textContent = p;
      btn.addEventListener("click", () => sendAskAiMessage(p));
      chips.appendChild(btn);
    });
    container.appendChild(chips);

    const msgList = document.createElement("div");
    msgList.className = "podhelp-ai-messages";
    msgList.id = "podhelp-ai-messages";

    if (state.aiMessages.length === 0) {
      const empty = document.createElement("div");
      empty.className = "podhelp-empty";
      empty.innerHTML =
        state.transcriptStatus === "unavailable" && state.captionHistory.length === 0
          ? "Transcript is unavailable for this video. You can still ask general questions about any topic or word in <b>Simple English</b> & <b>Telugu (తెలుగు)</b>."
          : "Type <b>any question</b> below (e.g. <i>\"Explain this video in simple English\"</i>, <i>\"Give me important exam points\"</i>, or ask about a sentence/word).";
      msgList.appendChild(empty);
    } else {
      state.aiMessages.forEach((m) => {
        if (m.role === "user") {
          const u = document.createElement("div");
          u.className = "podhelp-ai-msg podhelp-ai-msg-user";
          u.textContent = m.text;
          msgList.appendChild(u);
        } else if (m.error) {
          const err = document.createElement("div");
          err.className = "podhelp-ai-msg podhelp-ai-msg-error";
          err.textContent = m.error;
          msgList.appendChild(err);
        } else {
          const bot = document.createElement("div");
          bot.className = "podhelp-ai-msg podhelp-ai-msg-bot";

          if (m.telugu) {
            const teBox = document.createElement("div");
            teBox.className = "podhelp-telugu-box";
            teBox.style.marginBottom = "0";
            teBox.innerHTML = `<div><span class="podhelp-telugu-label">తెలుగు (Telugu):</span> ${escapeHtml(m.telugu)}</div>`;
            bot.appendChild(teBox);
          }

          if (m.english) {
            const enDiv = document.createElement("div");
            enDiv.innerHTML = `<b>Simple English:</b> ${escapeHtml(m.english)}`;
            bot.appendChild(enDiv);
          }

          const audioRow = document.createElement("div");
          audioRow.style.cssText = "display:flex;gap:6px;margin-top:2px;";
          if (m.english) {
            const enBtn = document.createElement("button");
            enBtn.className = "podhelp-speak-btn";
            enBtn.textContent = "🔊 English";
            enBtn.addEventListener("click", () => fallbackSpeech(m.english));
            audioRow.appendChild(enBtn);
          }
          if (m.telugu) {
            const teBtn = document.createElement("button");
            teBtn.className = "podhelp-speak-te-btn";
            teBtn.textContent = "🔊 తెలుగు";
            teBtn.addEventListener("click", () => speakTelugu(m.telugu));
            audioRow.appendChild(teBtn);
          }
          bot.appendChild(audioRow);
          msgList.appendChild(bot);
        }
      });
    }

    if (state.aiLoading) {
      const loading = document.createElement("div");
      loading.className = "podhelp-ai-msg podhelp-ai-msg-bot podhelp-ai-loading";
      loading.innerHTML = `<span class="podhelp-spinner"></span><span>Generating answer from video transcript...</span>`;
      msgList.appendChild(loading);
    }

    container.appendChild(msgList);

    const inputRow = document.createElement("div");
    inputRow.className = "podhelp-ai-input-row";
    inputRow.innerHTML = `
            <input type="text" class="podhelp-ai-input" id="podhelp-ai-input" placeholder="Type any question (summary, exam points, Telugu)..." ${state.aiLoading ? "disabled" : ""} />
            <button class="podhelp-ai-send-btn" id="podhelp-ai-send-btn" ${state.aiLoading ? "disabled" : ""}>Send</button>
          `;
    container.appendChild(inputRow);
    body.appendChild(container);

    msgList.scrollTop = msgList.scrollHeight;

    container.querySelector("#podhelp-ai-lang").addEventListener("change", (e) => {
      state.aiLanguage = e.target.value;
    });

    const aiInput = container.querySelector("#podhelp-ai-input");
    const aiSendBtn = container.querySelector("#podhelp-ai-send-btn");
    const submit = () => {
      const q = aiInput.value.trim();
      if (!q || state.aiLoading) return;
      sendAskAiMessage(q);
    };
    aiSendBtn.addEventListener("click", submit);
    aiInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") submit();
    });
    if (!state.aiLoading) {
      setTimeout(() => aiInput.focus(), 0);
    }
  }

  async function fetchFullVideoTranscript() {
    const videoId = new URLSearchParams(window.location.search).get("v") ||
      (location.pathname.startsWith("/embed/") ? location.pathname.split("/")[2] : "");
    if (!videoId) return;
    if (state.transcriptVideoId === videoId && state.fullTranscript.length > 0) return;

    state.transcriptVideoId = videoId;
    state.fullTranscript = [];
    state.transcriptStatus = "loading";
    if (state.activeTab === "ask-ai") renderBody();

    try {
      const htmlRes = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`);
      const html = await htmlRes.text();
      if (state.transcriptVideoId !== videoId) return;

      // Extract captionTracks JSON array safely (handles nested brackets)
      const tracksJson = extractJsonArrayAfter(html, '"captionTracks":');
      if (!tracksJson) {
        state.transcriptStatus = "unavailable";
        if (state.activeTab === "ask-ai") renderBody();
        return;
      }

      const tracks = JSON.parse(tracksJson);
      if (!Array.isArray(tracks) || tracks.length === 0) {
        state.transcriptStatus = "unavailable";
        if (state.activeTab === "ask-ai") renderBody();
        return;
      }

      // Prefer manual English, then auto English, then first available track
      const track =
        tracks.find((t) => t.languageCode && t.languageCode.startsWith("en") && t.kind !== "asr") ||
        tracks.find((t) => t.languageCode && t.languageCode.startsWith("en")) ||
        tracks[0];

      if (!track || !track.baseUrl) {
        state.transcriptStatus = "unavailable";
        if (state.activeTab === "ask-ai") renderBody();
        return;
      }

      const sep = track.baseUrl.includes("?") ? "&" : "?";
      const jsonRes = await fetch(`${track.baseUrl}${sep}fmt=json3`);
      const rawBody = await jsonRes.text();
      if (state.transcriptVideoId !== videoId) return;

      const lines = [];
      if (rawBody.trim().startsWith("{")) {
        const data = JSON.parse(rawBody);
        for (const ev of (data.events || [])) {
          if (!Array.isArray(ev.segs)) continue;
          const text = ev.segs.map((s) => s.utf8 || "").join("").replace(/\s+/g, " ").trim();
          if (!text || text === "\n") continue;
          const seconds = Math.floor((ev.tStartMs || 0) / 1000);
          lines.push({ seconds, time: formatSeconds(seconds), text });
        }
      } else {
        // XML fallback
        const parser = new DOMParser();
        const doc = parser.parseFromString(rawBody, "text/xml");
        const nodes = doc.querySelectorAll("text");
        nodes.forEach((n) => {
          const text = (n.textContent || "").replace(/\s+/g, " ").trim();
          if (!text) return;
          const seconds = Math.floor(parseFloat(n.getAttribute("start") || "0"));
          lines.push({ seconds, time: formatSeconds(seconds), text });
        });
      }

      if (state.transcriptVideoId !== videoId) return;
      state.fullTranscript = lines;
      state.transcriptStatus = lines.length > 0 ? "full" : "unavailable";
    } catch (_) {
      if (state.transcriptVideoId !== videoId) return;
      state.transcriptStatus = "unavailable";
    }

    if (state.activeTab === "ask-ai") {
      renderBody();
    }
  }

  function extractJsonArrayAfter(str, marker) {
    const idx = str.indexOf(marker);
    if (idx === -1) return null;
    const start = str.indexOf("[", idx + marker.length);
    if (start === -1) return null;

    let depth = 0;
    let inString = false;
    let escapeNext = false;
    for (let i = start; i < str.length; i++) {
      const ch = str[i];
      if (escapeNext) {
        escapeNext = false;
        continue;
      }
      if (ch === "\\" && inString) {
        escapeNext = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (!inString) {
        if (ch === "[") depth++;
        else if (ch === "]") {
          depth--;
          if (depth === 0) return str.slice(start, i + 1);
        }
      }
    }
    return null;
  }

  function buildRelevantTranscriptContext(question) {
    const sourceLines = state.fullTranscript.length > 0
      ? state.fullTranscript
      : state.captionHistory;
    const transcriptSource = state.fullTranscript.length > 0
      ? "full"
      : (state.captionHistory.length > 0 ? "captions" : "none");

    if (sourceLines.length === 0) {
      return { transcriptSource: "none", text: "" };
    }

    const allFormatted = sourceLines.map((l) => `[${l.time}] ${l.text}`);
    const fullJoined = allFormatted.join("\n");
    const MAX_CHARS = 120000; // Covers full 60-90 min videos within Gemini 3.5 Flash-Lite's 1M token window
    if (fullJoined.length <= MAX_CHARS) {
      return { transcriptSource, text: fullJoined };
    }

    // For multi-hour videos (>120k chars), evenly sample across 0%-100% + current window + keyword hits
    const selectedIndices = new Set();
    const sampleCount = 120;
    for (let s = 0; s < sampleCount; s++) {
      const pos = Math.floor((s / sampleCount) * sourceLines.length);
      for (let offset = 0; offset < 3 && pos + offset < sourceLines.length; offset++) {
        selectedIndices.add(pos + offset);
      }
    }

    const videoEl = getMainVideo() || document.querySelector("video");
    const nowSec = videoEl ? Math.floor(videoEl.currentTime || 0) : 0;
    sourceLines.forEach((l, idx) => {
      if (typeof l.seconds === "number" && Math.abs(l.seconds - nowSec) <= 90) {
        selectedIndices.add(idx);
      }
    });

    const keywords = (question.toLowerCase().match(/\b[a-z]{4,}\b/g) || [])
      .filter((w) => !["what", "this", "that", "with", "from", "about", "explain", "video", "simple", "english", "telugu", "give", "points"].includes(w));

    if (keywords.length > 0) {
      const scored = sourceLines.map((l, idx) => {
        const low = l.text.toLowerCase();
        let score = 0;
        for (const kw of keywords) {
          if (low.includes(kw)) score++;
        }
        return { idx, score };
      }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);

      for (const hit of scored.slice(0, 25)) {
        for (let offset = -2; offset <= 2; offset++) {
          const pos = hit.idx + offset;
          if (pos >= 0 && pos < sourceLines.length) selectedIndices.add(pos);
        }
      }
    }

    const ordered = Array.from(selectedIndices).sort((a, b) => a - b);
    let result = "";
    for (const idx of ordered) {
      const line = allFormatted[idx] + "\n";
      if (result.length + line.length > MAX_CHARS) break;
      result += line;
    }

    return { transcriptSource, text: result.trim() };
  }

  function sendAskAiMessage(question) {
    if (!question || state.aiLoading) return;
    const previousMessages = state.aiMessages.slice(-4);
    state.aiMessages.push({ role: "user", text: question });
    state.aiLoading = true;
    renderBody();

    const { transcriptSource, text: captionsText } = buildRelevantTranscriptContext(question);
    const videoTitle = (document.title || "Video").replace(/\s*-\s*YouTube\s*$/, "");

    chrome.runtime.sendMessage(
      {
        type: "ASK_PODHELP_AI",
        question,
        captions: captionsText,
        transcriptSource,
        history: previousMessages,
        videoTitle,
        language: state.aiLanguage
      },
      (res) => {
        state.aiLoading = false;
        if (chrome.runtime.lastError) {
          state.aiMessages.push({
            role: "assistant",
            error: "Extension background service was reloaded. Please refresh the video page and try again."
          });
        } else if (res && res.ok) {
          state.aiMessages.push({
            role: "assistant",
            english: res.english || "",
            telugu: res.telugu || ""
          });
        } else {
          state.aiMessages.push({
            role: "assistant",
            error: (res && res.error) || "Could not reach PodHelp AI."
          });
        }
        if (state.activeTab === "ask-ai") {
          renderBody();
        }
      }
    );
  }

  function createTermCard(item, highlightNew) {
    const card = document.createElement("div");
    card.className = "podhelp-card" + (highlightNew ? " podhelp-card-new" : "");

    const isSaved = state.savedTerms.includes(item.key);
    const metaText = item.timestamp ? `Detected at ${item.timestamp}` : item.source || "Built-in Dictionary";
    const teluguText = item.telugu || state.teluguCache[item.key] || "";
    const teluguPronText = item.teluguPronunciation || state.teluguPronCache[item.key] || "";

    // Simple English summary + full dictionary meanings
    const simpleEnglishHtml = item.definition
      ? `<div class="podhelp-definition"><b>Simple English:</b> ${escapeHtml(item.definition)}</div>`
      : "";

    const teluguHtml = (teluguPronText || teluguText)
      ? `<div class="podhelp-telugu-box">
          ${teluguPronText ? `<div class="podhelp-telugu-pron"><span class="podhelp-telugu-label">తెలుగు ఉచ్చారణ (Pronunciation):</span> ${escapeHtml(teluguPronText)}</div>` : ""}
          ${teluguText ? `<div><span class="podhelp-telugu-label">తెలుగు అర్థం (Meaning):</span> ${escapeHtml(teluguText)}</div>` : ""}
        </div>`
      : "";

    let meaningsHtml = "";
    if (Array.isArray(item.meanings) && item.meanings.length > 0) {
      meaningsHtml = `<div class="podhelp-meanings-list">`;
      for (const m of item.meanings) {
        meaningsHtml += `<div class="podhelp-pos-group">`;
        meaningsHtml += `<div class="podhelp-pos-label">${escapeHtml(m.partOfSpeech)}</div>`;
        (m.definitions || []).forEach((d, idx) => {
          meaningsHtml += `<div class="podhelp-def-item">${idx + 1}. ${escapeHtml(d.definition)}</div>`;
          if (d.example) {
            meaningsHtml += `<div class="podhelp-example">"${escapeHtml(d.example)}"</div>`;
          }
        });
        meaningsHtml += `</div>`;
      }
      meaningsHtml += `</div>`;
    } else if (item.example) {
      meaningsHtml = `<div class="podhelp-example">"${escapeHtml(item.example)}"</div>`;
    }

    card.innerHTML = `
      <div class="podhelp-card-top">
        <span class="podhelp-term-title">${escapeHtml(item.term)}</span>
        <span class="podhelp-category-badge">${escapeHtml(item.category || "General")}</span>
      </div>
      <div class="podhelp-phonetic-row">
        ${item.phonetic ? `<span class="podhelp-phonetic">${escapeHtml(item.phonetic)}</span>` : ""}
        <button class="podhelp-speak-btn" title="Listen in English">🔊 English</button>
        <button class="podhelp-speak-te-btn" title="తెలుగులో వినండి">🔊 తెలుగు</button>
      </div>
      ${teluguHtml}
      ${simpleEnglishHtml}
      ${meaningsHtml}
      <div class="podhelp-card-footer">
        <span>${escapeHtml(metaText)}</span>
        <button class="podhelp-save-btn ${isSaved ? "saved" : ""}">${isSaved ? "Saved ✓" : "Save"}</button>
      </div>
    `;

    card.querySelector(".podhelp-speak-btn").addEventListener("click", () => {
      const firstMeaning =
        item.definition ||
        (Array.isArray(item.meanings) &&
          item.meanings[0] &&
          item.meanings[0].definitions &&
          item.meanings[0].definitions[0] &&
          item.meanings[0].definitions[0].definition) ||
        "";
      speakWord(item.term, item.audioUrl, firstMeaning);
    });
    card.querySelector(".podhelp-speak-te-btn").addEventListener("click", () => {
      const textToSpeak = teluguText
        ? `${teluguPronText ? teluguPronText + ". " : ""}${teluguText}`
        : (teluguPronText || item.term);
      speakTelugu(textToSpeak);
    });
    card.querySelector(".podhelp-save-btn").addEventListener("click", () => toggleSaveTerm(item));
    return card;
  }

  function createAddTermForm() {
    const form = document.createElement("div");
    form.className = "podhelp-add-form";
    form.innerHTML = `
      <div style="font-weight:600;font-size:12px;color:#cbd5e1;">+ Add Term to PodHelp Dictionary</div>
      <input type="text" id="podhelp-new-term" placeholder="Term (e.g. Tokenomics)" />
      <input type="text" id="podhelp-new-cat" placeholder="Category (e.g. Crypto, AI, Finance)" />
      <input type="text" id="podhelp-new-telugu" placeholder="Telugu meaning (optional)" />
      <textarea id="podhelp-new-def" rows="2" placeholder="Simple English meaning..."></textarea>
      <button id="podhelp-new-save">Add to Dictionary</button>
    `;

    form.querySelector("#podhelp-new-save").addEventListener("click", () => {
      const term = form.querySelector("#podhelp-new-term").value.trim();
      const category = form.querySelector("#podhelp-new-cat").value.trim() || "Custom";
      const telugu = form.querySelector("#podhelp-new-telugu").value.trim();
      const definition = form.querySelector("#podhelp-new-def").value.trim();
      if (!term || !definition) return;

      const key = term.toLowerCase();
      state.customDictionary[key] = { term, category, telugu, definition, example: "" };
      chrome.storage.local.set({ customDictionary: state.customDictionary });
      renderBody();
    });

    return form;
  }

  function capitalizeWord(str) {
    if (!str) return "";
    return str.charAt(0).toUpperCase() + str.slice(1);
  }

  function formatSeconds(sec) {
    const s = Math.floor(sec || 0);
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${rem < 10 ? "0" : ""}${rem}`;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function syncVideoPage() {
    if (!state.ready) return;
    const eligible = isWatchPage();
    const root = document.getElementById("podhelp-root");
    if (!eligible) {
      if (state.active) {
        state.active = false;
        state.micRequested = false;
        stopListening();
        if (root) root.classList.add("podhelp-hidden");
      }
      return;
    }
    if (state.active && state.pageUrl === location.href && root) return;
    const wasActive = state.active;
    const urlChanged = state.pageUrl !== location.href;
    state.active = true;
    state.pageUrl = location.href;
    state.panelHiddenByUser = false;
    if (urlChanged || !wasActive) {
      state.liveTerms = [];
      state.captionHistory = [];
      state.fullTranscript = [];
      state.transcriptStatus = isYouTubeWatchPage() ? "idle" : "unavailable";
      state.transcriptVideoId = "";
      state.aiMessages = [];
      state.aiLoading = false;
      state.lastCaptionText = "";
      state.micRequested = false;
      state.listenMode = "captions";
      state.autoCaptionAttemptedForUrl = "";
    }
    initUI();
    document.getElementById("podhelp-root")?.classList.remove("podhelp-hidden");
    closeWordPopup();
    updateHeaderUI();
    renderBody();
    startListening();
    if (isYouTubeWatchPage()) fetchFullVideoTranscript();
  }

  // A light readiness check also covers late-loaded video players and SPA navigation.
  document.addEventListener("loadedmetadata", syncVideoPage, true);
  document.addEventListener("play", syncVideoPage, true);
  window.addEventListener("yt-navigate-finish", syncVideoPage);
  window.addEventListener("popstate", syncVideoPage);

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.autoEnableCaptions) {
      state.autoEnableCaptions = Boolean(changes.autoEnableCaptions.newValue);
      if (state.autoEnableCaptions && state.active && state.enabled) {
        state.autoCaptionAttemptedForUrl = "";
        tryAutoEnableCaptions();
      }
    }
    if (changes.podhelpEnabled) {
      const enabled = Boolean(changes.podhelpEnabled.newValue);
      if (enabled !== state.enabled) {
        state.enabled = enabled;
        if (enabled) startListening();
        else {
          state.micRequested = false;
          stopListening();
        }
        updateHeaderUI();
      }
    }
    if (changes.savedTerms && Array.isArray(changes.savedTerms.newValue)) {
      state.savedTerms = changes.savedTerms.newValue;
      if (state.active) { updateHeaderUI(); if (state.activeTab === "saved") renderBody(); }
    }
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return;
    const root = document.getElementById("podhelp-root");
    if (!root || !state.active) return;
    if (msg.type === "TOGGLE_PANEL") {
      root.classList.toggle("podhelp-hidden");
      state.panelHiddenByUser = root.classList.contains("podhelp-hidden");
      sendResponse({ visible: !state.panelHiddenByUser });
    } else if (msg.type === "OPEN_ASK_AI") {
      switchTab("ask-ai");
      sendResponse({ ok: true });
    } else if (msg.type === "SET_LISTEN_MODE") {
      state.listenMode = msg.mode === "mic" ? "mic" : "captions";
      state.micRequested = state.listenMode === "mic";
      startListening();
      updateHeaderUI();
      sendResponse({ ok: true });
    } else if (msg.type === "GET_STATUS") {
      sendResponse({
        enabled: state.enabled, listenMode: state.listenMode,
        liveCount: state.liveTerms.length, savedCount: state.savedTerms.length
      });
    }
  });
})();
