// Service worker: runs download jobs and saves the files.

const OFFSCREEN_URL = 'src/offscreen.html';
const PINTEREST_PATTERNS = chrome.runtime.getManifest().content_scripts[1].matches;
const ALLOWED_DOWNLOAD = /^(https:\/\/([a-z0-9-]+\.)*pinimg\.com\/|blob:chrome-extension:\/\/)/i;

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
      justification: 'Join the video and audio streams of a Pinterest video into one MP4 file before saving it.',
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

function fileName(pin, index, count, ext) {
  const title = sanitize(pin.title || '');
  const id = sanitize(String(pin.id)).replace(/\s/g, '') || 'video';
  const base = title ? `${title} (${id})` : `pinterest-${id}`;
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

async function handleDownload(msg, tabId) {
  const pin = msg.pin;
  if (!pin?.id || !Array.isArray(pin.blocks) || !pin.blocks.length) throw new Error('No video data');
  runningJobs++;
  try {
    await ensureOffscreen();
    const res = await toOffscreen({ type: 'prepare', jobId: msg.jobId, tabId, blocks: pin.blocks });
    if (!res?.ok) throw new Error(res?.error || 'Preparing the video failed');
    for (const [i, file] of res.files.entries()) {
      await saveFile(file, fileName(pin, i, res.files.length, file.ext));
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

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.target === 'background' && msg.type === 'progress') {
    if (msg.tabId >= 0) chrome.tabs.sendMessage(msg.tabId, { type: 'progress', jobId: msg.jobId, percent: msg.percent, stage: msg.stage }).catch(() => {});
    return;
  }
  if (msg?.type === 'download' && sender.tab) {
    handleDownload(msg, sender.tab.id).then(sendResponse, (err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }
});

async function trigger(tab, source) {
  if (!tab?.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'trigger', source });
  } catch {
    // Tab was open before install or update: inject and retry once.
    await injectInto(tab.id);
    await chrome.tabs.sendMessage(tab.id, { type: 'trigger', source }).catch(() => {});
  }
}

chrome.action.onClicked.addListener((tab) => trigger(tab, 'action'));

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'pvd-download') trigger(tab, 'context');
});

async function injectInto(tabId) {
  const [hook, content] = chrome.runtime.getManifest().content_scripts;
  await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', files: hook.js }).catch(() => {});
  await chrome.scripting.executeScript({ target: { tabId }, files: content.js }).catch(() => {});
}

chrome.runtime.onInstalled.addListener(async () => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'pvd-download',
      title: chrome.i18n.getMessage('contextMenuTitle'),
      contexts: ['page', 'video', 'image', 'link'],
      documentUrlPatterns: PINTEREST_PATTERNS,
    });
  });
  const tabs = await chrome.tabs.query({ url: PINTEREST_PATTERNS });
  for (const tab of tabs) injectInto(tab.id);
});
