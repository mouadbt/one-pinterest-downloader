// Joins fragmented MP4 tracks into one regular MP4 (moov first). No re-encoding.

export class Mp4Error extends Error {}

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'mvex', 'moof', 'traf', 'dinf']);
// stbl children rebuilt from the fragments; everything else in stbl is copied.
const STBL_REBUILT = new Set(['stts', 'ctts', 'stss', 'stsc', 'stsz', 'stz2', 'stco', 'co64', 'sbgp', 'subs', 'saiz', 'saio', 'sdtp', 'stps']);
const U32_MAX = 0xffffffff;

const fourcc = (bytes, o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);

function readBoxes(bytes, view, start, end) {
  const boxes = [];
  let o = start;
  while (o + 8 <= end) {
    let size = view.getUint32(o);
    const type = fourcc(bytes, o + 4);
    let header = 8;
    if (size === 1) {
      size = Number(view.getBigUint64(o + 8));
      header = 16;
    } else if (size === 0) {
      size = end - o;
    }
    if (size < header || o + size > end) throw new Mp4Error(`Corrupt MP4 box "${type}"`);
    const box = { type, start: o, end: o + size, body: o + header };
    if (CONTAINERS.has(type)) box.children = readBoxes(bytes, view, box.body, box.end);
    boxes.push(box);
    o += size;
  }
  return boxes;
}

const child = (box, type) => box.children?.find((b) => b.type === type);
const kids = (box, type) => box.children?.filter((b) => b.type === type) ?? [];

function readU64(view, o) {
  return Number(view.getBigUint64(o));
}

function parseFile(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const top = readBoxes(bytes, view, 0, bytes.byteLength);
  const moov = top.find((b) => b.type === 'moov');
  if (!moov) throw new Mp4Error('Missing moov box');

  const mvhd = child(moov, 'mvhd');
  const movieTimescale = view.getUint32(mvhd.body + (bytes[mvhd.body] === 1 ? 20 : 12));

  const trex = new Map();
  const mvex = child(moov, 'mvex');
  for (const t of kids(mvex, 'trex')) {
    const b = t.body;
    trex.set(view.getUint32(b + 4), {
      duration: view.getUint32(b + 12),
      size: view.getUint32(b + 16),
      flags: view.getUint32(b + 20),
    });
  }

  const tracks = new Map();
  for (const trak of kids(moov, 'trak')) {
    const tkhd = child(trak, 'tkhd');
    const trackId = view.getUint32(tkhd.body + (bytes[tkhd.body] === 1 ? 20 : 12));
    const mdia = child(trak, 'mdia');
    const mdhd = child(mdia, 'mdhd');
    const hdlr = child(mdia, 'hdlr');
    const minf = child(mdia, 'minf');
    const stbl = child(minf, 'stbl');
    if (!mdhd || !hdlr || !stbl || !child(stbl, 'stsd')) throw new Mp4Error('Incomplete track header');
    tracks.set(trackId, {
      bytes,
      view,
      trak,
      tkhd,
      mdhd,
      hdlr,
      minf,
      stbl,
      elst: child(child(trak, 'edts') ?? {}, 'elst'),
      handler: fourcc(bytes, hdlr.body + 8),
      timescale: view.getUint32(mdhd.body + (bytes[mdhd.body] === 1 ? 20 : 12)),
      defaults: trex.get(trackId) ?? { duration: 0, size: 0, flags: 0 },
      samples: [],
      chunks: [],
      nextDts: null,
      startDts: 0,
    });
  }
  if (!tracks.size) throw new Mp4Error('No tracks found');

  for (const moof of top.filter((b) => b.type === 'moof')) {
    let prevTrafEnd = moof.start;
    for (const traf of kids(moof, 'traf')) {
      prevTrafEnd = readTraf(view, moof, traf, tracks, prevTrafEnd, bytes.byteLength);
    }
  }

  // Plain MP4 input is unexpected here; fail so the next source is tried.
  for (const track of tracks.values()) {
    if (!track.samples.length) throw new Mp4Error('Track has no fragment samples');
  }
  return { movieTimescale, mvhd, bytes, view, tracks: [...tracks.values()] };
}

function readTraf(view, moof, traf, tracks, prevTrafEnd, fileLength) {
  const tfhd = child(traf, 'tfhd');
  if (!tfhd) throw new Mp4Error('Missing tfhd');
  let p = tfhd.body;
  const flags = view.getUint32(p) & 0xffffff;
  const track = tracks.get(view.getUint32(p + 4));
  if (!track) throw new Mp4Error('Fragment references an unknown track');
  p += 8;
  let base = flags & 0x20000 ? moof.start : prevTrafEnd;
  if (flags & 0x1) { base = readU64(view, p); p += 8; }
  if (flags & 0x2) p += 4;
  let defDuration = track.defaults.duration;
  let defSize = track.defaults.size;
  let defFlags = track.defaults.flags;
  if (flags & 0x8) { defDuration = view.getUint32(p); p += 4; }
  if (flags & 0x10) { defSize = view.getUint32(p); p += 4; }
  if (flags & 0x20) { defFlags = view.getUint32(p); p += 4; }

  const tfdt = child(traf, 'tfdt');
  if (tfdt) {
    const decodeTime = view.getUint8(tfdt.body) === 1 ? readU64(view, tfdt.body + 4) : view.getUint32(tfdt.body + 4);
    if (track.nextDts === null) {
      track.startDts = decodeTime;
      track.nextDts = decodeTime;
    } else if (decodeTime > track.nextDts && track.samples.length) {
      // Close a gap between fragments by stretching the previous sample.
      track.samples[track.samples.length - 1].duration += decodeTime - track.nextDts;
      track.nextDts = decodeTime;
    }
  } else if (track.nextDts === null) {
    track.nextDts = 0;
  }

  let dataPtr = base;
  for (const trun of kids(traf, 'trun')) {
    const version = view.getUint8(trun.body);
    const tflags = view.getUint32(trun.body) & 0xffffff;
    const count = view.getUint32(trun.body + 4);
    let q = trun.body + 8;
    if (tflags & 0x1) { dataPtr = base + view.getInt32(q); q += 4; }
    let firstFlags = null;
    if (tflags & 0x4) { firstFlags = view.getUint32(q); q += 4; }

    const chunk = { track, first: track.samples.length, count, dts: track.nextDts, offset: dataPtr, size: 0 };
    for (let i = 0; i < count; i++) {
      let duration = defDuration;
      let size = defSize;
      let sflags = i === 0 && firstFlags !== null ? firstFlags : defFlags;
      let cto = 0;
      if (tflags & 0x100) { duration = view.getUint32(q); q += 4; }
      if (tflags & 0x200) { size = view.getUint32(q); q += 4; }
      if (tflags & 0x400) { sflags = view.getUint32(q); q += 4; }
      if (tflags & 0x800) { cto = version === 0 ? view.getUint32(q) : view.getInt32(q); q += 4; }
      if (dataPtr + size > fileLength) throw new Mp4Error('Sample data is truncated');
      track.samples.push({ offset: dataPtr, size, duration, cto, sync: ((sflags >>> 16) & 1) === 0 });
      track.nextDts += duration;
      dataPtr += size;
      chunk.size += size;
    }
    if (count) track.chunks.push(chunk);
  }
  return dataPtr;
}

class Writer {
  constructor(size = 1024) {
    this.buf = new Uint8Array(size);
    this.view = new DataView(this.buf.buffer);
    this.pos = 0;
  }
  ensure(n) {
    if (this.pos + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.pos + n) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.pos));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }
  u8(v) { this.ensure(1); this.view.setUint8(this.pos, v); this.pos += 1; }
  u16(v) { this.ensure(2); this.view.setUint16(this.pos, v); this.pos += 2; }
  u32(v) { this.ensure(4); this.view.setUint32(this.pos, v >>> 0); this.pos += 4; }
  i32(v) { this.ensure(4); this.view.setInt32(this.pos, v); this.pos += 4; }
  u64(v) { this.ensure(8); this.view.setBigUint64(this.pos, BigInt(v)); this.pos += 8; }
  i64(v) { this.ensure(8); this.view.setBigInt64(this.pos, BigInt(v)); this.pos += 8; }
  bytes(b) { this.ensure(b.length); this.buf.set(b, this.pos); this.pos += b.length; }
  str(s) { for (let i = 0; i < s.length; i++) this.u8(s.charCodeAt(i)); }
  done() { return this.buf.subarray(0, this.pos); }
}

function box(type, ...parts) {
  const w = new Writer();
  w.u32(0);
  w.str(type);
  for (const p of parts) if (p) w.bytes(p);
  const out = w.done();
  new DataView(out.buffer, out.byteOffset).setUint32(0, out.length);
  return out;
}

function fullBox(type, version, flags, fill) {
  const w = new Writer();
  w.u32((version << 24) | flags);
  fill(w);
  return box(type, w.done());
}

const copyBox = (track, b) => track.bytes.subarray(b.start, b.end);
const scale = (value, from, to) => Math.round((value * to) / from);

function patchHeader(track, b, mutate) {
  const copy = copyBox(track, b).slice();
  mutate(new DataView(copy.buffer), b.body - b.start, copy[b.body - b.start]);
  return copy;
}

// Writes one unsigned field that is 32-bit in version 0 and 64-bit in version 1.
function setVarField(view, offset, version, value) {
  if (version === 1) view.setBigUint64(offset, BigInt(value));
  else view.setUint32(offset, Math.min(value, U32_MAX));
}

function runLength(values, same = (a, b) => a === b) {
  const runs = [];
  for (const v of values) {
    const last = runs[runs.length - 1];
    if (last && same(last.value, v)) last.count++;
    else runs.push({ value: v, count: 1 });
  }
  return runs;
}

function buildEdits(track, mediaDuration, movieTimescale) {
  const edits = [];
  const { view } = track;
  if (track.elst) {
    const b = track.elst.body;
    const version = view.getUint8(b);
    const count = view.getUint32(b + 4);
    let p = b + 8;
    for (let i = 0; i < count; i++) {
      let duration;
      let mediaTime;
      if (version === 1) {
        duration = readU64(view, p);
        mediaTime = Number(view.getBigInt64(p + 8));
        p += 16;
      } else {
        duration = view.getUint32(p);
        mediaTime = view.getInt32(p + 4);
        p += 8;
      }
      const rate = view.getUint32(p);
      p += 4;
      edits.push({ duration, mediaTime, rate });
    }
  }
  // Fragmented files use 0 for "until the end"; a regular file needs the length.
  for (const e of edits) {
    if (e.duration === 0 && e.mediaTime >= 0) {
      // Round up: rounding down would cut the end of the last sample.
      e.duration = Math.max(0, Math.ceil(((mediaDuration - e.mediaTime) * movieTimescale) / track.timescale));
    }
  }
  if (track.startDts > 0) {
    if (!edits.length) edits.push({ duration: scale(mediaDuration, track.timescale, movieTimescale), mediaTime: 0, rate: 0x10000 });
    edits.unshift({ duration: scale(track.startDts, track.timescale, movieTimescale), mediaTime: -1, rate: 0x10000 });
  }
  return edits;
}

function elstBox(edits) {
  const wide = edits.some((e) => e.duration > U32_MAX || e.mediaTime > 0x7fffffff);
  return fullBox('elst', wide ? 1 : 0, 0, (w) => {
    w.u32(edits.length);
    for (const e of edits) {
      if (wide) { w.u64(e.duration); w.i64(e.mediaTime); } else { w.u32(e.duration); w.i32(e.mediaTime); }
      w.u32(e.rate);
    }
  });
}

function stblBox(track, chunkOffsets, useCo64) {
  const { samples } = track;
  const parts = [];
  for (const b of track.stbl.children) {
    if (!STBL_REBUILT.has(b.type)) parts.push(copyBox(track, b));
  }

  const stts = runLength(samples.map((s) => s.duration));
  parts.push(fullBox('stts', 0, 0, (w) => {
    w.u32(stts.length);
    for (const r of stts) { w.u32(r.count); w.u32(r.value); }
  }));

  if (samples.some((s) => s.cto !== 0)) {
    const negative = samples.some((s) => s.cto < 0);
    const ctts = runLength(samples.map((s) => s.cto));
    parts.push(fullBox('ctts', negative ? 1 : 0, 0, (w) => {
      w.u32(ctts.length);
      for (const r of ctts) { w.u32(r.count); if (negative) w.i32(r.value); else w.u32(r.value); }
    }));
  }

  if (samples.some((s) => !s.sync)) {
    const sync = [];
    samples.forEach((s, i) => { if (s.sync) sync.push(i + 1); });
    parts.push(fullBox('stss', 0, 0, (w) => { w.u32(sync.length); for (const n of sync) w.u32(n); }));
  }

  const stsc = runLength(track.chunks.map((c) => c.count));
  parts.push(fullBox('stsc', 0, 0, (w) => {
    w.u32(stsc.length);
    let chunkIndex = 1;
    for (const r of stsc) { w.u32(chunkIndex); w.u32(r.value); w.u32(1); chunkIndex += r.count; }
  }));

  const firstSize = samples[0].size;
  const constant = samples.every((s) => s.size === firstSize);
  parts.push(fullBox('stsz', 0, 0, (w) => {
    w.u32(constant ? firstSize : 0);
    w.u32(samples.length);
    if (!constant) for (const s of samples) w.u32(s.size);
  }));

  parts.push(fullBox(useCo64 ? 'co64' : 'stco', 0, 0, (w) => {
    w.u32(chunkOffsets.length);
    for (const o of chunkOffsets) { if (useCo64) w.u64(o); else w.u32(o); }
  }));
  return box('stbl', ...parts);
}

function trakBox(track, newId, movieTimescale, chunkOffsets, useCo64) {
  const mediaDuration = track.samples.reduce((sum, s) => sum + s.duration, 0);
  const edits = buildEdits(track, mediaDuration, movieTimescale);
  const trackDuration = edits.length
    ? edits.reduce((sum, e) => sum + e.duration, 0)
    : scale(mediaDuration, track.timescale, movieTimescale);
  track.movieDuration = trackDuration;

  const tkhd = patchHeader(track, track.tkhd, (v, b, version) => {
    v.setUint32(b, (version << 24) | 0x3); // enabled + in movie
    const idOffset = b + (version === 1 ? 20 : 12);
    v.setUint32(idOffset, newId);
    setVarField(v, idOffset + 8, version, trackDuration);
  });
  const mdhd = patchHeader(track, track.mdhd, (v, b, version) => {
    setVarField(v, b + (version === 1 ? 24 : 16), version, mediaDuration);
  });

  const minfParts = track.minf.children.filter((b) => b.type !== 'stbl').map((b) => copyBox(track, b));
  const minf = box('minf', ...minfParts, stblBox(track, chunkOffsets, useCo64));
  const mdia = box('mdia', mdhd, copyBox(track, track.hdlr), minf);
  const edts = edits.length ? box('edts', elstBox(edits)) : null;
  return box('trak', tkhd, edts, mdia);
}

function ftypBox() {
  const w = new Writer();
  w.str('isom');
  w.u32(0x200);
  for (const brand of ['isom', 'iso2', 'avc1', 'mp41']) w.str(brand);
  return box('ftyp', w.done());
}

// Returns { parts, size }; parts go straight into new Blob(parts).
export function muxFragmented(inputs) {
  const files = inputs.map(parseFile);
  const main = files[0];
  const movieTimescale = main.movieTimescale;
  const tracks = files.flatMap((f) => f.tracks);
  const rank = { vide: 0, soun: 1 };
  tracks.sort((a, b) => (rank[a.handler] ?? 2) - (rank[b.handler] ?? 2));

  // Interleave chunks by decode time so playback reads the file front to back.
  const chunks = tracks.flatMap((t) => t.chunks.map((c) => ({ c, time: (c.dts - t.startDts) / t.timescale })));
  chunks.sort((a, b) => a.time - b.time);
  const payloadSize = chunks.reduce((sum, { c }) => sum + c.size, 0);

  const ftyp = ftypBox();
  const build = (dataStart, useCo64) => {
    const offsets = new Map(tracks.map((t) => [t, []]));
    let pos = dataStart;
    for (const { c } of chunks) {
      offsets.get(c.track).push(pos);
      pos += c.size;
    }
    const traks = tracks.map((t, i) => trakBox(t, i + 1, movieTimescale, offsets.get(t), useCo64));
    const movieDuration = Math.max(...tracks.map((t) => t.movieDuration));
    const mvhd = patchHeader(main.tracks[0], main.mvhd, (v, b, version) => {
      setVarField(v, b + (version === 1 ? 24 : 16), version, movieDuration);
      v.setUint32(main.mvhd.end - main.mvhd.start - 4, tracks.length + 1); // next_track_ID
    });
    return box('moov', mvhd, ...traks);
  };

  const mdatHeaderSize = payloadSize + 8 > U32_MAX ? 16 : 8;
  // Offsets depend on moov size, so build it once to measure, then for real.
  let useCo64 = false;
  let moov = build(0, false);
  let dataStart = ftyp.length + moov.length + mdatHeaderSize;
  if (dataStart + payloadSize > U32_MAX) {
    useCo64 = true;
    moov = build(0, true);
    dataStart = ftyp.length + moov.length + mdatHeaderSize;
  }
  moov = build(dataStart, useCo64);
  if (ftyp.length + moov.length + mdatHeaderSize !== dataStart) throw new Mp4Error('Internal size mismatch');

  const mdatHeader = new Writer(16);
  if (mdatHeaderSize === 16) { mdatHeader.u32(1); mdatHeader.str('mdat'); mdatHeader.u64(payloadSize + 16); } else { mdatHeader.u32(payloadSize + 8); mdatHeader.str('mdat'); }

  const parts = [ftyp, moov, mdatHeader.done()];
  for (const { c } of chunks) parts.push(c.track.bytes.subarray(c.offset, c.offset + c.size));
  return { parts, size: dataStart + payloadSize };
}

export function looksLikeMp4(bytes) {
  return bytes.length >= 8 && ['ftyp', 'styp', 'moov', 'free', 'sidx'].includes(fourcc(bytes, 4));
}
