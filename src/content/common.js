// Shared by the Pinterest and X scripts: strings, the progress notice and the download call.
(() => {
  // After an update, the old copy stays in open tabs with a dead connection.
  if (globalThis.__osd?.alive()) return;

  const alive = () => {
    try {
      return !!chrome.runtime?.id;
    } catch {
      return false;
    }
  };

  const STRINGS = {
    en: {
      download: 'Download',
      preparing: 'Preparing video…',
      downloading: 'Downloading video… {p}%',
      joining: 'Saving video…',
      started: 'Download started ({q})',
      saved: 'Video saved ({q})',
      image: 'Image download started',
      busy: 'This is already downloading',
      noTarget: 'Open a pin or a post with a video first',
      noMedia: 'Nothing to download was found here',
      external: 'This video is hosted on another site and can’t be downloaded here',
      failed: 'Couldn’t download: {e}',
      reload: 'The extension was updated. Reload the page to download.',
    },
    fr: {
      download: 'Télécharger',
      preparing: 'Préparation de la vidéo…',
      downloading: 'Téléchargement de la vidéo… {p} %',
      joining: 'Enregistrement de la vidéo…',
      started: 'Téléchargement lancé ({q})',
      saved: 'Vidéo enregistrée ({q})',
      image: 'Téléchargement de l’image lancé',
      busy: 'Le téléchargement est déjà en cours',
      noTarget: 'Ouvrez d’abord une épingle ou un post avec une vidéo',
      noMedia: 'Rien à télécharger ici',
      external: 'Cette vidéo est hébergée sur un autre site et ne peut pas être téléchargée ici',
      failed: 'Téléchargement impossible : {e}',
      reload: 'L’extension a été mise à jour. Rechargez la page pour télécharger.',
    },
    es: { download: 'Descargar', preparing: 'Preparando video…', downloading: 'Descargando video… {p} %', joining: 'Guardando video…', started: 'Descarga iniciada ({q})', saved: 'Video guardado ({q})', image: 'Descarga de la imagen iniciada', busy: 'Ya se está descargando', noTarget: 'Abre primero un pin o un post con video', noMedia: 'No hay nada que descargar aquí', external: 'Este video está alojado en otro sitio y no se puede descargar aquí', failed: 'No se pudo descargar: {e}', reload: 'La extensión se actualizó. Recarga la página para descargar.' },
    de: { download: 'Herunterladen', preparing: 'Video wird vorbereitet…', downloading: 'Video wird heruntergeladen… {p} %', joining: 'Video wird gespeichert…', started: 'Download gestartet ({q})', saved: 'Video gespeichert ({q})', image: 'Bild-Download gestartet', busy: 'Wird bereits heruntergeladen', noTarget: 'Öffne zuerst einen Pin oder einen Post mit Video', noMedia: 'Hier gibt es nichts zum Herunterladen', external: 'Dieses Video liegt auf einer anderen Website und kann hier nicht heruntergeladen werden', failed: 'Download fehlgeschlagen: {e}', reload: 'Die Erweiterung wurde aktualisiert. Lade die Seite neu, um herunterzuladen.' },
    it: { download: 'Scarica', preparing: 'Preparazione del video…', downloading: 'Download del video… {p}%', joining: 'Salvataggio del video…', started: 'Download avviato ({q})', saved: 'Video salvato ({q})', image: 'Download dell’immagine avviato', busy: 'Download già in corso', noTarget: 'Apri prima un pin o un post con un video', noMedia: 'Niente da scaricare qui', external: 'Questo video è ospitato su un altro sito e non può essere scaricato qui', failed: 'Impossibile scaricare: {e}', reload: 'L’estensione è stata aggiornata. Ricarica la pagina per scaricare.' },
    pt: { download: 'Baixar', preparing: 'Preparando vídeo…', downloading: 'Baixando vídeo… {p}%', joining: 'Salvando vídeo…', started: 'Download iniciado ({q})', saved: 'Vídeo salvo ({q})', image: 'Download da imagem iniciado', busy: 'Já está sendo baixado', noTarget: 'Abra primeiro um pin ou um post com vídeo', noMedia: 'Nada para baixar aqui', external: 'Este vídeo está hospedado em outro site e não pode ser baixado aqui', failed: 'Não foi possível baixar: {e}', reload: 'A extensão foi atualizada. Recarregue a página para baixar.' },
  };
  const lang = (document.documentElement.lang || navigator.language || 'en').slice(0, 2).toLowerCase();
  const S = STRINGS[lang] ?? STRINGS.en;
  const t = (key, vars = {}) => (S[key] ?? STRINGS.en[key]).replace(/\{(\w)\}/g, (_, k) => vars[k] ?? '');

  // Each site passes its own look so the notice matches it.
  const THEMES = {
    pinterest: `
      --osd-surface: #111111; --osd-text: #ffffff; --osd-track: #3d3d3d; --osd-accent: #ffffff; --osd-error: #ffb4ab;
      --osd-radius: 16px; --osd-font: 400 16px/1.4 "Pin Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;`,
    pinterestDark: `
      --osd-surface: #efefef; --osd-text: #111111; --osd-track: #c8c8c8; --osd-accent: #111111; --osd-error: #9f1d12;`,
    x: `
      --osd-surface: #1d9bf0; --osd-text: #ffffff; --osd-track: rgba(255, 255, 255, 0.35); --osd-accent: #ffffff; --osd-error: #ffffff;
      --osd-radius: 4px; --osd-font: 400 15px/20px TwitterChirp, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;`,
    xError: `--osd-surface: #f4212e;`,
  };

  // Top-layer popover so the notice stays above the site's own dialogs.
  function createToast(site) {
    let root;
    let hideTimer;
    let lastAnnounced = '';
    const dark = site === 'pinterest' ? `@media (prefers-color-scheme: dark) { :host { ${THEMES.pinterestDark} } }` : '';
    function mount() {
      if (root?.host.isConnected) return;
      const host = document.createElement('div');
      host.setAttribute('data-osd-toast', '');
      root = host.attachShadow({ mode: 'open' });
      root.innerHTML = `
        <style>
          :host { all: initial; ${THEMES[site]} }
          ${dark}
          .toast {
            position: fixed;
            inset: auto auto calc(24px + env(safe-area-inset-bottom, 0px)) 50%;
            margin: 0;
            border: 0;
            box-sizing: border-box;
            min-width: min(320px, calc(100vw - 32px));
            max-width: min(480px, calc(100vw - 32px));
            padding: 12px 16px;
            border-radius: var(--osd-radius);
            background: var(--osd-surface);
            color: var(--osd-text);
            box-shadow: 0 6px 24px rgba(0, 0, 0, 0.24);
            font: var(--osd-font);
            opacity: 0;
            transform: translate(-50%, 8px);
            transition: opacity 200ms ease-out, transform 200ms ease-out;
          }
          .toast.show { opacity: 1; transform: translate(-50%, 0); }
          .toast.error .label { color: var(--osd-error); }
          :host([data-site="x"]) .toast.error { ${THEMES.xError} }
          .track { height: 3px; margin-top: 10px; border-radius: 2px; background: var(--osd-track); overflow: hidden; }
          .track[hidden] { display: none; }
          .bar { height: 100%; width: 0; background: var(--osd-accent); transition: width 150ms linear; }
          .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
          @media (prefers-reduced-motion: reduce) {
            .toast, .bar { transition: none; }
          }
        </style>
        <div class="toast" popover="manual" role="region" aria-label="Download">
          <div class="label"></div>
          <div class="track" hidden><div class="bar"></div></div>
        </div>
        <div class="sr" aria-live="polite"></div>`;
      host.setAttribute('data-site', site);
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
  }

  // Runs one download. `resolve` returns { item } or { error: stringKey }.
  function createDownloader(site) {
    const toast = createToast(site);
    const activeKeys = new Set();
    const activeJobs = new Set();

    chrome.runtime.onMessage.addListener((msg) => {
      if (msg?.type !== 'progress' || !activeJobs.has(msg.jobId)) return;
      if (msg.stage === 'joining') toast.show(t('joining'), { busy: true });
      else toast.show(t('downloading', { p: Math.floor(msg.percent) }), { busy: true, percent: msg.percent });
    });

    async function run(key, resolve) {
      if (!key) {
        toast.show(t('noTarget'), { tone: 'error' });
        return;
      }
      if (!alive()) {
        toast.show(t('reload'), { tone: 'error' });
        return;
      }
      if (activeKeys.has(key)) {
        toast.show(t('busy'));
        return;
      }
      activeKeys.add(key);
      const jobId = `${site}-${key}-${Date.now()}`;
      activeJobs.add(jobId);
      toast.show(t('preparing'), { busy: true });
      try {
        const { item, error } = await resolve();
        if (!item) {
          toast.show(t(error || 'noMedia'), { tone: 'error' });
          return;
        }
        const res = await chrome.runtime.sendMessage({ type: 'download', jobId, item: { ...item, site } });
        if (!res?.ok) throw new Error(res?.error || 'unknown error');
        if (res.image) toast.show(t('image'), { tone: 'success' });
        else toast.show(t(res.direct ? 'started' : 'saved', { q: res.quality }), { tone: 'success' });
      } catch (err) {
        const msg = String(err?.message || err);
        if (/context invalidated|Receiving end/i.test(msg)) toast.show(t('reload'), { tone: 'error' });
        else toast.show(t('failed', { e: msg }), { tone: 'error' });
      } finally {
        activeKeys.delete(key);
        activeJobs.delete(jobId);
      }
    }
    return { run, toast };
  }

  // Keeps the site's own handlers from reacting to our button.
  function isolate(el, activate) {
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'dblclick']) {
      el.addEventListener(type, (e) => e.stopPropagation());
    }
    el.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      activate();
    });
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      e.stopPropagation();
      activate();
    });
  }

  // Deepest element that holds both nodes.
  function commonParent(a, b) {
    for (let n = a.parentElement; n; n = n.parentElement) if (n.contains(b)) return n;
    return null;
  }

  // The child of `parent` that holds `node`.
  function childOf(parent, node) {
    let n = node;
    while (n && n.parentElement !== parent) n = n.parentElement;
    return n;
  }

  // Copy of a site button with no ids, labels or test ids left over.
  function cleanClone(el) {
    const copy = el.cloneNode(true);
    for (const node of [copy, ...copy.querySelectorAll('*')]) {
      for (const attr of [...node.attributes]) {
        const n = attr.name;
        if (n === 'id' || n === 'href' || n === 'title' || n === 'inert' || n.startsWith('aria-') || n.startsWith('data-')) node.removeAttribute(n);
      }
    }
    return copy;
  }

  // Calls `fn` once per frame while the page keeps changing.
  function watch(fn) {
    let queued = false;
    const observer = new MutationObserver(() => {
      if (queued) return;
      if (!alive()) {
        observer.disconnect();
        return;
      }
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        fn();
      });
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    fn();
  }

  globalThis.__osd = Object.freeze({ alive, t, createDownloader, isolate, commonParent, childOf, cleanClone, watch });
})();
