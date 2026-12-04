# One Social Downloader

Keep this file current: update it when a rule or decision changes, with one dated line in the log.

## What it is
- Chrome MV3 extension. Download button for Pinterest and X, styled by copying a real site button:
  - Pinterest: on an open pin, between share and "…" in the action bar. Video pin → video, image pin → full-size image.
  - X: in the video player controls, right before picture-in-picture.
- No download options inside "…" menus anymore (user, 2026-12-04): buttons must be in plain sight.
- v1.0 (Pinterest menu item) worked on live Pinterest (user, 2026-12-02).
- Repo: GitHub `mouadbt/one-social-downloader` (public, was `one-pinterest-downloader`). AGPL-3.0. Local folder still `pinterest-video-downloader`.
- Releases follow the user's other repos: tag `vX.Y`, title `One Social Downloader vX.Y - <summary>`, asset `One-Social-Downloader-vX.Y-chrome.zip`. README follows their repo style (badges, TOC, bold feature bullets).

## Commands
- Mux test: `node test/mux-file.mjs out.mp4 video.cmfv audio.cmfa`
- Pinterest E2E (mock pin page): `node test/pinterest-e2e.cjs "<browser>" "<pinimg .m3u8>" "<i.pinimg.com/originals/… image>" "<dl dir>"`
- X E2E (live, logged out): `node test/x-e2e.cjs "<browser>" "https://x.com/<user>/status/<id with video>" "<dl dir>"`
- Both need `playwright` on NODE_PATH and end with `All checks passed`.
- Test browser: Helium `C:/Users/pc/AppData/Local/imput/Helium/Application/chrome.exe`. Never Chrome or Edge.
- No build step, no dependencies.

## Rules
1. Ask before committing. Pushing is a separate ask.
2. No telemetry. Network only to Pinterest, `*.pinimg.com`, X, `video.twimg.com`, `cdn.syndication.twimg.com`. Download URLs are checked against `pinimg.com` / `video.twimg.com`.
3. Never re-encode video. The muxer only rewrites MP4 boxes.
4. Docs and comments: short, plain, personal. No marketing tone.
5. Buttons copy the site's own button (classes and all) and swap the icon, so they follow the site's design and dark mode.

## How it works
- `page-hook.js` (page world, both sites) forwards JSON holding video data (`video_list` on Pinterest, `video_info` on X) to the content script. It must not load other scripts: Chrome skips a file already injected in the frame, even in another world.
- `common.js`: strings, toast (per-site theme), download call, helpers to clone site buttons.
- Pinterest (`extract.js`, `pinterest.js`): pin data from forwarded JSON, then `/resource/PinResource/get/`, then inline data, then the page (`<video src>` or closeup `<img>` → `/originals/`). Bar found by test ids `closeupActionBar` / `closeup-action-items`, `closeup-share-button`, `closeup-more-options`, with icon-button fallbacks.
- X (`x-extract.js`, `x.js`): media matched by poster file name (`pbs.twimg.com/media/<key>`). Data from forwarded API JSON, inline page scripts (JSON inside JS strings), then `cdn.syndication.twimg.com/tweet-result` via background. Player buttons found by `svg[data-icon]` (`icon-window-dock` = PiP, `icon-settings`, `icon-expand`).
- `offscreen.js` ranks sources by size (MP4 wins ties), falls back on failure, joins CMAF video + audio with `lib/mp4.js`.
- Pinterest facts (2026-12-02): most pins only have `V_HLSV4`/`V_HLSV3_MOBILE`, audio in a separate `_audio.cmfa`. Logged-out pin pages redirect to login, so the live action bar can't be tested headless.
- X facts (2026-12-04): new X web (TanStack) puts posts inline as `media_entities2[].video_info.variants` with MP4s up to 1080p; logged-out pages work for testing.

## Log
- 2026-12-04: v2.0: renamed to One Social Downloader (repo too), X support (player button before PiP), Pinterest button moved from "…" menu to the action bar, image pins download the full-size image. Topics: swapped agpl-3, hls, vanilla-javascript, pinterest-video for x, twitter, twitter-video-downloader, x-video-downloader.
- 2026-12-02: repo made public; description, 20 topics and homepage (latest release) set for GitHub search.
- 2026-12-02: renamed to One Pinterest Downloader (repo + extension), AGPL-3.0, README in the user's repo style, release v1.0.
- 2026-12-02: comments and docs cleaned up; toast moved to a top-layer popover with `ariaNotify`; pushed to GitHub.
- 2026-12-02: v1.0.0 built (menu item, toolbar, right-click, HLS to MP4).
