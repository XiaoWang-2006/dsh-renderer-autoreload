'use strict';
const a = require('../lib/asar.cjs');
const archive = process.argv[2] || 'D:\\DeepSeek Harness\\resources\\app.asar';
const mode = process.argv[3] || 'buffer';
if (mode === 'buffer') {
  const fd = require('node:fs').openSync(archive, 'r');
  const meta = a.readHeaderFromFd(fd);
  require('node:fs').closeSync(fd);
  const entries = a.listFileEntries(meta.header).filter((x) => x.entry.integrity);
  const bad = [];
  for (const { path: p, entry } of entries) {
    const { buffer } = a.readEntry(archive, p);
    if (a.sha256(buffer) !== entry.integrity.hash) bad.push(p);
  }
  console.log('buffer mode', { checked: entries.length, bad: bad.length, sample: bad.slice(0, 10) });
} else {
  console.log('stream mode', a.verifyIntegrity(archive).failures);
}
