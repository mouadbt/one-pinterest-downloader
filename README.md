# One Pinterest Downloader

![Version](https://img.shields.io/badge/version-1.0-red)
![Chrome](https://img.shields.io/badge/Chrome-supported-brightgreen?logo=googlechrome)
![Manifest](https://img.shields.io/badge/manifest-v3-green)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-yellow.svg)](LICENSE)
![No Tracking](https://img.shields.io/badge/tracking-none-lightgrey)

A simple Chrome extension to download Pinterest videos. It adds a **Download video** button to the Pinterest pin menu, right under Pinterest's own "Download image", and saves the video as an MP4 with sound in the highest quality available. Works on Chrome, Brave, Edge and other Chromium browsers.

Free and open-source under AGPL-3.0.

## Table of Contents
- [Features](#features)
- [Installation](#installation)
- [Usage](#usage)
- [How It Works](#how-it-works)
- [Tech Stack](#tech-stack)
- [Permissions](#permissions)
- [Privacy](#privacy)
- [License](#license)

## Features

- **Native Menu Button**: "Download video" sits in the pin "…" menu and looks exactly like Pinterest's own items.
- **Highest Quality**: Always picks the biggest resolution Pinterest has for the video.
- **Video + Sound in One File**: Pinterest stores picture and sound separately, the extension joins them into a normal MP4 (no re-encoding, no quality loss).
- **Fallbacks**: If the best source fails, it tries the next one instead of giving up.
- **Other Ways to Download**: Toolbar icon on a pin page, or right-click a video pin.
- **Progress Notice**: Shows download progress and the saved resolution at the bottom of the page.
- **Works in 6 Languages**: English, French, Spanish, German, Italian and Portuguese, following Pinterest's language.

## Installation

### Chrome / Chromium

#### From Releases (Recommended)
1. Download `One-Pinterest-Downloader-v1.0-chrome.zip` from the [Releases](https://github.com/mouadbt/one-pinterest-downloader/releases/tag/v1.0) page.
2. Extract the `.zip` file to a folder.
3. Open `chrome://extensions/`.
4. Enable "Developer mode" (top right toggle).
5. Click "Load unpacked" and select the extracted folder.

#### From Source
1. Clone or download this repository.
2. Open `chrome://extensions/` and enable "Developer mode".
3. Click "Load unpacked" and select the repository folder.

> Works on any Chromium browser (Chrome, Brave, Edge, Helium...). Firefox isn't supported for now.

## Usage

1. Open Pinterest and find a video pin.
2. Click the "…" button on the pin.
3. Click **Download video**.

## How It Works

Most Pinterest videos are HLS streams where the picture and the sound are two separate files. The extension reads the pin's video formats, takes the highest resolution, downloads both parts and joins them into one MP4 inside the browser. If the pin also has a plain MP4 that's as good, it's downloaded directly.

## Tech Stack

- JavaScript (Vanilla, no dependencies)
- Chrome Extension Manifest V3
- Offscreen document to build the final MP4

## Permissions

- **downloads**: save the video file.
- **offscreen**: join video and sound into one file.
- **contextMenus**: the right-click "Download video" option.
- **scripting**: make the button work in Pinterest tabs that were already open when you installed it.
- **Pinterest and pinimg.com access**: read pin data and fetch the video files.

## Privacy

No tracking, no analytics, no server. The extension only talks to Pinterest and its file servers. See [PRIVACY.md](PRIVACY.md).

## License

This project is licensed under the AGPL-3.0 License. See the [LICENSE](LICENSE) file for details.
