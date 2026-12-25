PODHELP 2.1 — MULTI-PLATFORM VIDEO LEARNING ASSISTANT

QUICK INSTALLATION (CHROME ON WINDOWS)
1. Extract the ZIP file using Windows File Explorer > Extract All.
2. Open chrome://extensions in Chrome.
3. Turn OFF the old PodHelp extension (do not remove it).
4. Turn on Developer mode and click Load unpacked.
5. Select the extracted PodHelp_V2_1 folder containing manifest.json.
6. Refresh the YouTube or TED video and turn on English CC.

If the new version is loaded from a different folder, Chrome may give it a
different extension ID. Its local settings, saved words, and Gemini key may
therefore be separate. Keep the original extension and backup. Re-enter your
own API key privately in the new extension only if you want Ask PodHelp AI.
Do not share your API key with anyone.

OTHER VIDEO SITES
Known learning and player domains are enabled automatically. For an additional
HTTPS site: click the PodHelp extension icon, then Enable on this video page.
Play the video and enable English subtitles. This temporary action does not
grant permanent access to every website. After a full reload, click Enable again
if needed. Known embedded YouTube and Vimeo player domains remain supported.
Microphone mode is a separate, explicit action using CC/MIC on the video panel.

WHAT CHANGED
- Fixed missing Vimeo page detector and restored embedded YouTube detection.
- Retained the TED caption selector verified by the user.
- Added native HTML5 text-track support and accessible open shadow-root detection.
- Added readiness checks for late-loading videos and navigation.
- Stopped caption polling when paused/disabled or away from video pages.
- Removed the always-on all-HTTPS host permission. Known video domains and
  existing dictionary, translation and Gemini API origins remain configured.
- Preserved the existing dictionary, Telugu translations/audio and Gemini flow.

LIMITS AND VALIDATION
All JavaScript files passed syntax checks. Manifest JSON was validated.
Ten automated regression checks passed using mocked DOM and Chrome APIs,
including YouTube, TED, Vimeo, embedded YouTube, HTML5 text tracks, open shadow
roots, nonvideo pages, late-loading video, pause, and caption deduplication.
A real Chrome extension end-to-end test could not be run in the test
environment because its browser executable was unavailable. Live website
compatibility, popup activation, existing AI/network services, and actual
Dailymotion/SWAYAM behavior still need your own browser test.

Not every site exposes English captions. Burned-in subtitles, closed shadow
roots, protected players, inaccessible cross-origin frames, and custom or
unlabelled caption implementations may not work. On non-YouTube players,
Ask AI uses captions collected so far when no complete transcript is available.
