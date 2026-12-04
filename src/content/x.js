// X: adds a download button to the video player, right before picture-in-picture.
(() => {
  if (window.__osdXReady?.()) return;
  const { alive, t, createDownloader, isolate, childOf, cleanClone, watch } = globalThis.__osd;
  window.__osdXReady = alive;

  const { collect, parseAll, mediaKey, postIdFromHref } = globalThis.__osdX;
  const downloader = createDownloader('x');

  const byKey = new Map(); // poster file name -> media
  const byPost = new Map(); // post id -> [media]

  function remember(list) {
    for (const m of list) {
      if (m.key) byKey.set(m.key, m);
      if (!m.postId) continue;
      const known = byPost.get(m.postId) ?? [];
      if (!known.some((k) => k.index === m.index)) known.push(m);
      byPost.set(m.postId, known);
    }
    if (byKey.size > 3000) {
      for (const key of [...byKey.keys()].slice(0, 1000)) byKey.delete(key);
    }
    if (byPost.size > 3000) {
      for (const key of [...byPost.keys()].slice(0, 1000)) byPost.delete(key);
    }
  }

  const absorb = (text) => {
    for (const json of parseAll(text)) remember(collect(json));
  };

  // API responses forwarded by page-hook.js, parsed later so the page never waits.
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== location.origin || e.data?.__osd !== 'json' || typeof e.data.text !== 'string') return;
    const { text } = e.data;
    setTimeout(() => absorb(text), 0);
  });

  // The first page load carries its posts inside inline scripts.
  const scanned = new WeakSet();
  function scanInlineData() {
    for (const s of document.querySelectorAll('script:not([src])')) {
      if (scanned.has(s)) continue;
      scanned.add(s);
      const text = s.textContent;
      if (text && text.includes('video_info')) absorb(text);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scanInlineData, { once: true });
  else scanInlineData();

  // The player around an element: the closest box that holds a <video>.
  function videoNear(el) {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      const v = n.querySelector?.('video');
      if (v) return { video: v, box: n };
    }
    return null;
  }

  // Post and media number from the player's own links, its post, or the address bar.
  function postOfPlayer(box) {
    for (let n = box; n && n !== document.body; n = n.parentElement) {
      const link = n.querySelector?.('a[href*="/status/"][href*="/video/"]');
      if (link) {
        const m = /\/status\/(\d+)\/video\/(\d+)/.exec(link.getAttribute('href'));
        if (m) return { postId: m[1], index: Number(m[2]) };
      }
      if (n.tagName === 'ARTICLE') break;
    }
    const article = box.closest('article');
    const timeLink = article?.querySelector('a[href*="/status/"] time')?.closest('a');
    const fromArticle = postIdFromHref(timeLink?.getAttribute('href'));
    return { postId: fromArticle ?? postIdFromHref(location.pathname), index: null };
  }

  async function fetchPost(postId) {
    try {
      const res = await chrome.runtime.sendMessage({ type: 'x-post', id: postId });
      if (res?.ok && res.text) absorb(res.text);
    } catch {
      // Embed API down: nothing else to try.
    }
  }

  function pick(key, postId, index) {
    if (key && byKey.has(key)) return byKey.get(key);
    const list = postId ? byPost.get(postId) : null;
    if (!list?.length) return null;
    return list.find((m) => m.index === index) ?? (list.length === 1 || index === null ? list[0] : null);
  }

  async function findMedia(key, postId, index) {
    let media = pick(key, postId, index);
    if (media) return media;
    scanInlineData();
    media = pick(key, postId, index);
    if (media || !postId) return media;
    await fetchPost(postId);
    return pick(key, postId, index);
  }

  function download(key, postId, index) {
    downloader.run(key || postId, async () => {
      const media = await findMedia(key, postId, index);
      if (!media) return { error: 'noMedia' };
      const many = (byPost.get(media.postId)?.length ?? 1) > 1;
      const id = media.postId ? `${media.postId}${many ? `-${media.index}` : ''}` : key;
      const title = [media.handle && `@${media.handle}`, media.text].filter(Boolean).join(' ');
      return { item: { id, title, blocks: [media.formats] } };
    });
  }

  function downloadFrom(el) {
    const near = videoNear(el);
    if (!near) {
      download(null, postIdFromHref(location.pathname), null);
      return;
    }
    const { postId, index } = postOfPlayer(near.box);
    download(mediaKey(near.video.getAttribute('poster')), postId, index);
  }

  // Toolbar icon and right-click menu.
  let lastContext = null;
  document.addEventListener('contextmenu', (e) => {
    lastContext = { el: e.target, time: Date.now() };
  }, true);
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type !== 'trigger') return;
    const fromContext = msg.source === 'context' && lastContext?.el?.isConnected && Date.now() - lastContext.time < 30_000;
    if (fromContext) downloadFrom(lastContext.el);
    else download(null, postIdFromHref(location.pathname), null);
    sendResponse({ ok: true });
  });

  // Button in the player controls.

  // X's download glyph style: 2px lines on a 24px grid.
  const ICON = '<path d="M11 3h2v10.59l3.79-3.8 1.42 1.42L12 17.41l-6.21-6.2 1.42-1.42L11 13.59z"/><path d="M4 15h2v4h12v-4h2v6H4z"/>';
  const PIP = 'svg[data-icon="icon-window-dock"]';
  const FULLSCREEN = 'svg[data-icon="icon-expand"], svg[data-icon="icon-collapse"]';

  // Lowest box around the anchor that also holds another player button.
  function controlsRow(anchor) {
    let n = anchor.parentElement;
    for (let depth = 0; n && depth < 6; depth++, n = n.parentElement) {
      const others = [...n.querySelectorAll('button')].filter((b) => b !== anchor && !b.closest('[data-osd-x]'));
      if (others.length) return n;
    }
    return null;
  }

  function buildButton(template) {
    const button = cleanClone(template);
    button.setAttribute('data-osd-x', '');
    button.type = 'button';
    button.tabIndex = 0;
    button.setAttribute('aria-label', t('download'));
    const svg = button.querySelector('svg');
    if (svg) {
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      svg.innerHTML = ICON;
    }
    isolate(button, () => downloadFrom(button));
    return button;
  }

  function placeButton(anchor) {
    const row = controlsRow(anchor);
    if (!row) return;
    const anchorItem = childOf(row, anchor);
    const existing = row.querySelector(':scope > [data-osd-x]');
    if (existing) {
      if (existing.nextElementSibling !== anchorItem) row.insertBefore(existing, anchorItem);
      return;
    }
    // Settings is a plain button (PiP and full screen can sit under an inert link on timelines).
    const template = row.querySelector('svg[data-icon="icon-settings"]')?.closest('button') ?? anchor;
    row.insertBefore(buildButton(template), anchorItem);
  }

  function update() {
    for (const icon of document.querySelectorAll(`${PIP}, ${FULLSCREEN}`)) {
      const anchor = icon.closest('button');
      if (!anchor || anchor.closest('[data-osd-x]') || !videoNear(anchor)) continue;
      // Full screen is only used when the player has no picture-in-picture button.
      if (!icon.matches(PIP) && controlsRow(anchor)?.querySelector(PIP)) continue;
      placeButton(anchor);
    }
  }

  watch(update);
})();
