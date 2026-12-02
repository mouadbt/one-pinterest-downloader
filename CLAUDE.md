# One Pinterest Downloader

Keep this file current: update it when a rule or decision changes, with one dated line in the log.

## What it is
- Chrome MV3 extension. Adds "Download video" to Pinterest's pin "…" menu (cloned from a real item so it looks the same) and saves the best quality.
- v1.0 works on live Pinterest (confirmed by the user 2026-12-02).
- Repo: GitHub `mouadbt/one-pinterest-downloader` (public). AGPL-3.0 like Min Tab / One Prayer Tab.
- Releases follow the user's other repos: tag `vX.Y`, title `One Pinterest Downloader vX.Y - <summary>`, asset `One-Pinterest-Downloader-vX.Y-chrome.zip`. README follows their repo style (badges, TOC, bold feature bullets).

## Commands
- Mux test: `node test/mux-file.mjs out.mp4 video.cmfv audio.cmfa`
- E2E: `node test/e2e.cjs "<chrome.exe>" "<pinimg .m3u8>" "<dl dir>"` (needs `playwright` on NODE_PATH, ends with `All checks passed`)
- Test browser: Helium `C:/Users/pc/AppData/Local/imput/Helium/Application/chrome.exe`. Never Chrome or Edge.
- No build step, no dependencies.

## Rules
1. Ask before committing. Pushing is a separate ask.
2. No telemetry. Network only to Pinterest and `*.pinimg.com`; download URLs are checked against `pinimg.com`.
3. Never re-encode video. The muxer only rewrites MP4 boxes.
4. Docs and comments: short, plain, personal. No marketing tone.

## How it works
- `page-hook.js` (page world) forwards Pinterest JSON containing `video_list` to the content script. It must not load `extract.js`: Chrome skips a file already injected in the frame, even in another world.
- `content.js` gets pin data from: forwarded JSON, then `/resource/PinResource/get/`, then inline page data, then `<video src>`.
- `offscreen.js` ranks sources by size (MP4 wins ties), falls back on failure, joins CMAF video + audio with `lib/mp4.js`.
- Pinterest facts (2026-12-02): most pins only have `V_HLSV4`/`V_HLSV3_MOBILE`, audio in a separate `_audio.cmfa`. The CDN only sends CORS for pinterest.com.

## Log
- 2026-12-02: repo made public; description, 20 topics and homepage (latest release) set for GitHub search.
- 2026-12-02: renamed to One Pinterest Downloader (repo + extension), AGPL-3.0, README in the user's repo style, release v1.0.
- 2026-12-02: comments and docs cleaned up; toast moved to a top-layer popover with `ariaNotify`; pushed to GitHub.
- 2026-12-02: v1.0.0 built (menu item, toolbar, right-click, HLS to MP4).
