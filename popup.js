// PodHelp Popup Script

document.addEventListener("DOMContentLoaded", () => {
  const enableToggle = document.getElementById("enable-toggle");
  const statusDot = document.getElementById("status-dot");
  const listenModeSelect = document.getElementById("listen-mode");
  const autoCcToggle = document.getElementById("auto-cc-toggle");
  const togglePanelBtn = document.getElementById("toggle-panel-btn");
  const enableSiteBtn = document.getElementById("enable-site-btn");
  const siteStatus = document.getElementById("site-status");
  const openAskAiBtn = document.getElementById("open-ask-ai-btn");
  const aiKeyInput = document.getElementById("ai-api-key-input");
  const saveAiKeyBtn = document.getElementById("save-ai-key-btn");
  const aiKeyStatus = document.getElementById("ai-key-status");
  const searchInput = document.getElementById("popup-search");
  const searchBtn = document.getElementById("popup-search-btn");
  const resultBox = document.getElementById("popup-result");
  const dictStats = document.getElementById("dict-stats");

  let customDictionary = {};
  let teluguCache = {};
  let teluguPronCache = {};

  chrome.storage.local.get(
    ["podhelpEnabled", "listenMode", "autoEnableCaptions", "savedTerms", "customDictionary", "teluguCache", "teluguPronCache", "podhelpAiApiKey"],
    (data) => {
      const enabled = typeof data.podhelpEnabled === "boolean" ? data.podhelpEnabled : true;
      enableToggle.checked = enabled;
      statusDot.classList.toggle("off", !enabled);

      listenModeSelect.value = "captions";
      sendToActiveVideoTab({ type: "GET_STATUS" }, (res) => {
        if (res?.listenMode) listenModeSelect.value = res.listenMode;
      });
      autoCcToggle.checked = typeof data.autoEnableCaptions === "boolean" ? data.autoEnableCaptions : true;
      customDictionary = data.customDictionary || {};
      teluguCache = data.teluguCache || {};
      teluguPronCache = data.teluguPronCache || {};
      if (data.podhelpAiApiKey) {
        aiKeyInput.value = data.podhelpAiApiKey;
        aiKeyStatus.textContent = "API key configured ✓";
      } else {
        aiKeyStatus.style.color = "#94a3b8";
        aiKeyStatus.textContent = "Get a free key at aistudio.google.com/apikey";
      }

      const totalBuiltIn = Object.keys(PODHELP_DICTIONARY).length;
      const totalCustom = Object.keys(customDictionary).length;
      const savedCount = Array.isArray(data.savedTerms) ? data.savedTerms.length : 0;
      dictStats.textContent = `${totalBuiltIn + totalCustom} dictionary terms • ${savedCount} saved`;
    }
  );

  function sendToActiveVideoTab(message, cb) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];
      if (!tab || !tab.id) return;
      chrome.tabs.sendMessage(tab.id, message, (res) => {
        if (chrome.runtime.lastError || !res) {
          if (message.type !== "GET_STATUS") siteStatus.textContent = "No active video player detected. Play a video, or try Enable on this video page.";
          return;
        }
        if (cb) cb(res);
      });
    });
  }

  enableToggle.addEventListener("change", () => {
    const enabled = enableToggle.checked;
    statusDot.classList.toggle("off", !enabled);
    chrome.storage.local.set({ podhelpEnabled: enabled });
    // Content scripts observe the shared enabled setting.
  });

  listenModeSelect.addEventListener("change", () => {
    const mode = listenModeSelect.value;
    if (mode === "mic") {
      siteStatus.textContent = "To start the microphone, click CC on the PodHelp panel inside the video. This avoids activating multiple embedded players.";
      listenModeSelect.value = "captions";
      return;
    }
    chrome.storage.local.set({ listenMode: mode });
    sendToActiveVideoTab({ type: "SET_LISTEN_MODE", mode });
  });

  autoCcToggle.addEventListener("change", () => {
    chrome.storage.local.set({ autoEnableCaptions: autoCcToggle.checked });
  });

  enableSiteBtn.addEventListener("click", async () => {
    enableSiteBtn.disabled = true;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id || !tab.url?.startsWith("https://")) {
        siteStatus.textContent = "Open an HTTPS video page first.";
        return;
      }
      const target = { tabId: tab.id };
      // First check the top frame in the extension's isolated world. Known embedded
      // player domains already get their own content scripts via the manifest.
      const [probe] = await chrome.scripting.executeScript({
        target, func: () => Boolean(window.__podhelpInitialized)
      });
      if (!probe.result) {
        await chrome.scripting.insertCSS({ target, files: ["styles.css"] });
        await chrome.scripting.executeScript({ target, files: ["dictionary.js", "content.js"] });
      }
      siteStatus.textContent = "Enabled for this page. Play a video and turn on English CC. If it is a private or custom player, captions may not be accessible.";
    } catch (error) {
      siteStatus.textContent = "Chrome could not enable PodHelp on this page. Try a normal HTTPS video page.";
    } finally {
      enableSiteBtn.disabled = false;
    }
  });

  togglePanelBtn.addEventListener("click", () => {
    sendToActiveVideoTab({ type: "TOGGLE_PANEL" });
  });

  openAskAiBtn.addEventListener("click", () => {
    sendToActiveVideoTab({ type: "OPEN_ASK_AI" }, () => {
      window.close();
    });
  });

  saveAiKeyBtn.addEventListener("click", () => {
    const key = aiKeyInput.value.trim();
    chrome.storage.local.set({ podhelpAiApiKey: key }, () => {
      aiKeyStatus.style.color = key ? "#4ade80" : "#94a3b8";
      aiKeyStatus.textContent = key ? "API key saved ✓" : "API key cleared.";
    });
  });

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
    chrome.runtime.sendMessage({ type: "FETCH_TELUGU_TTS", text: clean }, (res) => {
      if (res && res.audioDataUrl) {
        const audio = new Audio(res.audioDataUrl);
        audio.play().catch(() => { });
      }
    });
  }

  function runPopupLookup() {
    const q = searchInput.value.trim();
    if (!q) return;

    const combined = Object.assign({}, PODHELP_DICTIONARY, customDictionary);
    const lower = q.toLowerCase();
    const matchKey = combined[lower] ? lower : Object.keys(combined).find((k) => k.includes(lower));

    if (matchKey) {
      const item = {
        key: matchKey,
        ...combined[matchKey],
        telugu: combined[matchKey].telugu || teluguCache[matchKey] || "",
        teluguPronunciation: combined[matchKey].teluguPronunciation || teluguPronCache[matchKey] || ""
      };
      showResult(item);
      if (!item.telugu || !item.teluguPronunciation) {
        chrome.runtime.sendMessage({ type: "TRANSLATE_TELUGU", text: item.term, definition: item.definition || "" }, (res) => {
          if (res && (res.telugu || res.teluguPronunciation)) {
            if (res.telugu) {
              item.telugu = res.telugu;
              teluguCache[matchKey] = res.telugu;
            }
            if (res.teluguPronunciation) {
              item.teluguPronunciation = res.teluguPronunciation;
              teluguPronCache[matchKey] = res.teluguPronunciation;
            }
            chrome.storage.local.set({ teluguCache, teluguPronCache });
            showResult(item);
          }
        });
      }
      return;
    }

    resultBox.classList.remove("hidden");
    resultBox.textContent = `Looking up "${q}"...`;

    chrome.runtime.sendMessage({ type: "LOOKUP_ONLINE_TERM", term: q }, (res) => {
      if (res && res.found) {
        showResult(res);
      } else {
        resultBox.textContent = `"${q}" not found in local or online dictionary.`;
      }
    });
  }

  function showResult(item) {
    resultBox.classList.remove("hidden");
    resultBox.innerHTML = "";

    const header = document.createElement("div");
    header.className = "term-name";

    const label = document.createElement("span");
    label.textContent = `${item.term}${item.phonetic ? " " + item.phonetic : ""}`;

    const btnGroup = document.createElement("div");
    btnGroup.style.cssText = "display:flex;gap:4px;";

    const speakBtn = document.createElement("button");
    speakBtn.className = "popup-speak-btn";
    speakBtn.textContent = "🔊 EN";
    speakBtn.title = "Listen in English";
    speakBtn.addEventListener("click", () => {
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

    const speakTeBtn = document.createElement("button");
    speakTeBtn.className = "popup-speak-btn";
    speakTeBtn.style.borderColor = "rgba(16, 185, 129, 0.5)";
    speakTeBtn.style.color = "#6ee7b7";
    speakTeBtn.textContent = "🔊 తెలుగు";
    speakTeBtn.title = "తెలుగులో వినండి";
    speakTeBtn.addEventListener("click", () => {
      const textToSpeak = item.telugu
        ? `${item.teluguPronunciation ? item.teluguPronunciation + ". " : ""}${item.telugu}`
        : (item.teluguPronunciation || item.term);
      speakTelugu(textToSpeak);
    });

    btnGroup.appendChild(speakBtn);
    btnGroup.appendChild(speakTeBtn);

    header.appendChild(label);
    header.appendChild(btnGroup);
    resultBox.appendChild(header);

    if (item.teluguPronunciation || item.telugu) {
      const teBox = document.createElement("div");
      teBox.className = "popup-telugu-box";
      if (item.teluguPronunciation) {
        const pronDiv = document.createElement("div");
        pronDiv.style.color = "#fde68a";
        pronDiv.style.fontWeight = "600";
        pronDiv.innerHTML = `<b>తెలుగు ఉచ్చారణ:</b> `;
        pronDiv.appendChild(document.createTextNode(item.teluguPronunciation));
        teBox.appendChild(pronDiv);
      }
      if (item.telugu) {
        const meanDiv = document.createElement("div");
        meanDiv.innerHTML = `<b>తెలుగు అర్థం:</b> `;
        meanDiv.appendChild(document.createTextNode(item.telugu));
        teBox.appendChild(meanDiv);
      }
      resultBox.appendChild(teBox);
    }

    if (item.definition) {
      const simple = document.createElement("div");
      simple.innerHTML = `<b>Simple English:</b> `;
      simple.appendChild(document.createTextNode(item.definition));
      resultBox.appendChild(simple);
    }

    if (Array.isArray(item.meanings) && item.meanings.length > 0) {
      item.meanings.forEach((m) => {
        const pos = document.createElement("div");
        pos.style.cssText = "font-size:10.5px;color:#94a3b8;font-weight:700;text-transform:uppercase;margin-top:5px;";
        pos.textContent = m.partOfSpeech;
        resultBox.appendChild(pos);
        (m.definitions || []).forEach((d, i) => {
          const def = document.createElement("div");
          def.textContent = `${i + 1}. ${d.definition}`;
          resultBox.appendChild(def);
        });
      });
    }
  }

  searchBtn.addEventListener("click", runPopupLookup);
  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") runPopupLookup();
  });
});
