// Adds "Download video" to the pin menu and shows progress.
(() => {
  // After an update, the old copy stays in open tabs with a dead connection.
  if (window.__pvdAlive?.()) return;
  window.__pvdAlive = () => {
    try {
      return !!chrome.runtime?.id;
    } catch {
      return false;
    }
  };

  const { collect, pinIdFromHref } = globalThis.__pvdExtract;

  const STRINGS = {
    en: {
      item: 'Download video',
      preparing: 'Preparing video…',
      downloading: 'Downloading video… {p}%',
      joining: 'Saving video…',
      started: 'Download started ({q})',
      saved: 'Video saved ({q})',
      busy: 'This video is already downloading',
      noPin: 'Open a pin to download its video',
      noVideo: 'No downloadable video found on this pin',
      external: 'This video is hosted on another site and can’t be downloaded here',
      failed: 'Couldn’t download the video: {e}',
      reload: 'The extension was updated. Reload the page to download.',
    },
    fr: {
      item: 'Télécharger la vidéo',
      preparing: 'Préparation de la vidéo…',
      downloading: 'Téléchargement de la vidéo… {p} %',
      joining: 'Enregistrement de la vidéo…',
      started: 'Téléchargement lancé ({q})',
      saved: 'Vidéo enregistrée ({q})',
      busy: 'Cette vidéo est déjà en cours de téléchargement',
      noPin: 'Ouvrez une épingle pour télécharger sa vidéo',
      noVideo: 'Aucune vidéo téléchargeable sur cette épingle',
      external: 'Cette vidéo est hébergée sur un autre site et ne peut pas être téléchargée ici',
      failed: 'Impossible de télécharger la vidéo : {e}',
      reload: 'L’extension a été mise à jour. Rechargez la page pour télécharger.',
    },
    es: { item: 'Descargar video', preparing: 'Preparando video…', downloading: 'Descargando video… {p} %', joining: 'Guardando video…', started: 'Descarga iniciada ({q})', saved: 'Video guardado ({q})', busy: 'Este video ya se está descargando', noPin: 'Abre un pin para descargar su video', noVideo: 'No se encontró un video descargable en este pin', external: 'Este video está alojado en otro sitio y no se puede descargar aquí', failed: 'No se pudo descargar el video: {e}', reload: 'La extensión se actualizó. Recarga la página para descargar.' },
    de: { item: 'Video herunterladen', preparing: 'Video wird vorbereitet…', downloading: 'Video wird heruntergeladen… {p} %', joining: 'Video wird gespeichert…', started: 'Download gestartet ({q})', saved: 'Video gespeichert ({q})', busy: 'Dieses Video wird bereits heruntergeladen', noPin: 'Öffne einen Pin, um sein Video herunterzuladen', noVideo: 'Kein herunterladbares Video in diesem Pin gefunden', external: 'Dieses Video liegt auf einer anderen Website und kann hier nicht heruntergeladen werden', failed: 'Video konnte nicht heruntergeladen werden: {e}', reload: 'Die Erweiterung wurde aktualisiert. Lade die Seite neu, um herunterzuladen.' },
    it: { item: 'Scarica video', preparing: 'Preparazione del video…', downloading: 'Download del video… {p}%', joining: 'Salvataggio del video…', started: 'Download avviato ({q})', saved: 'Video salvato ({q})', busy: 'Questo video è già in download', noPin: 'Apri un pin per scaricarne il video', noVideo: 'Nessun video scaricabile in questo pin', external: 'Questo video è ospitato su un altro sito e non può essere scaricato qui', failed: 'Impossibile scaricare il video: {e}', reload: 'L’estensione è stata aggiornata. Ricarica la pagina per scaricare.' },
    pt: { item: 'Baixar vídeo', preparing: 'Preparando vídeo…', downloading: 'Baixando vídeo… {p}%', joining: 'Salvando vídeo…', started: 'Download iniciado ({q})', saved: 'Vídeo salvo ({q})', busy: 'Este vídeo já está sendo baixado', noPin: 'Abra um pin para baixar o vídeo', noVideo: 'Nenhum vídeo para baixar neste pin', external: 'Este vídeo está hospedado em outro site e não pode ser baixado aqui', failed: 'Não foi possível baixar o vídeo: {e}', reload: 'A extensão foi atualizada. Recarregue a página para baixar.' },
  };
  const lang = (document.documentElement.lang || navigator.language || 'en').slice(0, 2).toLowerCase();
  const S = STRINGS[lang] ?? STRINGS.en;
  const t = (key, vars = {}) => (S[key] ?? STRINGS.en[key]).replace(/\{(\w)\}/g, (_, k) => vars[k] ?? '');

  // Words from Pinterest's own pin menu, used to recognise it.
  const PIN_MENU_WORDS = /download|hide|report|embed|see (more|less)|t[ée]l[ée]charger|masquer|signaler|int[ée]grer|herunterladen|ausblenden|melden|einbetten|descargar|ocultar|denunciar|insertar|scarica|nascondi|segnala|incorpora|baixar|transferir|incorporar/i;
  const DOWNLOAD_WORDS = /download|t[ée]l[ée]charger|herunterladen|descargar|scarica|baixar|transferir/i;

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
      prev.title ||= p.title;
      prev.external ||= p.external;
    }
    if (cache.size > 3000) {
      for (const key of [...cache.keys()].slice(0, 1000)) cache.delete(key);
    }
  }

  // JSON forwarded by page-hook.js, parsed later so the page never waits.
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== location.origin || e.data?.__pvd !== 'json' || typeof e.data.text !== 'string') return;
    const { text } = e.data;
    setTimeout(() => {
      try {
        remember(collect(JSON.parse(text)));
      } catch {
        // Not JSON or an unknown shape.
      }
    }, 0);
  });

  function scanInlineData() {
    for (const s of document.querySelectorAll('script[type="application/json"], script#__PWS_DATA__, script#__PWS_INITIAL_PROPS__')) {
      const text = s.textContent;
      if (!text || !/video_?list/i.test(text)) continue;
      try {
        remember(collect(JSON.parse(text)));
      } catch {
        // ignore
      }
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scanInlineData, { once: true });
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
        const pins = collect(json?.resource_response?.data ?? json);
        remember(pins);
        const hit = cache.get(id);
        if (hit) return hit;
      } catch {
        // Try the next field set.
      }
    }
    return null;
  }

  function pinFromInlineData(id) {
    for (const s of document.querySelectorAll('script[type="application/json"], script#__PWS_DATA__, script#__PWS_INITIAL_PROPS__')) {
      const text = s.textContent;
      if (!text || !text.includes(id) || !/video_?list/i.test(text)) continue;
      try {
        remember(collect(JSON.parse(text)));
      } catch {
        // ignore
      }
    }
    return cache.get(id) ?? null;
  }

  // Last resort: a <video> or <source> that points straight at a file.
  function pinFromDom(id, scope) {
    const root = scope ?? document;
    const urls = new Set();
    for (const v of root.querySelectorAll('video, video source')) {
      for (const u of [v.getAttribute('src'), v.currentSrc]) {
        if (u && globalThis.__pvdExtract.VIDEO_URL.test(u)) urls.add(u);
      }
    }
    if (!urls.size) return null;
    const blocks = [[...urls].map((url) => ({ key: 'dom', url, width: 0, height: 0, duration: 0 }))];
    return { id, title: '', blocks, external: false };
  }

  async function getPin(id, scope) {
    const cached = cache.get(id);
    if (cached?.blocks.length) return cached;
    return (await fetchPinFromApi(id)) ?? pinFromInlineData(id) ?? pinFromDom(id, scope) ?? cached ?? null;
  }

  const GRID_ITEM = '[data-grid-item], [data-test-id="pin"], [data-test-id="pinWrapper"], [role="listitem"]';

  function pinIdFromUrl() {
    return pinIdFromHref(location.pathname);
  }

  function linkIds(el) {
    const ids = new Set();
    const own = el.matches?.('a[href*="/pin/"]') ? [el] : [];
    for (const a of [...own, ...el.querySelectorAll('a[href*="/pin/"]')]) {
      const id = pinIdFromHref(a.getAttribute('href'));
      if (id) ids.add(id);
      if (ids.size > 1) break;
    }
    return ids;
  }

  function resolvePin(el) {
    if (!el?.closest) return null;
    const tagged = el.closest('[data-test-pin-id]');
    if (tagged) return { id: tagged.getAttribute('data-test-pin-id'), scope: tagged };

    const item = el.closest(GRID_ITEM);
    if (item) {
      const ids = linkIds(item);
      if (ids.size === 1) return { id: [...ids][0], scope: item };
    }
    // Pin page, click outside the related-pins grid.
    const urlId = pinIdFromUrl();
    if (urlId && !item) return { id: urlId, scope: null };

    for (let n = el; n && n !== document.body; n = n.parentElement) {
      const ids = linkIds(n);
      if (ids.size === 1) return { id: [...ids][0], scope: n };
      if (ids.size > 1) break;
    }
    return urlId ? { id: urlId, scope: null } : null;
  }

  const hasVideoHint = (scope) => !!(scope ?? document).querySelector('video');
  const extensionAlive = window.__pvdAlive;
  const activePins = new Set();
  const activeJobs = new Set();

  async function download(target) {
    if (!target?.id) {
      toast.show(t('noPin'), { tone: 'error' });
      return;
    }
    if (!extensionAlive()) {
      toast.show(t('reload'), { tone: 'error' });
      return;
    }
    if (activePins.has(target.id)) {
      toast.show(t('busy'));
      return;
    }
    activePins.add(target.id);
    const jobId = `${target.id}-${Date.now()}`;
    activeJobs.add(jobId);
    toast.show(t('preparing'), { busy: true });
    try {
      const pin = await getPin(target.id, target.scope);
      if (!pin?.blocks.length) {
        toast.show(t(pin?.external ? 'external' : 'noVideo'), { tone: 'error' });
        return;
      }
      const res = await chrome.runtime.sendMessage({
        type: 'download',
        jobId,
        pin: { id: pin.id, title: pin.title, blocks: pin.blocks },
      });
      if (!res?.ok) throw new Error(res?.error || 'unknown error');
      toast.show(t(res.direct ? 'started' : 'saved', { q: res.quality }), { tone: 'success' });
    } catch (err) {
      const msg = String(err?.message || err);
      if (/context invalidated|Receiving end/i.test(msg)) toast.show(t('reload'), { tone: 'error' });
      else toast.show(t('failed', { e: msg }), { tone: 'error' });
    } finally {
      activePins.delete(target.id);
      activeJobs.delete(jobId);
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'progress' && activeJobs.has(msg.jobId)) {
      if (msg.stage === 'joining') toast.show(t('joining'), { busy: true });
      else toast.show(t('downloading', { p: Math.floor(msg.percent) }), { busy: true, percent: msg.percent });
    } else if (msg?.type === 'trigger') {
      const urlId = pinIdFromUrl();
      const fromContext = msg.source === 'context' && lastContext && Date.now() - lastContext.time < 30_000;
      download(fromContext ? lastContext.target : urlId && { id: urlId, scope: null });
      sendResponse({ ok: true });
    }
  });

  let lastPress = null;
  let lastContext = null;

  function onPress(e) {
    if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target?.closest?.('button, [role="button"], a, [tabindex]');
    if (!el || el.closest('[data-pvd-item]')) return;
    lastPress = { trigger: el, target: resolvePin(el), time: Date.now() };
  }
  document.addEventListener('pointerdown', onPress, true);
  document.addEventListener('keydown', onPress, true);
  document.addEventListener('contextmenu', (e) => {
    lastContext = { target: resolvePin(e.target), time: Date.now() };
  }, true);

  const MENU_SELECTOR = '[role="menu"], [role="listbox"], [data-test-id*="dropdown" i], [data-test-id*="popover" i]';
  const ITEM_SELECTOR = '[role="menuitem"], [role="option"], [data-test-id^="pin-action-dropdown"]';

  function menuItems(menu) {
    let items = [...menu.querySelectorAll(ITEM_SELECTOR)];
    if (items.length < 2) {
      items = [...menu.querySelectorAll('button, a[href], [role="button"]')].filter((b) => b.textContent.trim());
    }
    return items.filter((i) => !i.closest('[data-pvd-item]'));
  }

  function isPinMenu(menu, items, trigger) {
    if (items.some((i) => (i.getAttribute('data-test-id') || '').startsWith('pin-action'))) return true;
    if (items.some((i) => PIN_MENU_WORDS.test(i.textContent))) return true;
    // Icon-only "..." button that opens a popup.
    const iconOnly = !trigger.textContent.trim();
    const popup = trigger.hasAttribute('aria-haspopup') || trigger.hasAttribute('aria-expanded');
    return iconOnly && popup;
  }

  const pending = new WeakSet();

  function considerMenu(menu) {
    if (!lastPress || Date.now() - lastPress.time > 4000) return;
    if (pending.has(menu) || menu.querySelector('[data-pvd-item]') || menu.closest('[data-pvd-item]')) return;
    const { trigger, target } = lastPress;
    if (!target?.id || menu.contains(trigger)) return;
    const items = menuItems(menu);
    if (items.length < 2 || !isPinMenu(menu, items, trigger)) return;
    pending.add(menu);

    const cached = cache.get(target.id);
    if (cached?.blocks.length || hasVideoHint(target.scope)) {
      inject(menu, items, target, trigger);
      return;
    }
    // Unknown pin: look it up while the menu is open.
    getPin(target.id, target.scope).then((pin) => {
      if (pin?.blocks.length && menu.isConnected) inject(menu, menuItems(menu), target, trigger);
    });
  }

  // Outermost wrapper that holds only this item.
  function rowOf(item, menu) {
    let row = item;
    while (row.parentElement && row.parentElement !== menu && row.parentElement.children.length === 1) row = row.parentElement;
    return row;
  }

  function pickTemplate(items) {
    const calm = items.filter((i) => i !== document.activeElement && !i.contains(document.activeElement) && !i.matches(':hover'));
    const pool = calm.length ? calm : items;
    return pool.find((i) => DOWNLOAD_WORDS.test(i.textContent)) ?? pool[0];
  }

  function setLabel(root, label) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) if (walker.currentNode.nodeValue.trim()) texts.push(walker.currentNode);
    if (!texts.length) {
      root.append(label);
      return;
    }
    const main = texts.reduce((a, b) => (b.nodeValue.trim().length > a.nodeValue.trim().length ? b : a));
    main.nodeValue = label;
    for (const n of texts) if (n !== main) n.remove();
  }

  function ensureFocusStyle() {
    if (document.getElementById('pvd-focus-style')) return;
    const style = document.createElement('style');
    style.id = 'pvd-focus-style';
    style.textContent = '[data-pvd-item] [role="menuitem"]:focus-visible, [data-pvd-item][role="menuitem"]:focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }';
    (document.head || document.documentElement).append(style);
  }

  function inject(menu, items, target, trigger) {
    if (!items.length || menu.querySelector('[data-pvd-item]')) return;
    ensureFocusStyle();
    const template = pickTemplate(items);
    const anchorRow = rowOf(items.find((i) => DOWNLOAD_WORDS.test(i.textContent)) ?? items[0], menu);
    const row = rowOf(template, menu).cloneNode(true);

    for (const el of [row, ...row.querySelectorAll('*')]) {
      for (const attr of [...el.attributes]) {
        if (attr.name === 'id' || attr.name === 'href' || attr.name.startsWith('aria-') || attr.name === 'data-test-id') el.removeAttribute(attr.name);
      }
    }
    row.setAttribute('data-pvd-item', '');
    const clickable = row.matches(ITEM_SELECTOR) ? row : row.querySelector(ITEM_SELECTOR) ?? row;
    clickable.setAttribute('role', 'menuitem');
    clickable.setAttribute('tabindex', '0');
    clickable.setAttribute('data-test-id', 'pvd-download-video');
    if (clickable.tagName === 'A') clickable.setAttribute('href', '#');
    setLabel(clickable, t('item'));

    const activate = (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeMenu(menu, trigger);
      download(target);
    };
    // Keep Pinterest's handlers from seeing a click on the cloned item.
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup']) {
      row.addEventListener(type, (e) => e.stopPropagation());
    }
    row.addEventListener('click', activate);
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') activate(e);
    });

    const isDownloadRow = DOWNLOAD_WORDS.test(anchorRow.textContent);
    anchorRow.parentElement.insertBefore(row, isDownloadRow ? anchorRow.nextSibling : anchorRow);
  }

  function closeMenu(menu, trigger) {
    const esc = { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true };
    (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', esc));
    document.dispatchEvent(new KeyboardEvent('keydown', esc));
    setTimeout(() => {
      if (menu.isConnected && trigger?.isConnected && trigger.getAttribute('aria-expanded') === 'true') trigger.click();
    }, 150);
  }

  const observer = new MutationObserver((records) => {
    if (!lastPress || Date.now() - lastPress.time > 4000) return;
    if (!extensionAlive()) {
      observer.disconnect();
      return;
    }
    for (const r of records) {
      for (const node of r.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches(MENU_SELECTOR)) considerMenu(node);
        for (const m of node.querySelectorAll(MENU_SELECTOR)) considerMenu(m);
        // Menu without a known role.
        if (node.querySelectorAll(ITEM_SELECTOR).length >= 2) considerMenu(node.closest(MENU_SELECTOR) ?? node);
      }
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  // Top-layer popover so the notice stays above Pinterest's own modals.
  const toast = (() => {
    let root;
    let hideTimer;
    let lastAnnounced = '';
    function mount() {
      if (root?.host.isConnected) return;
      const host = document.createElement('div');
      host.setAttribute('data-pvd-toast', '');
      root = host.attachShadow({ mode: 'open' });
      root.innerHTML = `
        <style>
          :host {
            --pvd-surface: #111111;
            --pvd-text: #ffffff;
            --pvd-track: #3d3d3d;
            --pvd-accent: #ffffff;
            --pvd-error: #ffb4ab;
            --pvd-shadow: 0 6px 24px rgba(0, 0, 0, 0.24);
            all: initial;
          }
          @media (prefers-color-scheme: dark) {
            :host {
              --pvd-surface: #efefef;
              --pvd-text: #111111;
              --pvd-track: #c8c8c8;
              --pvd-accent: #111111;
              --pvd-error: #9f1d12;
            }
          }
          .toast {
            position: fixed;
            inset: auto auto calc(24px + env(safe-area-inset-bottom, 0px)) 50%;
            margin: 0;
            border: 0;
            box-sizing: border-box;
            min-width: min(320px, calc(100vw - 32px));
            max-width: min(480px, calc(100vw - 32px));
            padding: 14px 20px;
            border-radius: 16px;
            background: var(--pvd-surface);
            color: var(--pvd-text);
            box-shadow: var(--pvd-shadow);
            font: 400 16px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
            opacity: 0;
            transform: translate(-50%, 8px);
            transition: opacity 200ms ease-out, transform 200ms ease-out;
          }
          .toast.show { opacity: 1; transform: translate(-50%, 0); }
          .toast.error .label { color: var(--pvd-error); }
          .track { height: 3px; margin-top: 10px; border-radius: 2px; background: var(--pvd-track); overflow: hidden; }
          .track[hidden] { display: none; }
          .bar { height: 100%; width: 0; background: var(--pvd-accent); transition: width 150ms linear; }
          .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
          @media (prefers-reduced-motion: reduce) {
            .toast, .bar { transition: none; }
          }
        </style>
        <div class="toast" popover="manual" role="region" aria-label="Video download">
          <div class="label"></div>
          <div class="track" hidden><div class="bar"></div></div>
        </div>
        <div class="sr" aria-live="polite"></div>`;
      (document.body || document.documentElement).append(host);
    }

    // Percent updates are visual only; screen readers hear each new step once.
    function announce(text) {
      if (text === lastAnnounced) return;
      lastAnnounced = text;
      if (typeof document.ariaNotify === 'function') document.ariaNotify(text);
      else root.querySelector('.sr').textContent = text;
    }

    function show(text, { tone = 'info', busy = false, percent = null } = {}) {
      mount();
      const box = root.querySelector('.toast');
      root.querySelector('.label').textContent = text;
      box.classList.toggle('error', tone === 'error');
      root.querySelector('.track').hidden = !busy;
      root.querySelector('.bar').style.width = percent === null ? '0%' : `${Math.min(100, Math.max(0, percent))}%`;
      if (percent === null) announce(text);
      if (!box.matches(':popover-open')) box.showPopover();
      requestAnimationFrame(() => box.classList.add('show'));
      clearTimeout(hideTimer);
      if (busy) return;
      hideTimer = setTimeout(() => {
        box.classList.remove('show');
        hideTimer = setTimeout(() => box.hidePopover(), 250);
      }, tone === 'error' ? 6000 : 3500);
    }
    return { show };
  })();
})();
