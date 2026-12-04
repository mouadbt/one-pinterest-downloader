// Pinterest: adds a download button next to share and "…" on an open pin.
// It saves the video when the pin has one, otherwise the full-size image.
(() => {
  if (window.__osdPinterestReady?.()) return;
  const { alive, t, createDownloader, isolate, commonParent, childOf, cleanClone, watch } = globalThis.__osd;
  window.__osdPinterestReady = alive;

  const { collect, pinIdFromHref, VIDEO_URL } = globalThis.__osdPinterest;
  const downloader = createDownloader('pinterest');

  const cache = new Map();

  function remember(pins) {
    for (const p of pins) {
      const prev = cache.get(p.id);
      if (!prev) {
        cache.set(p.id, p);
        continue;
      }
      const known = new Set(prev.blocks.map((b) => b[0]?.url));
      for (const b of p.blocks) if (!known.has(b[0]?.url)) prev.blocks.push(b);
      for (const url of p.images) if (!prev.images.includes(url)) prev.images.push(url);
      prev.title ||= p.title;
      prev.external ||= p.external;
    }
    if (cache.size > 3000) {
      for (const key of [...cache.keys()].slice(0, 1000)) cache.delete(key);
    }
  }

  // JSON forwarded by page-hook.js, parsed later so the page never waits.
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== location.origin || e.data?.__osd !== 'json' || typeof e.data.text !== 'string') return;
    const { text } = e.data;
    setTimeout(() => {
      try {
        remember(collect(JSON.parse(text)));
      } catch {
        // Not JSON or an unknown shape.
      }
    }, 0);
  });

  const INLINE_DATA = 'script[type="application/json"], script#__PWS_DATA__, script#__PWS_INITIAL_PROPS__';

  function scanInlineData(id) {
    for (const s of document.querySelectorAll(INLINE_DATA)) {
      const text = s.textContent;
      if (!text || (id && !text.includes(id))) continue;
      try {
        remember(collect(JSON.parse(text)));
      } catch {
        // ignore
      }
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => scanInlineData(), { once: true });
  else scanInlineData();

  async function fetchPinFromApi(id) {
    for (const fieldSet of ['detailed', 'unauth_react_main_pin']) {
      const params = new URLSearchParams({
        source_url: `/pin/${id}/`,
        data: JSON.stringify({ options: { id, field_set_key: fieldSet }, context: {} }),
        _: String(Date.now()),
      });
      try {
        const res = await fetch(`/resource/PinResource/get/?${params}`, {
          credentials: 'include',
          headers: {
            Accept: 'application/json, text/javascript, */*; q=0.01',
            'X-Requested-With': 'XMLHttpRequest',
            'X-Pinterest-AppState': 'active',
            'X-Pinterest-Source-Url': `/pin/${id}/`,
            'X-Pinterest-PWS-Handler': 'www/pin/[id].js',
          },
        });
        if (!res.ok) continue;
        const json = await res.json();
        remember(collect(json?.resource_response?.data ?? json));
        const hit = cache.get(id);
        if (hit?.blocks.length || hit?.images.length) return hit;
      } catch {
        // Try the next field set.
      }
    }
    return null;
  }

  // Last resort: what the open pin shows on screen.
  function pinFromDom(id, scope) {
    const root = scope ?? document;
    const urls = new Set();
    for (const v of root.querySelectorAll('video, video source')) {
      for (const u of [v.getAttribute('src'), v.currentSrc]) {
        if (u && VIDEO_URL.test(u)) urls.add(u);
      }
    }
    if (urls.size) {
      return { id, title: '', blocks: [[...urls].map((url) => ({ key: 'dom', url, width: 0, height: 0, duration: 0 }))], images: [], external: false };
    }
    if (root.querySelector('video')) return null;
    const img = root.querySelector('[data-test-id="closeup-image"] img, [data-test-id="pin-closeup-image"] img, [data-test-id="closeup-visual-container"] img');
    const src = img?.currentSrc || img?.src;
    if (!src || !/pinimg\.com\//.test(src)) return null;
    // Sized copies live under /236x/, /736x/... and the full image under /originals/.
    return { id, title: img.alt || '', blocks: [], images: [src.replace(/\/\d+x(\d+)?\//, '/originals/')], external: false };
  }

  async function getPin(id, scope) {
    const cached = cache.get(id);
    if (cached?.blocks.length) return cached;
    const fresh = await fetchPinFromApi(id);
    if (fresh) return fresh;
    scanInlineData(id);
    const inline = cache.get(id);
    if (inline?.blocks.length || inline?.images.length) return inline;
    return pinFromDom(id, scope) ?? cached ?? null;
  }

  function download(id, scope) {
    downloader.run(id, async () => {
      const pin = await getPin(id, scope);
      if (pin?.blocks.length) return { item: { id: pin.id, title: pin.title, blocks: pin.blocks } };
      if (pin?.images.length) return { item: { id: pin.id, title: pin.title, images: pin.images } };
      return { error: pin?.external ? 'external' : 'noMedia' };
    });
  }

  const pinIdFromUrl = () => pinIdFromHref(location.pathname);

  // Toolbar icon and right-click menu.
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type !== 'trigger') return;
    const fromContext = msg.source === 'context' && lastContext && Date.now() - lastContext.time < 30_000;
    const id = fromContext ? lastContext.id : pinIdFromUrl();
    download(id, fromContext ? lastContext.scope : null);
    sendResponse({ ok: true });
  });

  let lastContext = null;
  document.addEventListener('contextmenu', (e) => {
    const tile = e.target?.closest?.('[data-test-pin-id], [data-grid-item], [data-test-id="pin"]');
    const link = tile?.querySelector('a[href*="/pin/"]') ?? e.target?.closest?.('a[href*="/pin/"]');
    const id = tile?.getAttribute('data-test-pin-id') || pinIdFromHref(link?.getAttribute('href')) || pinIdFromUrl();
    lastContext = { id, scope: tile, time: Date.now() };
  }, true);

  // Button in the open pin's action bar.

  const BAR = '[data-test-id="closeupActionBar"], [data-test-id="closeup-action-bar"], [data-test-id="closeup-action-items"]';
  const MORE = '[data-test-id="closeup-more-options"], [data-test-id="closeup-action-bar-button"]';
  const SHARE = '[data-test-id="closeup-share-button"], [data-test-id="share-button"]';
  const GRID = '[data-test-id="pin"], [data-grid-item], [data-test-id="relatedPins"]';

  const iconButtons = (root) => [...root.querySelectorAll('button, [role="button"]')].filter((b) => b.querySelector('svg') && !b.textContent.trim() && !b.closest('[data-osd-pin]'));

  // Icon-only buttons that open a menu; the last one is "…".
  function findMore(bar) {
    const tagged = bar.querySelector(MORE);
    if (tagged) return tagged;
    const popups = iconButtons(bar).filter((b) => b.hasAttribute('aria-haspopup') || b.hasAttribute('aria-expanded'));
    return popups.at(-1) ?? null;
  }

  function findShare(bar, more) {
    const tagged = bar.querySelector(SHARE);
    if (tagged) return tagged;
    const buttons = iconButtons(bar).filter((b) => !more.contains(b));
    return buttons.at(-1) ?? null;
  }

  // Gestalt-style download glyph, filled like Pinterest's own icons.
  const ICON = '<path d="M12 2a1.5 1.5 0 0 1 1.5 1.5v9.38l3.44-3.44a1.5 1.5 0 0 1 2.12 2.12l-6 6a1.5 1.5 0 0 1-2.12 0l-6-6a1.5 1.5 0 1 1 2.12-2.12l3.44 3.44V3.5A1.5 1.5 0 0 1 12 2"/><path d="M3.5 17A1.5 1.5 0 0 1 5 18.5v.5h14v-.5a1.5 1.5 0 0 1 3 0v1a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 19.5v-1A1.5 1.5 0 0 1 3.5 17"/>';

  function buildButton(template) {
    const item = cleanClone(template);
    item.setAttribute('data-osd-pin', '');
    const button = item.matches('button, [role="button"]') ? item : item.querySelector('button, [role="button"]') ?? item;
    if (button.tagName !== 'BUTTON') button.setAttribute('role', 'button');
    if (button.tagName === 'BUTTON') button.type = 'button';
    button.tabIndex = 0;
    button.setAttribute('aria-label', t('download'));
    button.setAttribute('data-test-id', 'osd-download');
    const svgs = item.querySelectorAll('svg');
    for (const extra of [...svgs].slice(1)) extra.remove();
    const svg = svgs[0];
    if (svg) {
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      svg.innerHTML = ICON;
    }
    // Drop counts or labels copied from the template.
    const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);
    for (const n of texts) n.remove();
    isolate(item, () => {
      const id = pinIdFromUrl();
      const scope = item.closest('[data-test-id="pdp-container"], [data-test-id="closeup-body"]') ?? document;
      download(id, scope);
    });
    return item;
  }

  function placeButton(bar) {
    const more = findMore(bar);
    if (!more) return false;
    const share = findShare(bar, more);
    const row = share ? commonParent(share, more) : more.parentElement;
    if (!row) return false;
    const moreItem = childOf(row, more);
    const existing = row.querySelector(':scope > [data-osd-pin]');
    if (existing) {
      if (existing.nextElementSibling !== moreItem) row.insertBefore(existing, moreItem);
      return true;
    }
    // Copy the share button so the new one gets Pinterest's exact size, colors and hover.
    const template = share ? childOf(row, share) : moreItem;
    row.insertBefore(buildButton(template), moreItem);
    return true;
  }

  function update() {
    if (!pinIdFromUrl()) return;
    const bars = [...document.querySelectorAll(BAR)].filter((b) => !b.closest(GRID));
    // Nested bars: try the innermost first, then its parents.
    const done = [];
    for (const bar of bars.reverse()) {
      if (done.some((d) => bar.contains(d))) continue;
      if (placeButton(bar)) done.push(bar);
    }
  }

  watch(update);
})();
