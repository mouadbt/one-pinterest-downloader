// Page world: copies the site's JSON responses that hold video data to the
// content script. Responses are read, never changed.
(() => {
  if (window.__osdHooked) return;
  window.__osdHooked = true;

  const onX = /(^|\.)(x|twitter)\.com$/.test(location.hostname);
  const MARKERS = onX ? ['video_info'] : ['video_list', 'videoList'];
  // X loads posts from api.x.com, Pinterest from its own origin.
  const API_HOSTS = onX ? new Set([location.hostname, 'api.x.com', 'api.twitter.com']) : new Set([location.hostname]);

  function forward(text) {
    if (typeof text !== 'string' || !MARKERS.some((m) => text.includes(m))) return;
    window.postMessage({ __osd: 'json', text }, location.origin);
  }

  const watched = (url) => {
    try {
      const u = new URL(url, location.href);
      return u.protocol === 'https:' && API_HOSTS.has(u.hostname);
    } catch {
      return false;
    }
  };

  const nativeFetch = window.fetch;
  window.fetch = function fetch(input, init) {
    const promise = nativeFetch.call(this, input, init);
    const url = typeof input === 'string' ? input : input?.url ?? String(input);
    if (watched(url)) {
      promise.then((res) => {
        const type = res.headers.get('content-type') || '';
        if (res.ok && type.includes('json')) res.clone().text().then(forward, () => {});
      }, () => {});
    }
    return promise;
  };

  const nativeOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function open(method, url, ...rest) {
    if (watched(url)) {
      this.addEventListener('load', () => {
        try {
          if (this.responseType === '' || this.responseType === 'text') forward(this.responseText);
          else if (this.responseType === 'json' && this.response) forward(JSON.stringify(this.response));
        } catch {
          // ignore
        }
      });
    }
    return nativeOpen.call(this, method, url, ...rest);
  };
})();
