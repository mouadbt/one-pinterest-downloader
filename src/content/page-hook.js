// Page world: copies Pinterest's JSON responses that hold video formats to the
// content script. Responses are read, never changed.
(() => {
  if (window.__pvdHooked) return;
  window.__pvdHooked = true;

  const MARKERS = ['video_list', 'videoList'];

  function forward(text) {
    if (typeof text !== 'string' || !MARKERS.some((m) => text.includes(m))) return;
    window.postMessage({ __pvd: 'json', text }, location.origin);
  }

  const sameOrigin = (url) => {
    try {
      return new URL(url, location.href).origin === location.origin;
    } catch {
      return false;
    }
  };

  const nativeFetch = window.fetch;
  window.fetch = function fetch(input, init) {
    const promise = nativeFetch.call(this, input, init);
    const url = typeof input === 'string' ? input : input?.url ?? String(input);
    if (sameOrigin(url)) {
      promise.then((res) => {
        const type = res.headers.get('content-type') || '';
        if (res.ok && type.includes('json')) res.clone().text().then(forward, () => {});
      }, () => {});
    }
    return promise;
  };

  const nativeOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function open(method, url, ...rest) {
    if (sameOrigin(url)) {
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
