// Live test on x.com (logged out): the download button must sit right before
// picture-in-picture and save the post's best MP4.
// Usage: node test/x-e2e.cjs <browser.exe> <post url> <download dir> (needs playwright)

const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const [executablePath, postUrl, downloadDir] = process.argv.slice(2);
const extDir = path.resolve(__dirname, '..');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';

(async () => {
  fs.mkdirSync(downloadDir, { recursive: true });
  const context = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'osd-x-')), {
    executablePath,
    headless: false,
    userAgent: UA,
    locale: 'en-US',
    viewport: { width: 1280, height: 900 },
    args: ['--headless=new', `--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
  });
  const results = [];
  const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };
  const sw = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');

  async function runOn(page, label, shot) {
    const video = page.locator('video').first();
    await video.waitFor({ timeout: 20000 });
    // Keep the player clear of the logged-out banner at the bottom.
    await video.evaluate((v) => v.scrollIntoView({ block: 'center' }));
    // The controls only mount once the player has loaded.
    await page.waitForTimeout(5000);
    const box = await video.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const button = page.locator('[data-osd-x]').first();
    try {
      await button.waitFor({ state: 'attached', timeout: 15000 });
    } catch {
      const seen = await page.evaluate(() => ({ pip: document.querySelectorAll('svg[data-icon="icon-window-dock"]').length, settings: document.querySelectorAll('svg[data-icon="icon-settings"]').length, videos: document.querySelectorAll('video').length }));
      await page.screenshot({ path: path.join(downloadDir, `${label.replace(/\W+/g, '-')}-fail.png`) });
      return check(`${label}: button appears`, false, JSON.stringify(seen));
    }
    const layout = await page.evaluate(() => {
      const b = document.querySelector('[data-osd-x]');
      const next = b.nextElementSibling;
      const prev = b.previousElementSibling;
      const r = b.getBoundingClientRect();
      return {
        nextIsPip: !!next?.querySelector('svg[data-icon="icon-window-dock"]'),
        prevIsSettings: !!(prev?.matches('button') && prev.querySelector('svg[data-icon="icon-settings"]')),
        label: b.getAttribute('aria-label'),
        size: `${Math.round(r.width)}x${Math.round(r.height)}`,
      };
    });
    check(`${label}: button sits before picture-in-picture`, layout.nextIsPip, JSON.stringify(layout));
    check(`${label}: same size as X's buttons`, layout.size === '36x36', layout.size);
    // Real mouse moves inside the player so X keeps its controls shown.
    const b = await button.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y - 40);
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 });
    await page.waitForTimeout(300);
    if (shot) {
      const controls = await button.evaluate((b) => { const r = b.parentElement.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
      await page.screenshot({ path: shot, clip: { x: Math.max(0, controls.x - 8), y: Math.max(0, controls.y - 8), width: controls.w + 16, height: controls.h + 16 } });
    }
    const known = new Set((await sw.evaluate(() => chrome.downloads.search({}))).map((d) => d.id));
    const urlBefore = page.url();
    const hit = await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-osd-x]'), [b.x + b.width / 2, b.y + b.height / 2]);
    check(`${label}: button is on top and clickable`, hit);
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForTimeout(500);
    check(`${label}: click stays on the page`, page.url() === urlBefore, page.url());
    let done = null;
    for (let i = 0; i < 120 && !done; i++) {
      await page.waitForTimeout(500);
      done = (await sw.evaluate(() => chrome.downloads.search({}))).find((d) => !known.has(d.id) && d.state !== 'in_progress') ?? null;
    }
    const toast = await page.evaluate(() => document.querySelector('[data-osd-toast]')?.shadowRoot.querySelector('.label').textContent);
    if (!done || done.state !== 'complete') return check(`${label}: download completed`, false, `toast="${toast}" ${JSON.stringify(done)}`);
    const target = path.join(downloadDir, `${label.replace(/[^a-z0-9]+/gi, '-')}.mp4`);
    fs.copyFileSync(done.filename, target);
    check(`${label}: download completed`, done.fileSize > 100000 && /video\.twimg\.com\/.+\.mp4/.test(done.url), `${done.fileSize} bytes ${path.basename(done.filename)}`);
    check(`${label}: toast reports quality`, /\d+×\d+/.test(toast || ''), toast);
    return target;
  }

  const page = await context.newPage();
  await page.goto(postUrl, { waitUntil: 'domcontentloaded' });
  const file = await runOn(page, 'post page', path.join(downloadDir, 'x-controls.png'));

  if (file) {
    const player = await context.newPage();
    await player.goto(require('node:url').pathToFileURL(file).href);
    const info = await player.evaluate(async () => {
      const v = document.querySelector('video');
      v.muted = true;
      await v.play();
      await new Promise((r) => setTimeout(r, 1500));
      return { w: v.videoWidth, h: v.videoHeight, duration: v.duration, audio: v.webkitAudioDecodedByteCount };
    });
    check('saved file plays with sound', info.w > 0 && info.duration > 1 && info.audio > 0, JSON.stringify(info));
    await player.close();
  }

  // Timeline: PiP and full screen sit under a link there.
  const handle = new URL(postUrl).pathname.split('/')[1];
  const timeline = await context.newPage();
  await timeline.goto(`https://x.com/${handle}`, { waitUntil: 'domcontentloaded' });
  await runOn(timeline, 'profile timeline');

  await context.close();
  const failed = results.filter((r) => !r).length;
  console.log(failed ? `${failed} check(s) failed` : 'All checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
