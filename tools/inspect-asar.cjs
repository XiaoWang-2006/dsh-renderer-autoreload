'use strict';
const fs = require('node:fs');
const path = process.argv[2] || 'D:/DeepSeek Harness/resources/app.asar';
const fd = fs.openSync(path, 'r');
const head = Buffer.alloc(16);
fs.readSync(fd, head, 0, 16, 0);
console.log('first u32:', [...Array(4)].map((_, i) => head.readUInt32LE(i * 4)));
const hs = head.readUInt32LE(4);
const sl = head.readUInt32LE(12);
const hb = Buffer.alloc(sl);
fs.readSync(fd, hb, 0, sl, 16);
const header = JSON.parse(hb.toString('utf8'));
console.log('root entries:', Object.keys(header.files));
console.log('dsh:', JSON.stringify(header.files.dsh).slice(0, 300));
function walk(n, prefix, depth) {
  if (depth > 4 || !n.files) return;
  for (const [k, v] of Object.entries(n.files)) {
    const p = prefix + '/' + k;
    if (v.files) { if (depth < 3) walk(v, p, depth + 1); }
    else if (/main|package\.json$|\.js$/.test(k) && (p.includes('lib') || depth <= 1) && !p.includes('node_modules')) console.log(p, 'size=' + v.size);
  }
}
walk(header, '', 0);
fs.closeSync(fd);
