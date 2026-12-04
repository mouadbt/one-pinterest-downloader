// Service worker: runs download jobs and saves the files.

const OFFSCREEN_URL = 'src/offscreen.html';
const SCRIPTS = chrome.runtime.getManifest().content_scripts;
const SITE_PATTERNS = [...new Set(SCRIPTS.flatMap((s) => s.matches))];
const ALLOWED_DOWNLOAD = /^(https:\/\/([a-z0-9-]+\.)*(pinimg\.com|video\.twimg\.com)\/|blob:chrome-extension:\/\/)/i;
const PINTEREST_IMAGE = /^https:\/\/([a-z0-9-]+\.)*pinimg\.com\/.+\.(jpe?g|png|gif|webp)(\?|$)/i;

let creating = null;
let idleTimer = null;
let runningJobs = 0;
const pendingBlobs = new Map(); // downloadId -> blob URL

async function ensureOffscreen() {
  clearTimeout(idleTimer);
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)],
  });
  if (contexts.length) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: ['BLOBS'],
      justification: 'Join the video and audio streams of a video into one MP4 file before saving it.',
    })
    .finally(() => {
      creating = null;
    });
  await creating;
}

// Free the offscreen document's memory once nothing needs it.
function scheduleOffscreenClose() {
  clearTimeout(idleTimer);
  if (runningJobs || pendingBlobs.size) return;
  idleTimer = setTimeout(() => chrome.offscreen.closeDocument().catch(() => {}), 60_000);
}

function toOffscreen(message) {
  return chrome.runtime.sendMessage({ target: 'offscreen', ...message });
}

function sanitize(text) {
  return text
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*\u200b-\u200f\u202a-\u202e]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .replace(/[. ]+$/, '');
}

function fileName(item, index, count, ext) {
  const title = sanitize(item.title || '');
  const id = sanitize(String(item.id)).replace(/\s/g, '') || 'media';
  const base = title ? `${title} (${id})` : `${item.site}-${id}`;
  return `${base}${count > 1 ? `-${index + 1}` : ''}.${ext}`;
}

function waitForDownload(downloadId) {
  return new Promise((resolve) => {
    const listener = (delta) => {
      if (delta.id !== downloadId || !delta.state) return;
      if (delta.state.current === 'complete' || delta.state.current === 'interrupted') {
        chrome.downloads.onChanged.removeListener(listener);
        resolve(delta.state.current);
      }
    };
    chrome.downloads.onChanged.addListener(listener);
  });
}

async function saveFile(file, name) {
  if (!ALLOWED_DOWNLOAD.test(file.url)) throw new Error('Unexpected file address');
  const downloadId = await chrome.downloads.download({ url: file.url, filename: name, conflictAction: 'uniquify' });
  if (file.kind === 'blob') {
    pendingBlobs.set(downloadId, file.url);
    waitForDownload(downloadId).then(() => {
      toOffscreen({ type: 'revoke', url: file.url }).catch(() => {});
      pendingBlobs.delete(downloadId);
      scheduleOffscreenClose();
    });
  }
  return downloadId;
}

async function reachable(url) {
  try {
    const res = await fetch(url, { method: 'HEAD', credentials: 'omit', cache: 'no-store' });
    return res.ok;
  } catch {
    return false;
  }
}

// Full-size Pinterest image, or the biggest sized copy when the original is gone.
async function saveImages(item) {
  const urls = item.images.filter((u) => PINTEREST_IMAGE.test(u));
  if (!urls.length) throw new Error('No image found');
  for (const [i, url] of urls.entries()) {
    const choices = [url];
    if (url.includes('/originals/')) choices.push(url.replace('/originals/', '/736x/'));
    let chosen = null;
    for (const c of choices) {
      if (await reachable(c)) {
        chosen = c;
        break;
      }
    }
    if (!chosen) throw new Error('The image is not available');
    const ext = (/\.(jpe?g|png|gif|webp)(\?|$)/i.exec(chosen)?.[1] || 'jpg').toLowerCase();
    await saveFile({ kind: 'direct', url: chosen }, fileName(item, i, urls.length, ext));
  }
  return { ok: true, image: true };
}

async function handleDownload(msg, tabId) {
  const item = msg.item;
  if (!item?.id) throw new Error('Nothing to download');
  const blocks = Array.isArray(item.blocks) ? item.blocks.filter((b) => Array.isArray(b) && b.length) : [];
  if (!blocks.length) {
    if (Array.isArray(item.images) && item.images.length) return saveImages(item);
    throw new Error('No video data');
  }
  runningJobs++;
  try {
    await ensureOffscreen();
    const res = await toOffscreen({ type: 'prepare', jobId: msg.jobId, tabId, blocks });
    if (!res?.ok) throw new Error(res?.error || 'Preparing the video failed');
    for (const [i, file] of res.files.entries()) {
      await saveFile(file, fileName(item, i, res.files.length, file.ext));
    }
    return {
      ok: true,
      direct: res.files.every((f) => f.kind === 'direct'),
      quality: res.files.map((f) => f.quality).join(', '),
    };
  } finally {
    runningJobs--;
    scheduleOffscreenClose();
  }
}

// X's public embed API, used when the page itself didn't carry the post.
async function fetchXPost(id) {
  if (!/^\d{1,25}$/.test(String(id))) throw new Error('Bad post id');
  const token = ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
  const res = await fetch(`https://cdn.syndication.twimg.com/tweet-result?id=${id}&token=${token}`, { credentials: 'omit' });
  if (!res.ok) throw new Error(`Server answered ${res.status}`);
  return { ok: true, text: await res.text() };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.target === 'background' && msg.type === 'progress') {
    if (msg.tabId >= 0) chrome.tabs.sendMessage(msg.tabId, { type: 'progress', jobId: msg.jobId, percent: msg.percent, stage: msg.stage }).catch(() => {});
    return;
  }
  if (!sender.tab) return;
  const fail = (err) => sendResponse({ ok: false, error: String(err?.message || err) });
  if (msg?.type === 'download') {
    handleDownload(msg, sender.tab.id).then(sendResponse, fail);
    return true;
  }
  if (msg?.type === 'x-post') {
    fetchXPost(msg.id).then(sendResponse, fail);
    return true;
  }
});

async function trigger(tab, source) {
  if (!tab?.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'trigger', source });
  } catch {
    // Tab was open before install or update: inject and retry once.
    await injectInto(tab);
    await chrome.tabs.sendMessage(tab.id, { type: 'trigger', source }).catch(() => {});
  }
}

chrome.action.onClicked.addListener((tab) => trigger(tab, 'action'));

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'osd-download') trigger(tab, 'context');
});

// Same match rules as the manifest: "https://*.site.com/*" also covers site.com.
function matches(url, pattern) {
  const m = /^https:\/\/(\*\.)?([^/]+)\/\*$/.exec(pattern);
  if (!m) return false;
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' && (hostname === m[2] || (m[1] && hostname.endsWith(`.${m[2]}`)));
  } catch {
    return false;
  }
}

async function injectInto(tab) {
  for (const script of SCRIPTS) {
    if (!script.matches.some((p) => matches(tab.url, p))) continue;
    const target = { tabId: tab.id };
    await chrome.scripting.executeScript({ target, files: script.js, world: script.world === 'MAIN' ? 'MAIN' : 'ISOLATED' }).catch(() => {});
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'osd-download',
      title: chrome.i18n.getMessage('contextMenuTitle'),
      contexts: ['page', 'video', 'image', 'link'],
      documentUrlPatterns: SITE_PATTERNS,
    });
  });
  const tabs = await chrome.tabs.query({ url: SITE_PATTERNS });
  for (const tab of tabs) injectInto(tab);
});
