// PodHelp Background Service Worker (Manifest V3)

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(
    ["podhelpEnabled", "listenMode", "autoEnableCaptions", "savedTerms", "customDictionary", "podhelpAiApiKey"],
    (data) => {
      const defaults = {};
      if (typeof data.podhelpEnabled === "undefined") defaults.podhelpEnabled = true;
      if (typeof data.listenMode === "undefined") defaults.listenMode = "captions";
      if (typeof data.autoEnableCaptions === "undefined") defaults.autoEnableCaptions = true;
      if (!Array.isArray(data.savedTerms)) defaults.savedTerms = [];
      if (!data.customDictionary || typeof data.customDictionary !== "object") {
        defaults.customDictionary = {};
      }
      if (typeof data.podhelpAiApiKey === "undefined") defaults.podhelpAiApiKey = "";
      if (Object.keys(defaults).length > 0) {
        chrome.storage.local.set(defaults);
      }
    }
  );
});

async function translateToTelugu(text) {
  if (!text) return "";
  const q = encodeURIComponent(text.trim());

  // Primary: Google Translate public endpoint
  try {
    const res = await fetch(
      `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=te&dt=t&q=${q}`
    );
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && Array.isArray(data[0])) {
        const translated = data[0].map((seg) => (seg && seg[0] ? seg[0] : "")).join("").trim();
        if (translated && translated.toLowerCase() !== text.trim().toLowerCase()) {
          return translated;
        }
      }
    }
  } catch (_) { }

  // Fallback: MyMemory public translation API
  try {
    const res = await fetch(`https://api.mymemory.translated.net/get?q=${q}&langpair=en|te`);
    if (res.ok) {
      const data = await res.json();
      const translated = data && data.responseData && data.responseData.translatedText;
      if (translated && translated.toLowerCase() !== text.trim().toLowerCase()) {
        return translated.trim();
      }
    }
  } catch (_) { }

  return "";
}

async function transliterateToTelugu(word) {
  if (!word) return "";
  const q = encodeURIComponent(word.trim().toLowerCase());
  try {
    const res = await fetch(
      `https://inputtools.google.com/request?text=${q}&itc=te-t-i0-und&num=1&cp=0&cs=1&ie=utf-8&oe=utf-8`
    );
    if (res.ok) {
      const data = await res.json();
      if (
        Array.isArray(data) &&
        data[0] === "SUCCESS" &&
        Array.isArray(data[1]) &&
        Array.isArray(data[1][0]) &&
        Array.isArray(data[1][0][1]) &&
        data[1][0][1][0]
      ) {
        return data[1][0][1][0].trim();
      }
    }
  } catch (_) { }
  return "";
}

// Fetch ALL dictionary meanings, phonetics, audio, Telugu translation, and Telugu pronunciation
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "ASK_PODHELP_AI") {
    const question = (message.question || "").trim();
    const captions = (message.captions || "").trim();
    const transcriptSource = message.transcriptSource || "captions"; // "full" | "captions" | "none"
    const history = Array.isArray(message.history) ? message.history : [];
    const videoTitle = (message.videoTitle || "YouTube Video").trim();
    const language = message.language || "both"; // "both" | "english" | "telugu"

    if (!question) {
      sendResponse({ ok: false, error: "Please enter a question." });
      return false;
    }

    chrome.storage.local.get(["podhelpAiApiKey"], async (data) => {
      const apiKey = (data.podhelpAiApiKey || "").trim();
      if (!apiKey) {
        sendResponse({
          ok: false,
          missingKey: true,
          error:
            "AI API key is not configured yet. Click the PodHelp icon in Chrome's toolbar, paste your free Google Gemini API key (from aistudio.google.com/apikey), and click Save."
        });
        return;
      }

      const systemPrompt =
        "You are PodHelp AI, a helpful podcast & video learning assistant. " +
        "Answer ANY user question (summaries, topic explanations, exam points, difficult sentences, or vocabulary) " +
        "using the provided video transcript/captions as primary context. " +
        "If transcript data is unavailable, clearly state that the video transcript is unavailable and still answer general concept/word questions if possible. " +
        "Always return a valid JSON object with two string fields: " +
        "\"english\" (a clear, simple English answer) and " +
        "\"telugu\" (a clear, natural Telugu answer in Telugu script). " +
        (language === "english"
          ? "Focus on \"english\" and keep \"telugu\" brief."
          : language === "telugu"
            ? "Focus on a thorough \"telugu\" explanation and keep \"english\" brief."
            : "Provide both \"english\" and \"telugu\" clearly.");

      const recentHistoryText = history
        .slice(-4)
        .map((m) =>
          m.role === "user"
            ? `User: ${m.text}`
            : `Assistant: ${m.english || ""} ${m.telugu || ""}`.trim()
        )
        .join("\n");

      const contextHeader =
        transcriptSource === "full"
          ? "Full Video Transcript (selected relevant sections):"
          : transcriptSource === "captions"
            ? "Captions Collected So Far:"
            : "Transcript Status: Unavailable (no captions/transcript found for this video).";

      const userContent =
        `Video Title: ${videoTitle}\n\n` +
        `${contextHeader}\n${captions || "(No transcript or captions available.)"}\n\n` +
        (recentHistoryText ? `Previous Chat:\n${recentHistoryText}\n\n` : "") +
        `User Question: ${question}`;

      const parseAiJson = (rawText) => {
        if (!rawText) return null;
        try {
          const parsed = JSON.parse(rawText);
          return {
            english: parsed.english || "",
            telugu: parsed.telugu || ""
          };
        } catch (_) {
          return { english: rawText, telugu: "" };
        }
      };

      // 1. Primary: Google Gemini Interactions API with gemini-3.5-flash-lite
      const tryInteractionsApi = async (modelName) => {
        const res = await fetch(
          "https://generativelanguage.googleapis.com/v1beta/interactions",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": apiKey,
              "Api-Revision": "2026-05-20"
            },
            body: JSON.stringify({
              model: modelName,
              system_instruction: systemPrompt,
              input: userContent,
              response_format: {
                type: "text",
                mime_type: "application/json",
                schema: {
                  type: "object",
                  properties: {
                    english: { type: "string" },
                    telugu: { type: "string" }
                  },
                  required: ["english", "telugu"]
                }
              },
              generation_config: {
                temperature: 0.4
              }
            })
          }
        );

        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = (json && json.error && json.error.message) || `Interactions API error (${res.status})`;
          return { ok: false, status: res.status, error: msg };
        }

        let rawText = json.output_text || "";
        if (!rawText && Array.isArray(json.steps)) {
          for (let i = json.steps.length - 1; i >= 0; i--) {
            const step = json.steps[i];
            if (step && step.type === "model_output" && Array.isArray(step.content)) {
              rawText = step.content
                .filter((item) => item && item.type === "text" && typeof item.text === "string")
                .map((item) => item.text)
                .join("");
              if (rawText) break;
            }
          }
        }

        const parsed = parseAiJson(rawText);
        if (!parsed) return { ok: false, status: 500, error: "AI returned an empty response." };
        return { ok: true, modelUsed: modelName, ...parsed };
      };

      // 2. Fallback: generateContent endpoint if Interactions API or model isn't enabled for key
      const tryGenerateContentApi = async (modelName) => {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": apiKey
            },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents: [{ role: "user", parts: [{ text: userContent }] }],
              generationConfig: {
                temperature: 0.4,
                responseMimeType: "application/json"
              }
            })
          }
        );

        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = (json && json.error && json.error.message) || `API error (${res.status})`;
          return { ok: false, status: res.status, error: msg };
        }

        const rawText =
          json &&
          json.candidates &&
          json.candidates[0] &&
          json.candidates[0].content &&
          json.candidates[0].content.parts &&
          json.candidates[0].content.parts[0] &&
          json.candidates[0].content.parts[0].text;

        const parsed = parseAiJson(rawText);
        if (!parsed) return { ok: false, status: 500, error: "AI returned an empty response." };
        return { ok: true, modelUsed: modelName, ...parsed };
      };

      try {
        const modelsToTry = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.6-flash"];
        let lastError = "Could not reach Gemini AI.";

        for (const modelName of modelsToTry) {
          const interRes = await tryInteractionsApi(modelName);
          if (interRes.ok) {
            sendResponse(interRes);
            return;
          }
          lastError = interRes.error;
          // If auth error (401/403), don't retry other models
          if (interRes.status === 401 || interRes.status === 403) {
            sendResponse({ ok: false, error: `API key error: ${lastError}` });
            return;
          }

          const genRes = await tryGenerateContentApi(modelName);
          if (genRes.ok) {
            sendResponse(genRes);
            return;
          }
          lastError = genRes.error;
          if (genRes.status === 401 || genRes.status === 403) {
            sendResponse({ ok: false, error: `API key error: ${lastError}` });
            return;
          }
        }

        sendResponse({ ok: false, error: lastError });
      } catch (err) {
        sendResponse({ ok: false, error: "Network error contacting Gemini AI API." });
      }
    });

    return true;
  }

  if (message.type === "FETCH_TELUGU_TTS" && message.text) {
    const q = encodeURIComponent(message.text.trim().slice(0, 180));
    fetch(`https://translate.google.com/translate_tts?ie=UTF-8&tl=te&client=tw-ob&q=${q}`)
      .then((res) => {
        if (!res.ok) throw new Error("TTS failed");
        return res.arrayBuffer();
      })
      .then((buf) => {
        const bytes = new Uint8Array(buf);
        let binary = "";
        for (let i = 0; i < bytes.length; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        const base64 = btoa(binary);
        sendResponse({ audioDataUrl: `data:audio/mpeg;base64,${base64}` });
      })
      .catch(() => sendResponse({ audioDataUrl: "" }));
    return true;
  }

  if (message.type === "TRANSLATE_TELUGU" && message.text) {
    Promise.all([
      translateToTelugu(message.text),
      transliterateToTelugu(message.text),
      message.definition ? translateToTelugu(message.definition) : Promise.resolve("")
    ])
      .then(([telugu, teluguPronunciation, teluguFull]) => {
        const combinedTelugu = teluguFull && telugu && teluguFull !== telugu
          ? `${telugu} — ${teluguFull}`
          : (telugu || teluguFull || "");
        sendResponse({ telugu: combinedTelugu, teluguPronunciation });
      })
      .catch(() => sendResponse({ telugu: "", teluguPronunciation: "" }));
    return true;
  }

  if (message.type === "LOOKUP_ONLINE_TERM" && message.term) {
    const raw = message.term.trim().toLowerCase();
    const cleanTerm = encodeURIComponent(raw);

    const dictPromise = fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${cleanTerm}`)
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null);

    const teluguPromise = translateToTelugu(raw);
    const pronPromise = transliterateToTelugu(raw);

    Promise.all([dictPromise, teluguPromise, pronPromise])
      .then(async ([json, telugu, teluguPronunciation]) => {
        if (!Array.isArray(json) || json.length === 0) {
          if (telugu || teluguPronunciation) {
            sendResponse({
              found: true,
              term: message.term,
              phonetic: "",
              teluguPronunciation: teluguPronunciation || "",
              audioUrl: "",
              category: "Translation",
              definition: telugu ? `Telugu meaning: ${telugu}` : "",
              telugu: telugu || "",
              example: "",
              meanings: []
            });
          } else {
            sendResponse({ found: false });
          }
          return;
        }

        const entry = json[0];
        let phonetic = entry.phonetic || "";
        let audioUrl = "";
        if (Array.isArray(entry.phonetics)) {
          for (const p of entry.phonetics) {
            if (!phonetic && p.text) phonetic = p.text;
            if (!audioUrl && p.audio) audioUrl = p.audio;
          }
        }

        const meaningsList = [];
        for (const item of json) {
          if (!Array.isArray(item.meanings)) continue;
          for (const m of item.meanings) {
            const defs = (m.definitions || []).slice(0, 4).map((d) => ({
              definition: d.definition,
              example: d.example || ""
            }));
            if (defs.length > 0) {
              meaningsList.push({
                partOfSpeech: m.partOfSpeech || "general",
                definitions: defs
              });
            }
          }
        }

        if (meaningsList.length === 0) {
          sendResponse({ found: false });
          return;
        }

        const firstMeaning = meaningsList[0];
        const firstDef = firstMeaning.definitions[0];

        // Also translate the first simple definition into a full Telugu explanation
        let teluguFull = "";
        if (firstDef && firstDef.definition) {
          teluguFull = await translateToTelugu(firstDef.definition);
        }
        const combinedTelugu = teluguFull && telugu && teluguFull !== telugu
          ? `${telugu} — ${teluguFull}`
          : (telugu || teluguFull || "");

        sendResponse({
          found: true,
          term: entry.word || message.term,
          phonetic,
          teluguPronunciation: teluguPronunciation || "",
          audioUrl,
          telugu: combinedTelugu,
          category: firstMeaning.partOfSpeech,
          definition: firstDef.definition,
          example: firstDef.example || "",
          meanings: meaningsList
        });
      })
      .catch(() => {
        sendResponse({ found: false });
      });

    return true;
  }
});
