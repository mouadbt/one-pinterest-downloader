# Video Downloader for Pinterest

A Chrome extension I made to save Pinterest videos. It adds **Download video** to the pin "…" menu, right under Pinterest's own "Download image", and saves the best quality Pinterest has.

## Install

1. Go to `chrome://extensions` and turn on Developer mode.
2. Click **Load unpacked** and pick this folder.
3. Reload your Pinterest tabs.

## Use

Click "…" on a video pin, then **Download video**. On a pin page you can also click the extension icon or right-click the video.

## How it works

Most Pinterest videos are HLS streams with picture and sound in separate files. The extension takes the biggest resolution and joins both into one MP4 in the browser, without re-encoding. If the pin has a plain MP4 that's just as good, it downloads that directly. If a source fails, it tries the next one.

## Tests

```sh
node test/mux-file.mjs out.mp4 video.cmfv audio.cmfa
node test/e2e.cjs "<chrome.exe>" "<pinimg .m3u8 url>" "<download folder>"
```

The e2e test needs `playwright`. It loads the extension on a fake Pinterest page and checks the whole flow, down to the saved file playing with sound.

## Limits

- YouTube and other embedded videos aren't hosted by Pinterest, so they can't be downloaded.
- If Pinterest redesigns its menus, the extension may need an update.
