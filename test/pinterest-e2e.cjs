// Loads the extension on a fake pinterest.com pin page (same test ids as the real
// action bar), clicks the download button and checks the saved files.
// Usage: node test/pinterest-e2e.cjs <browser.exe> <pinimg .m3u8> <pinimg original image> <download dir> (needs playwright)

const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const [executablePath, hlsUrl, imageUrl, downloadDir] = process.argv.slice(2);
const extDir = path.resolve(__dirname, '..');
const smallImage = imageUrl.replace('/originals/', '/736x/');

const icon = '<svg class="icon" height="20" width="20" viewBox="0 0 24 24" aria-hidden="true" role="img"><circle cx="12" cy="12" r="8"/></svg>';
const PAGE = (id, media) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Mock pin</title>
<style>
  body { font: 16px system-ui; margin: 24px; }
  .closeup { display: flex; gap: 24px; }
  .visual img, .visual video { width: 320px; height: 420px; background: #ccc; border-radius: 16px; display: block; }
  .bar { display: flex; justify-content: space-between; align-items: center; width: 400px; }
  .items { display: flex; align-items: center; gap: 4px; }
  .ib { width: 48px; height: 48px; border-radius: 50%; border: 0; background: transparent; color: #111; display: grid; place-items: center; cursor: pointer; }
  .ib:hover { background: #e9e9e9; }
  .icon { fill: currentColor; }
  .save { background: #e60023; color: #fff; border: 0; border-radius: 24px; padding: 12px 16px; }
</style></head>
<body><div data-test-id="pdp-container"><div class="closeup">
  <div data-test-id="closeup-visual-container" class="visual">${media}</div>
  <div data-test-id="closeupActionBar" class="bar">
    <div data-test-id="closeup-action-items" class="items">
      <div class="item"><button class="ib" aria-label="React">${icon}</button><span>12</span></div>
      <div class="item"><button class="ib" aria-label="Comment">${icon}</button></div>
      <div class="item" data-test-id="closeup-share-button"><div><button class="ib" aria-label="Send" aria-haspopup="true">${icon}</button></div></div>
      <div class="item" data-test-id="closeup-more-options"><button class="ib" aria-label="More options" aria-haspopup="true" aria-expanded="false">${icon}</button></div>
    </div>
    <button class="save">Save</button>
  </div>
</div></div>
<script>
  // Like the real site, the feed arrives through a fetch JSON response.
  fetch('/resource/UserHomefeedResource/get/').then(r => r.json());
  // Pinterest re-renders the bar when its menus open.
  document.querySelector('[aria-label="More options"]').addEventListener('click', (e) => e.currentTarget.setAttribute('aria-expanded', 'true'));
  window.__pageClicks = 0;
  document.addEventListener('click', () => window.__pageClicks++);
</script></body></html>`;

const pinJson = (data) => JSON.stringify({ resource_response: { data } });

(async () => {
  fs.mkdirSync(downloadDir, { recursive: true });
  const context = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'osd-pin-')), {
    executablePath,
    headless: false,
    viewport: { width: 1280, height: 900 },
    args: ['--headless=new', `--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
  });
  const results = [];
  const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };

  await context.route('https://www.pinterest.com/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/resource/UserHomefeedResource')) {
      return route.fulfill({ contentType: 'application/json', body: pinJson([
        { id: '111', grid_title: 'Harvested video', images: { orig: { url: imageUrl } }, videos: { video_list: { V_HLSV4: { url: hlsUrl, width: 576, height: 1024 } } } },
      ]) });
    }
    if (url.pathname.startsWith('/resource/PinResource')) {
      const id = JSON.parse(url.searchParams.get('data')).options.id;
      if (id === '222') {
        // Higher-resolution MP4 that does not exist: must fall back to the HLS stream.
        return route.fulfill({ contentType: 'application/json', body: pinJson({ id: '222', title: 'Test pin 222', images: {}, videos: { video_list: {
          V_720P: { url: 'https://v1.pinimg.com/videos/mc/720p/00/00/00/doesnotexist.mp4', width: 1080, height: 1920 },
          V_HLSV4: { url: hlsUrl, width: 576, height: 1024 },
        } } }) });
      }
      if (id === '333') return route.fulfill({ contentType: 'application/json', body: pinJson({ id: '333', title: 'Image pin', images: { orig: { url: imageUrl, width: 1000, height: 1500 } } }) });
      return route.fulfill({ contentType: 'application/json', body: pinJson({ id }) });
    }
    const id = /\/pin\/(\d+)/.exec(url.pathname)?.[1] ?? '111';
    const media = id === '111' || id === '222' ? '<video muted></video>' : `<div data-test-id="closeup-image"><img alt="Shown image" src="${smallImage}"></div>`;
    return route.fulfill({ contentType: 'text/html', body: PAGE(id, media) });
  });

  const sw = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const page = await context.newPage();

  async function waitDownload(known) {
    for (let i = 0; i < 120; i++) {
      await page.waitForTimeout(500);
      const d = (await sw.evaluate(() => chrome.downloads.search({}))).find((x) => !known.has(x.id) && x.state !== 'in_progress');
      if (d) return d;
    }
    return null;
  }

  async function runPin(id, label, { kind, useKeyboard = false, navigate = false } = {}) {
    if (navigate) {
      // In-app navigation: same page, new address.
      await page.evaluate((pinId) => history.pushState({}, '', `/pin/${pinId}/`), id);
    } else {
      await page.goto(`https://www.pinterest.com/pin/${id}/`);
    }
    const button = page.locator('[data-test-id="osd-download"]');
    await button.waitFor({ timeout: 5000 });
    const layout = await page.evaluate(() => {
      const b = document.querySelector('[data-test-id="osd-download"]');
      const item = b.closest('[data-osd-pin]');
      const share = document.querySelector('[aria-label="Send"]');
      const r = b.getBoundingClientRect();
      return {
        count: document.querySelectorAll('[data-osd-pin]').length,
        before: item.nextElementSibling?.getAttribute('data-test-id'),
        after: item.previousElementSibling?.getAttribute('data-test-id'),
        sameClass: b.className === share.className,
        tag: b.tagName,
        label: b.getAttribute('aria-label'),
        size: `${Math.round(r.width)}x${Math.round(r.height)}`,
        popup: b.hasAttribute('aria-haspopup'),
      };
    });
    check(`${label}: button between share and "…"`, layout.count === 1 && layout.before === 'closeup-more-options' && layout.after === 'closeup-share-button', JSON.stringify(layout));
    check(`${label}: looks like Pinterest's share button`, layout.sameClass && layout.tag === 'BUTTON' && layout.label === 'Download' && layout.size === '48x48' && !layout.popup);

    const known = new Set((await sw.evaluate(() => chrome.downloads.search({}))).map((d) => d.id));
    const clicksBefore = await page.evaluate(() => window.__pageClicks);
    if (useKeyboard) {
      await page.focus('[aria-label="Send"]');
      await page.keyboard.press('Tab');
      const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-test-id'));
      check(`${label}: reachable with Tab after share`, focused === 'osd-download', focused);
      await page.keyboard.press('Enter');
    } else {
      await button.click();
    }
    const clicksAfter = await page.evaluate(() => window.__pageClicks);
    check(`${label}: click doesn't reach Pinterest's handlers`, clicksAfter === clicksBefore);
    const done = await waitDownload(known);
    const toast = await page.evaluate(() => document.querySelector('[data-osd-toast]')?.shadowRoot.querySelector('.label').textContent);
    if (!done || done.state !== 'complete') return check(`${label}: download completed`, false, `toast="${toast}" ${JSON.stringify(done)}`);
    if (kind === 'image') {
      check(`${label}: full-size image saved`, done.url === imageUrl && /^image\//.test(done.mime) && done.fileSize > 10000, `${done.url} ${done.mime} ${done.fileSize} bytes`);
      check(`${label}: toast says image`, /image/i.test(toast || ''), toast);
      return null;
    }
    const target = path.join(downloadDir, `${label.replace(/[^a-z0-9]+/gi, '-')}.mp4`);
    fs.copyFileSync(done.filename, target);
    check(`${label}: video saved`, done.fileSize > 100000 && done.mime === 'video/mp4', `${done.fileSize} bytes -> ${target}`);
    const size = /(\d+)×(\d+)/.exec(toast || '');
    check(`${label}: toast reports quality`, !!size, toast);
    return { file: target, w: Number(size?.[1]), h: Number(size?.[2]) };
  }

  const first = await runPin('111', 'harvested video pin', { kind: 'video' });
  await runPin('222', 'API video pin with dead MP4', { kind: 'video', useKeyboard: true });
  await runPin('333', 'image pin', { kind: 'image' });
  await runPin('444', 'image pin from page only', { kind: 'image' });
  await page.goto('https://www.pinterest.com/pin/111/');
  await runPin('333', 'in-app navigation to image pin', { kind: 'image', navigate: true });

  // The saved file must play in the browser with both picture and sound.
  if (first) {
    const player = await context.newPage();
    await player.goto(require('node:url').pathToFileURL(first.file).href);
    const info = await player.evaluate(async () => {
      const v = document.querySelector('video');
      v.muted = true;
      await v.play();
      await new Promise((r) => setTimeout(r, 2000));
      return { w: v.videoWidth, h: v.videoHeight, duration: v.duration, audioBytes: v.webkitAudioDecodedByteCount, frames: v.getVideoPlaybackQuality().totalVideoFrames };
    });
    // Same size as the toast said, which is the biggest one in the playlist.
    check('saved file plays with video and audio', info.w === first.w && info.h === first.h && info.duration > 1 && info.audioBytes > 0 && info.frames > 10, JSON.stringify(info));
    await player.close();
  }

  // Bar screenshot for a visual check.
  await page.goto('https://www.pinterest.com/pin/333/');
  await page.locator('[data-test-id="osd-download"]').hover();
  await page.locator('[data-test-id="closeupActionBar"]').screenshot({ path: path.join(downloadDir, 'pinterest-bar.png') });

  // Pages that aren't pins get no button.
  await page.goto('https://www.pinterest.com/');
  await page.waitForTimeout(800);
  check('home page: no button', (await page.locator('[data-test-id="osd-download"]').count()) === 0);

  await context.close();
  const failed = results.filter((r) => !r).length;
  console.log(failed ? `${failed} check(s) failed` : 'All checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
