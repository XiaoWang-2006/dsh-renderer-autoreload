'use strict';
const fs = require('node:fs');
const a = require('../lib/asar.cjs');
const archive = process.argv[2] || 'D:\\DeepSeek Harness\\resources\\app.asar';
const fd = fs.openSync(archive, 'r');
const meta = a.readHeaderFromFd(fd);
const leaves = [];
function walk(n, p) {
  if (!n.files) { leaves.push([p, n]); return; }
  for (const [k, v] of Object.entries(n.files)) walk(v, p ? p + '/' + k : k);
}
walk(meta.header, '');
const packed = a.listFileEntries(meta.header);
console.log({ base: meta.base, fileSize: fs.statSync(archive).size, leaves: leaves.length, packed: packed.length, unpacked: leaves.filter(([, e]) => e.unpacked).length, links: leaves.filter(([, e]) => e.link !== undefined).length });
const sorted = packed.slice().sort((x, y) => Number(x.entry.offset) - Number(y.entry.offset));
let pos = 0, gaps = 0, overlaps = 0, duplicates = 0, total = 0;
const byOffset = new Map();
for (const item of sorted) {
  const off = Number(item.entry.offset), size = item.entry.size;
  if (byOffset.has(off)) duplicates++;
  byOffset.set(off, item.path);
  if (off > pos) { gaps++; if (gaps <= 5) console.log('gap', pos, '->', off, off - pos, 'before', item.path); }
  if (off < pos) { overlaps++; if (overlaps <= 5) console.log('overlap at', item.path, off, 'expected', pos, 'by', pos - off); }
  pos = Math.max(pos, off + size); total += size;
}
console.log({ end: pos, dataLength: fs.statSync(archive).size - meta.base, gaps, overlaps, duplicates, total, gapBytes: (fs.statSync(archive).size - meta.base) - total });
const uncompressed = leaves.filter(([, e]) => e.offset === undefined && !e.files && !e.link);
console.log('non-file leaves without offset', uncompressed.length, uncompressed.slice(0, 5));
const idx = sorted.findIndex((x) => x.path === 'lib/main.js');
console.log('main index', idx, 'of', sorted.length);
for (const i of [idx - 2, idx - 1, idx, idx + 1, idx + 2]) { const x = sorted[i]; console.log(i, x.path, x.entry.offset, x.entry.size, x.entry.unpacked, x.entry.link); }
const fails = a.verifyIntegrity(archive).failures;
console.log('failures count', fails.length, fails.slice(0, 30));
for (const f of fails.slice(0, 8)) {
  const p = f.split(':')[0];
  const { entry } = a.readEntry(archive, p);
  console.log(p, 'offset', entry.offset, 'size', entry.size, 'stored', entry.integrity && entry.integrity.hash, JSON.stringify(entry).slice(0, 250));
}
fs.closeSync(fd);
