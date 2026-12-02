// Small HLS reader for Pinterest's VOD playlists.

export class HlsError extends Error {}

function parseAttributes(text) {
  const attrs = {};
  const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
  let m;
  while ((m = re.exec(text))) attrs[m[1]] = m[2].startsWith('"') ? m[2].slice(1, -1) : m[2];
  return attrs;
}

function parseByteRange(value, prevEnd) {
  const [len, start] = value.split('@');
  const length = Number(len);
  const offset = start === undefined ? prevEnd : Number(start);
  if (!Number.isFinite(length) || !Number.isFinite(offset)) throw new HlsError('Bad byte range');
  return { start: offset, end: offset + length };
}

const lines = (text) => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

export function isMasterPlaylist(text) {
  return text.includes('#EXT-X-STREAM-INF');
}

export function parseMaster(text, baseUrl) {
  if (!text.startsWith('#EXTM3U')) throw new HlsError('Not an HLS playlist');
  const variants = [];
  const audio = new Map();
  const all = lines(text);
  for (let i = 0; i < all.length; i++) {
    const line = all[i];
    if (line.startsWith('#EXT-X-MEDIA:')) {
      const a = parseAttributes(line.slice(13));
      if (a.TYPE === 'AUDIO' && a.URI) {
        const list = audio.get(a['GROUP-ID']) ?? [];
        list.push({ url: new URL(a.URI, baseUrl).href, isDefault: a.DEFAULT === 'YES', channels: Number(a.CHANNELS) || 0 });
        audio.set(a['GROUP-ID'], list);
      }
    } else if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const a = parseAttributes(line.slice(18));
      const uri = all.slice(i + 1).find((l) => !l.startsWith('#'));
      if (!uri) continue;
      const [width, height] = (a.RESOLUTION || '0x0').split('x').map(Number);
      variants.push({
        url: new URL(uri, baseUrl).href,
        width: width || 0,
        height: height || 0,
        bandwidth: Number(a.BANDWIDTH) || 0,
        codecs: a.CODECS || '',
        audioGroup: a.AUDIO || null,
      });
    }
  }
  return { variants, audio };
}

// Biggest picture first; H.264 wins ties, then bitrate.
export function rankVariants(variants) {
  const isAvc = (v) => /avc1|avc3/.test(v.codecs) || !v.codecs;
  return [...variants].sort(
    (a, b) => b.width * b.height - a.width * a.height || isAvc(b) - isAvc(a) || b.bandwidth - a.bandwidth,
  );
}

export function pickAudio(master, variant) {
  const group = variant.audioGroup && master.audio.get(variant.audioGroup);
  if (!group?.length) return null;
  return [...group].sort((a, b) => b.isDefault - a.isDefault || b.channels - a.channels)[0];
}

// Media playlist to byte requests: [{ url, start?, end? }], end exclusive.
export function parseMedia(text, baseUrl) {
  if (!text.startsWith('#EXTM3U')) throw new HlsError('Not an HLS playlist');
  const pieces = [];
  let pendingRange = null;
  let prevEnd = 0;
  let hasMap = false;
  let duration = 0;
  for (const line of lines(text)) {
    if (line.startsWith('#EXT-X-KEY:')) {
      const a = parseAttributes(line.slice(11));
      if (a.METHOD && a.METHOD !== 'NONE') throw new HlsError('This video is encrypted');
    } else if (line.startsWith('#EXT-X-MAP:')) {
      const a = parseAttributes(line.slice(11));
      const piece = { url: new URL(a.URI, baseUrl).href };
      if (a.BYTERANGE) Object.assign(piece, parseByteRange(a.BYTERANGE, 0));
      pieces.push(piece);
      hasMap = true;
    } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
      pendingRange = line.slice(17);
    } else if (line.startsWith('#EXTINF:')) {
      duration += parseFloat(line.slice(8)) || 0;
    } else if (!line.startsWith('#')) {
      const url = new URL(line, baseUrl).href;
      const piece = { url };
      if (pendingRange) {
        Object.assign(piece, parseByteRange(pendingRange, prevEnd));
        prevEnd = piece.end;
      }
      pieces.push(piece);
      pendingRange = null;
    }
  }
  if (!pieces.length) throw new HlsError('Empty playlist');

  // One file split in byte ranges: fetch it in one request (gaps are sidx/free boxes).
  const sameFile = pieces.every((p) => p.url === pieces[0].url);
  const ranged = pieces.every((p) => p.start !== undefined);
  let requests;
  if (sameFile && ranged) {
    const start = Math.min(...pieces.map((p) => p.start));
    const end = Math.max(...pieces.map((p) => p.end));
    requests = [{ url: pieces[0].url, start, end }];
  } else if (sameFile && pieces.every((p) => p.start === undefined)) {
    requests = [{ url: pieces[0].url }];
  } else {
    requests = [];
    for (const p of pieces) {
      const last = requests[requests.length - 1];
      if (last && p.start !== undefined && last.url === p.url && last.end === p.start) last.end = p.end;
      else requests.push({ ...p });
    }
  }
  const container = hasMap ? 'fmp4' : 'ts';
  return { requests, container, duration };
}
