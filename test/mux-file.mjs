// Usage: node test/mux-file.mjs out.mp4 video.cmfv [audio.cmfa]
import { readFileSync, writeFileSync } from 'node:fs';
import { muxFragmented } from '../src/lib/mp4.js';

const [out, ...inputs] = process.argv.slice(2);
const t0 = performance.now();
const { parts, size } = muxFragmented(inputs.map((f) => new Uint8Array(readFileSync(f))));
writeFileSync(out, Buffer.concat(parts));
console.log(`${out}: ${size} bytes in ${Math.round(performance.now() - t0)} ms`);
