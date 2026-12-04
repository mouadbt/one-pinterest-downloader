// Picks the best source, fetches it and joins video + audio. Runs in an
// offscreen page because service workers can't create blob URLs.

import { muxFragmented, looksLikeMp4, Mp4Error } from './lib/mp4.js';
import { parseMaster, parseMedia, rankVariants, pickAudio, isMasterPlaylist, HlsError } from './lib/hls.js';

// Pinterest and X file servers only.
const ALLOWED_HOST = /((^|\.)pinimg\.com|^video\.twimg\.com)$/i;
const CONCURRENCY = 6;
const RETRIES = 3;

function checkUrl(raw) {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || !ALLOWED_HOST.test(url.hostname)) throw new Error('Blocked an unknown address');
  return url.href;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function request(url, { start, end, onBytes } = {}) {
  const headers = {};
  if (start !== undefined) headers.Range = `bytes=${start}-${end - 1}`;
  let lastError;
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    if (attempt) await sleep(500 * 3 ** (attempt - 1));
    try {
      const res = await fetch(checkUrl(url), { headers, credentials: 'omit', cache: 'no-store' });
      if (res.status === 404 || res.status === 403 || res.status === 410) {
        throw Object.assign(new Error(`Server answered ${res.status}`), { fatal: true });
      }
      if (!res.ok) throw new Error(`Server answered ${res.status}`);
      if (!onBytes || !res.body) return new Uint8Array(await res.arrayBuffer());

      const reader = res.body.getReader();
      const chunks = [];
      let received = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.length;
        onBytes(value.length);
      }
      const out = new Uint8Array(received);
      let o = 0;
      for (const c of chunks) { out.set(c, o); o += c.length; }
      // A server that ignored the Range header sends the whole file.
      if (start !== undefined && res.status === 200 && out.length > end - start) return out.subarray(start, end);
      return out;
    } catch (err) {
      lastError = err;
      if (err.fatal) break;
    }
  }
  throw lastError;
}

async function text(url) {
  return new TextDecoder().decode(await request(url));
}

const isHls = (url) => /\.m3u8(\?|$)/i.test(url);
const isMp4 = (url) => /\.mp4(\?|$)/i.test(url);

// Every source, biggest picture first. MP4 wins ties (no joining needed).
async function candidates(formats) {
  const list = [];
  for (const f of formats) {
    if (isMp4(f.url)) list.push({ kind: 'mp4', url: f.url, width: f.width, height: f.height, bandwidth: f.bitrate || 0 });
  }
  const masters = [...new Set(formats.filter((f) => isHls(f.url)).map((f) => f.url))];
  await Promise.all(masters.map(async (url) => {
    try {
      const body = await text(url);
      if (isMasterPlaylist(body)) {
        const master = parseMaster(body, url);
        for (const v of rankVariants(master.variants)) {
          list.push({ kind: 'hls', master, variant: v, width: v.width, height: v.height, bandwidth: v.bandwidth });
        }
      } else {
        const f = formats.find((x) => x.url === url);
        list.push({ kind: 'hls', master: null, variant: { url, width: f.width, height: f.height }, width: f.width, height: f.height, bandwidth: 0 });
      }
    } catch {
    }
  }));
  const pixels = (c) => c.width * c.height;
  return list.sort((a, b) => pixels(b) - pixels(a) || (b.kind === 'mp4') - (a.kind === 'mp4') || b.bandwidth - a.bandwidth);
}

const qualityLabel = (c) => (c.width && c.height ? `${c.width}×${c.height}` : 'best available');

async function fetchRendition(playlistUrl, progress) {
  const media = parseMedia(await text(playlistUrl), playlistUrl);
  progress.expect(media.requests);
  const parts = new Array(media.requests.length);
  let next = 0;
  const worker = async () => {
    while (next < media.requests.length) {
      const i = next++;
      const r = media.requests[i];
      parts[i] = await request(r.url, { start: r.start, end: r.end, onBytes: progress.add });
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, parts.length) }, worker));
  const size = parts.reduce((s, p) => s + p.length, 0);
  const bytes = new Uint8Array(size);
  let o = 0;
  for (const p of parts) { bytes.set(p, o); o += p.length; }
  return { bytes, container: media.container };
}

async function buildFromHls(c, progress) {
  const audioTrack = c.master ? pickAudio(c.master, c.variant) : null;
  const [video, audio] = await Promise.all([
    fetchRendition(c.variant.url, progress),
    audioTrack ? fetchRendition(audioTrack.url, progress) : null,
  ]);
  progress.stage('joining');

  if (video.container === 'ts') {
    // Classic MPEG-TS segments already carry audio and video together.
    if (audio) throw new HlsError('Unsupported stream layout');
    return { blob: new Blob([video.bytes], { type: 'video/mp2t' }), ext: 'ts' };
  }
  const inputs = [video.bytes];
  if (audio) {
    if (!looksLikeMp4(audio.bytes)) throw new Mp4Error('Unexpected audio format');
    inputs.push(audio.bytes);
  }
  const { parts } = muxFragmented(inputs);
  return { blob: new Blob(parts, { type: 'video/mp4' }), ext: 'mp4' };
}

async function mp4Reachable(url) {
  try {
    await request(url, { start: 0, end: 2 });
    return true;
  } catch {
    return false;
  }
}

function makeProgress(jobId, tabId, blockIndex, blockCount) {
  let expected = 0;
  let received = 0;
  let unknown = false;
  let last = 0;
  const send = (stage, percent) => chrome.runtime.sendMessage({ target: 'background', type: 'progress', jobId, tabId, stage, percent }).catch(() => {});
  return {
    expect(requests) {
      for (const r of requests) {
        if (r.start === undefined) unknown = true;
        else expected += r.end - r.start;
      }
    },
    add: (n) => {
      received += n;
      const now = Date.now();
      if (now - last < 200) return;
      last = now;
      const within = unknown || !expected ? 0 : Math.min(0.99, received / expected);
      send('downloading', ((blockIndex + within) / blockCount) * 100);
    },
    stage: (name) => send(name, ((blockIndex + 1) / blockCount) * 100),
  };
}

async function prepare({ jobId, tabId, blocks }) {
  const files = [];
  for (const [i, formats] of blocks.entries()) {
    const list = await candidates(formats);
    if (!list.length) throw new Error('No playable source found');
    let lastError = null;
    let file = null;
    for (const c of list) {
      try {
        if (c.kind === 'mp4') {
          if (await mp4Reachable(c.url)) file = { kind: 'direct', url: c.url, ext: 'mp4', quality: qualityLabel(c) };
        } else {
          const { blob, ext } = await buildFromHls(c, makeProgress(jobId, tabId, i, blocks.length));
          file = { kind: 'blob', url: URL.createObjectURL(blob), ext, quality: qualityLabel(c) };
        }
      } catch (err) {
        lastError = err;
      }
      if (file) break;
    }
    if (!file) throw lastError ?? new Error('No source could be downloaded');
    files.push(file);
  }
  return { files };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen') return;
  if (msg.type === 'prepare') {
    prepare(msg).then(
      (res) => sendResponse({ ok: true, ...res }),
      (err) => sendResponse({ ok: false, error: String(err?.message || err) }),
    );
    return true;
  }
  if (msg.type === 'revoke') {
    URL.revokeObjectURL(msg.url);
  }
});
