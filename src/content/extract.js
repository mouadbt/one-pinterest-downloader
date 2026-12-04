// Finds the video formats and full-size images of each pin in any Pinterest JSON (REST, Relay, inline data).
(() => {
  if (globalThis.__osdPinterest) return;

  const VIDEO_URL = /^https:\/\/[a-z0-9.-]*pinimg\.com\/.+\.(m3u8|mp4)(\?|$)/i;
  const IMAGE_URL = /^https:\/\/[a-z0-9.-]*pinimg\.com\/.+\.(jpe?g|png|gif|webp)(\?|$)/i;
  const PIN_HINTS = ['images', 'videos', 'story_pin_data', 'storyPinData', 'pinner', 'board', 'grid_title', 'gridTitle'];

  function decodeRelayId(id) {
    // Relay ids look like base64("Pin:123456").
    if (!/^[A-Za-z0-9+/=]{8,}$/.test(id)) return null;
    try {
      const text = atob(id);
      return text.startsWith('Pin:') ? text.slice(4) : null;
    } catch {
      return null;
    }
  }

  function pinIdOf(o) {
    if (typeof o.entityId === 'string' && o.entityId) return o.entityId;
    if (typeof o.id === 'number') return String(o.id);
    if (typeof o.id !== 'string' || !o.id) return null;
    return decodeRelayId(o.id) ?? o.id;
  }

  function isPinLike(o) {
    if (o.__typename === 'Pin' || o.type === 'pin') return true;
    if (typeof o.entityId !== 'string' && typeof o.id !== 'string' && typeof o.id !== 'number') return false;
    return PIN_HINTS.some((k) => k in o);
  }

  function readFormats(list) {
    if (!list || typeof list !== 'object') return [];
    const out = [];
    for (const [key, f] of Object.entries(list)) {
      if (f && typeof f.url === 'string' && VIDEO_URL.test(f.url)) {
        out.push({ key, url: f.url, width: Number(f.width) || 0, height: Number(f.height) || 0, duration: Number(f.duration) || 0 });
      }
    }
    return out;
  }

  // Full-size image: REST uses images.orig, Relay uses imageSpec_orig.
  function originalImage(o) {
    const url = o?.images?.orig?.url ?? o?.imageSpec_orig?.url;
    return typeof url === 'string' && IMAGE_URL.test(url) ? url : null;
  }

  function carouselImages(o) {
    const slots = o?.carousel_data?.carousel_slots ?? o?.carouselData?.carouselSlots;
    return Array.isArray(slots) ? slots.map(originalImage).filter(Boolean) : [];
  }

  const blockKey = (formats) => formats.map((f) => f.url.split('?')[0]).sort().join('|');

  function titleOf(o) {
    for (const k of ['title', 'grid_title', 'gridTitle', 'closeup_unified_title', 'seo_title']) {
      if (typeof o[k] === 'string' && o[k].trim()) return o[k].trim();
    }
    return '';
  }

  // Returns [{ id, title, blocks: [[format]], images: [url], external }].
  function collect(root) {
    const pins = new Map();
    const record = (pin) => {
      const id = pinIdOf(pin);
      if (!id) return null;
      let rec = pins.get(id);
      if (!rec) {
        rec = { id, title: '', blocks: [], images: [], keys: new Set(), external: false };
        pins.set(id, rec);
      }
      if (!rec.title) rec.title = titleOf(pin);
      if (pin.embed && typeof pin.embed === 'object' && pin.embed.src) rec.external = true;
      const carousel = carouselImages(pin);
      const own = originalImage(pin);
      for (const url of carousel.length ? carousel : own ? [own] : []) {
        if (!rec.images.includes(url)) rec.images.push(url);
      }
      return rec;
    };

    // Depth-first, children pushed in reverse to keep document order.
    const stack = [[root, null]];
    let guard = 0;
    while (stack.length && guard++ < 2_000_000) {
      const [node, pin] = stack.pop();
      if (!node || typeof node !== 'object') continue;
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push([node[i], pin]);
        continue;
      }
      const here = isPinLike(node) ? node : pin;
      if (here === node) record(node);
      const list = node.video_list ?? node.videoList;
      if (here && list) {
        const formats = readFormats(list);
        const rec = record(here);
        if (rec && formats.length) {
          const key = blockKey(formats);
          if (!rec.keys.has(key)) {
            rec.keys.add(key);
            rec.blocks.push(formats);
          }
        }
      }
      const values = Object.values(node);
      for (let i = values.length - 1; i >= 0; i--) {
        if (values[i] && typeof values[i] === 'object') stack.push([values[i], here]);
      }
    }
    return [...pins.values()]
      .filter((p) => p.blocks.length || p.images.length || p.external)
      .map(({ keys, ...rest }) => rest);
  }

  const PIN_PATH = /\/pin\/([A-Za-z0-9_-]+)/;
  function pinIdFromHref(href) {
    if (!href) return null;
    const m = PIN_PATH.exec(href);
    return m ? m[1] : null;
  }

  globalThis.__osdPinterest = Object.freeze({ collect, pinIdFromHref, VIDEO_URL });
})();
