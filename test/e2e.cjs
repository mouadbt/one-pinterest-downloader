// Loads the extension on a fake pinterest.com page, clicks Download video and checks the saved file.
// Usage: node test/e2e.cjs <browser.exe> <hls master url> <download dir> (needs playwright)

const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');

const [executablePath, hlsUrl, downloadDir] = process.argv.slice(2);
const extDir = path.resolve(__dirname, '..');

const pinJson = (id, formats) => JSON.stringify({
  resource_response: { data: { id, title: `Test pin ${id}`, images: {}, videos: { video_list: formats } } },
});

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Mock Pinterest</title>
<style>body{font:16px system-ui;margin:24px} .grid{display:flex;gap:24px} [data-grid-item]{position:relative;width:236px}
video{width:236px;height:420px;background:#ccc} .more{width:32px;height:32px;border-radius:50%;border:0}
.menu{position:absolute;background:#fff;border-radius:16px;box-shadow:0 0 8px rgba(0,0,0,.2);padding:8px;width:200px}
.menu [role=menuitem]{padding:8px;border-radius:8px;cursor:pointer} .menu [role=menuitem]:hover{background:#eee}</style></head>
<body><div class="grid">
  <div data-grid-item="true"><a href="/pin/111/"><video muted></video></a><button class="more" aria-label="More actions" aria-haspopup="true" aria-expanded="false">…</button></div>
  <div data-grid-item="true"><a href="/pin/222/"><video muted></video></a><button class="more" aria-label="More actions" aria-haspopup="true" aria-expanded="false">…</button></div>
  <div data-grid-item="true"><a href="/pin/333/"><img alt="" width="236" height="300"></a><button class="more" aria-label="More actions" aria-haspopup="true" aria-expanded="false">…</button></div>
</div>
<script>
  // Like the real site, the feed arrives through an XHR/fetch JSON response.
  fetch('/resource/UserHomefeedResource/get/').then(r => r.json());
  let open = null;
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.more');
    if (open && !open.contains(e.target)) { open.remove(); open = null; document.querySelectorAll('.more').forEach(b => b.setAttribute('aria-expanded','false')); if (btn) return; }
    if (!btn) return;
    btn.setAttribute('aria-expanded','true');
    const r = btn.getBoundingClientRect();
    open = document.createElement('div');
    open.className = 'menu';
    open.style.left = r.left + 'px'; open.style.top = (r.bottom + window.scrollY) + 'px';
    open.innerHTML = '<div role="menu"><div><div role="menuitem" data-test-id="pin-action-dropdown-download"><span>Download image</span></div></div><div><div role="menuitem"><span>Hide Pin</span></div></div><div><div role="menuitem"><span>Report Pin</span></div></div></div>';
    setTimeout(() => document.body.append(open), 30);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) { open.remove(); open = null; } });
</script></body></html>`;

(async () => {
  fs.mkdirSync(downloadDir, { recursive: true });
  const userDataDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'pvd-e2e-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    executablePath,
    headless: false,
    acceptDownloads: true,
    args: ['--headless=new', `--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
  });
  const results = [];
  const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };

  await context.route('https://www.pinterest.com/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/resource/UserHomefeedResource')) {
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ resource_response: { data: [
        { id: '111', grid_title: 'Harvested video', images: {}, videos: { video_list: { V_HLSV4: { url: hlsUrl, width: 576, height: 1024 } } } },
      ] } }) });
    }
    if (url.pathname.startsWith('/resource/PinResource')) {
      const id = JSON.parse(url.searchParams.get('data')).options.id;
      if (id === '222') {
        // Higher-resolution MP4 that does not exist: must fall back to the HLS stream.
        return route.fulfill({ contentType: 'application/json', body: pinJson('222', {
          V_720P: { url: 'https://v1.pinimg.com/videos/mc/720p/00/00/00/doesnotexist.mp4', width: 1080, height: 1920 },
          V_HLSV4: { url: hlsUrl, width: 576, height: 1024 },
        }) });
      }
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ resource_response: { data: { id, images: {} } } }) });
    }
    return route.fulfill({ contentType: 'text/html', body: PAGE });
  });

  const sw = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const page = await context.newPage();
  await page.goto('https://www.pinterest.com/');
  await page.waitForTimeout(1500);

  async function runPin(index, label) {
    const before = new Set(fs.readdirSync(downloadDir));
    await page.locator('.more').nth(index).click();
    const item = page.locator('[data-test-id="pvd-download-video"]');
    await item.waitFor({ timeout: 5000 });
    const order = await page.$$eval('.menu [role=menuitem]', (els) => els.map((e) => e.textContent.trim()));
    check(`${label}: item placed after "Download image"`, order[0] === 'Download image' && order[1] === 'Download video', JSON.stringify(order));
    const known = new Set((await sw.evaluate(() => chrome.downloads.search({}))).map((d) => d.id));
    await item.click();
    await page.waitForTimeout(300);
    check(`${label}: menu closed after click`, (await page.locator('.menu').count()) === 0);
    // Extension downloads are not page downloads, so read them from chrome.downloads.
    let done = null;
    for (let i = 0; i < 120 && !done; i++) {
      await page.waitForTimeout(500);
      const list = await sw.evaluate(() => chrome.downloads.search({}));
      done = list.find((d) => !known.has(d.id) && d.state !== 'in_progress') ?? null;
    }
    const toastText = await page.evaluate(() => document.querySelector('[data-pvd-toast]')?.shadowRoot.querySelector('.label').textContent);
    if (!done || done.state !== 'complete') return check(`${label}: download completed`, false, `toast="${toastText}" ${JSON.stringify(done)}`);
    const target = path.join(downloadDir, `${label.replace(/[^a-z0-9]+/gi, "-")}.mp4`);
    fs.copyFileSync(done.filename, target);
    check(`${label}: download completed`, done.fileSize > 100000 && done.mime === 'video/mp4', `${done.fileSize} bytes -> ${target}`);
    check(`${label}: toast reports quality`, /576×1024/.test(toastText || ''), toastText);
    return target;
  }

  const first = await runPin(0, 'harvested pin');
  await runPin(1, 'API pin with dead MP4');

  // The saved file must play in the browser with both picture and sound.
  if (first) {
    const player = await context.newPage();
    await player.goto(require('node:url').pathToFileURL(first).href);
    const info = await player.evaluate(async () => {
      const v = document.querySelector('video');
      v.muted = true;
      await v.play();
      await new Promise((r) => setTimeout(r, 2000));
      return { w: v.videoWidth, h: v.videoHeight, duration: v.duration, audioBytes: v.webkitAudioDecodedByteCount, frames: v.getVideoPlaybackQuality().totalVideoFrames };
    });
    check('saved file plays with video and audio', info.w === 576 && info.h === 1024 && info.duration > 45 && info.audioBytes > 0 && info.frames > 10, JSON.stringify(info));
    await player.close();
  }

  // Image pin: no item should appear.
  await page.locator('.more').nth(2).click();
  await page.waitForTimeout(1500);
  check('image pin: no download item', (await page.locator('[data-test-id="pvd-download-video"]').count()) === 0);

  await context.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(failed ? `${failed} check(s) failed` : 'All checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
