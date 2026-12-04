// Finds the video files of each X post in any X JSON (API responses, inline page data, embed API).
(() => {
  if (globalThis.__osdX) return;

  const FILE_URL = /^https:\/\/video\.twimg\.com\/.+\.(mp4|m3u8)(\?|$)/i;
  const POST_MEDIA = /\/status\/(\d+)\/(?:video|photo)\/(\d+)/;

  // The JSON and the <video poster> share the image file name, e.g. HYpLat7WgAAOgtC.
  function mediaKey(url) {
    if (typeof url !== 'string' || !url) return null;
    try {
      return new URL(url, location.href).pathname.split('/').pop().replace(/\.[a-z0-9]+$/i, '') || null;
    } catch {
      return null;
    }
  }

  function postOf(o) {
    const id = o.rest_id ?? o.id_str;
    const text = o.legacy?.full_text ?? o.details?.full_text ?? o.full_text ?? o.text;
    if (typeof id !== 'string' || !/^\d+$/.test(id) || typeof text !== 'string') return null;
    const user = o.core?.user_results?.result ?? o.user;
    const handle = user?.core?.screen_name ?? user?.legacy?.screen_name ?? user?.screen_name ?? '';
    return { id, handle, text: text.replace(/https:\/\/t\.co\/\w+/g, '').replace(/\s+/g, ' ').trim() };
  }

  function formatsOf(media) {
    const out = [];
    const w = Number(media.original_info?.width) || 0;
    const h = Number(media.original_info?.height) || 0;
    for (const v of media.video_info.variants) {
      if (!v || typeof v.url !== 'string' || !FILE_URL.test(v.url)) continue;
      const size = /\/(\d+)x(\d+)\//.exec(v.url);
      const mp4 = /\.mp4(\?|$)/i.test(v.url);
      out.push({
        key: mp4 ? `mp4-${v.bitrate || 0}` : 'hls',
        url: v.url,
        // GIFs have one file with no size in its address.
        width: size ? Number(size[1]) : mp4 ? w : 0,
        height: size ? Number(size[2]) : mp4 ? h : 0,
        bitrate: Number(v.bitrate) || 0,
      });
    }
    return out;
  }

  // Returns [{ key, postId, index, handle, text, formats }].
  function collect(root) {
    const found = [];
    const stack = [[root, null]];
    let guard = 0;
    while (stack.length && guard++ < 2_000_000) {
      const [node, parentPost] = stack.pop();
      if (!node || typeof node !== 'object') continue;
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push([node[i], parentPost]);
        continue;
      }
      const post = postOf(node) ?? parentPost;
      if (Array.isArray(node.video_info?.variants)) {
        const formats = formatsOf(node);
        const link = POST_MEDIA.exec(node.expanded_url || '');
        if (formats.length) {
          found.push({
            key: mediaKey(node.media_url_https),
            postId: link?.[1] ?? post?.id ?? null,
            index: link ? Number(link[2]) : 1,
            handle: post?.handle ?? '',
            text: post?.text ?? '',
            formats,
          });
        }
        continue;
      }
      const values = Object.values(node);
      for (let i = values.length - 1; i >= 0; i--) {
        if (values[i] && typeof values[i] === 'object') stack.push([values[i], post]);
      }
    }
    return found;
  }

  // Plain JSON, JSON kept in JS strings (inline page data), or one JSON per line.
  function parseAll(text) {
    try {
      return [JSON.parse(text)];
    } catch {
      // Not plain JSON.
    }
    const out = [];
    for (const m of text.matchAll(/"(?:[^"\\]|\\.)*"/g)) {
      if (!m[0].includes('video_info')) continue;
      try {
        out.push(JSON.parse(JSON.parse(m[0])));
      } catch {
        // Not JSON inside.
      }
    }
    if (out.length) return out;
    for (const line of text.split('\n')) {
      if (!line.includes('video_info')) continue;
      try {
        out.push(JSON.parse(line));
      } catch {
        // ignore
      }
    }
    return out;
  }

  const postIdFromHref = (href) => /\/status\/(\d+)/.exec(href || '')?.[1] ?? null;

  globalThis.__osdX = Object.freeze({ collect, parseAll, mediaKey, postIdFromHref });
})();
