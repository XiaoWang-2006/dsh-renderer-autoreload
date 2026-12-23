'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAIN_ENTRY = 'lib/main.js';
const BLOCK_SIZE = 4 * 1024 * 1024;

function readHeaderFromFd(fd) {
  const head = Buffer.alloc(16);
  if (fs.readSync(fd, head, 0, 16, 0) !== 16) throw new Error('archive header is truncated');
  const outerPayload = head.readUInt32LE(0);
  const headerPickleSize = head.readUInt32LE(4);
  const innerPayload = head.readUInt32LE(8);
  const jsonLength = head.readUInt32LE(12);
  if (outerPayload !== 4) throw new Error('unexpected first pickle size: ' + outerPayload);
  if (headerPickleSize !== innerPayload + 4) throw new Error('unexpected header pickle sizes');
  if (jsonLength > innerPayload - 4) throw new Error('unexpected header JSON length');
  const jsonBuf = Buffer.alloc(jsonLength);
  if (fs.readSync(fd, jsonBuf, 0, jsonLength, 16) !== jsonLength) throw new Error('header JSON is truncated');
  const header = JSON.parse(jsonBuf.toString('utf8'));
  if (!header || typeof header !== 'object' || !header.files) throw new Error('asar header has no root files map');
  return { header, headerPickleSize, jsonLength, base: 8 + headerPickleSize };
}

function buildHeaderBuffer(header) {
  const json = Buffer.from(JSON.stringify(header), 'utf8');
  const aligned = (json.length + 3) & ~3;
  const innerPayload = 4 + aligned;
  const headerPickleSize = 4 + innerPayload;
  const out = Buffer.alloc(16 + aligned);
  out.writeUInt32LE(4, 0);
  out.writeUInt32LE(headerPickleSize, 4);
  out.writeUInt32LE(innerPayload, 8);
  out.writeUInt32LE(json.length, 12);
  json.copy(out, 16);
  return { buffer: out, jsonLength: json.length, headerPickleSize };
}

function getEntry(header, entryPath) {
  let node = header;
  for (const part of entryPath.split('/')) {
    if (!node.files || !Object.prototype.hasOwnProperty.call(node.files, part)) throw new Error('entry not found: ' + entryPath);
    node = node.files[part];
  }
  return node;
}

function listFileEntries(header) {
  const result = [];
  function walk(node, prefix) {
    if (!node.files) return;
    for (const [name, child] of Object.entries(node.files)) {
      const p = prefix ? prefix + '/' + name : name;
      if (child && child.files) walk(child, p);
      else if (child && child.offset !== undefined && child.size !== undefined && !child.unpacked && child.link === undefined) result.push({ path: p, entry: child });
    }
  }
  walk(header, '');
  return result;
}

function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function hashFileSync(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const hash = crypto.createHash('sha256');
    const buf = Buffer.alloc(4 * 1024 * 1024);
    let pos = 0;
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, pos);
      if (n <= 0) break;
      hash.update(buf.subarray(0, n));
      pos += n;
    }
    return hash.digest('hex');
  } finally {
    fs.closeSync(fd);
  }
}

function readEntry(archivePath, entryPath) {
  const fd = fs.openSync(archivePath, 'r');
  try {
    const meta = readHeaderFromFd(fd);
    const entry = getEntry(meta.header, entryPath);
    if (entry.unpacked || entry.link !== undefined) throw new Error('entry is not stored in the archive: ' + entryPath);
    const buf = Buffer.alloc(entry.size);
    const n = fs.readSync(fd, buf, 0, entry.size, meta.base + Number(entry.offset));
    if (n !== entry.size) throw new Error('entry is truncated: ' + entryPath);
    return { buffer: buf, entry, meta };
  } finally {
    fs.closeSync(fd);
  }
}

function writeAll(fd, buf) {
  let written = 0;
  while (written < buf.length) written += fs.writeSync(fd, buf, written, buf.length - written);
}

function writeAllAt(fd, buf, position) {
  let written = 0;
  while (written < buf.length) {
    const n = fs.writeSync(fd, buf, written, buf.length - written, position + written);
    if (n <= 0) throw new Error('short write at archive offset ' + (position + written));
    written += n;
  }
}

function verifyIntegrity(filePath, options = {}) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const meta = readHeaderFromFd(fd);
    const entries = listFileEntries(meta.header);
    const failures = [];
    let checked = 0;
    const chunk = Buffer.alloc(1024 * 1024);
    for (const { path: entryPath, entry } of entries) {
      if (!entry.integrity) continue;
      if (entry.integrity.algorithm !== 'SHA256') { failures.push(entryPath + ': unsupported integrity algorithm'); continue; }
      if (options.only && entryPath !== options.only) continue;
      const hash = crypto.createHash('sha256');
      let pos = meta.base + Number(entry.offset);
      let remaining = entry.size;
      while (remaining > 0) {
        const want = Math.min(chunk.length, remaining);
        const n = fs.readSync(fd, chunk, 0, want, pos);
        if (n <= 0) break;
        hash.update(chunk.subarray(0, n));
        pos += n; remaining -= n;
      }
      const actual = hash.digest('hex');
      if (remaining !== 0 || actual !== entry.integrity.hash) failures.push(entryPath + ': sha256 mismatch');
      checked++;
    }
    return { checked, failures, entries: entries.length, base: meta.base, headerPickleSize: meta.headerPickleSize, jsonLength: meta.jsonLength };
  } finally {
    fs.closeSync(fd);
  }
}

function makeIntegrity(buffer, oldIntegrity) {
  const hash = sha256(buffer);
  const blockSize = Math.max(1, Number(oldIntegrity && oldIntegrity.blockSize) || BLOCK_SIZE);
  const blocks = [];
  for (let pos = 0; pos < buffer.length; pos += blockSize) blocks.push(sha256(buffer.subarray(pos, Math.min(pos + blockSize, buffer.length))));
  if (buffer.length === 0) blocks.push(sha256(Buffer.alloc(0)));
  return { algorithm: 'SHA256', hash, blockSize, blocks };
}

function copyRange(sourceFd, destFd, position, length) {
  const buf = Buffer.alloc(1024 * 1024);
  let copied = 0;
  while (copied < length) {
    const want = Math.min(buf.length, length - copied);
    const n = fs.readSync(sourceFd, buf, 0, want, position + copied);
    if (n <= 0) throw new Error('unexpected end of archive while copying');
    writeAll(destFd, buf.subarray(0, n));
    copied += n;
  }
}

/**
 * Patch lib/main.js IN PLACE for a running Electron app.
 *
 * Electron keeps app.asar open, so Windows rejects renaming a rebuilt archive over it.
 * This implementation never renames or copies the 245 MB archive:
 *   1. the patched main.js is appended after the existing archive data (original slot
 *      and every other entry stay byte-for-byte untouched);
 *   2. only the small serialized directory entry for lib/main.js changes in the header.
 *
 * The original full header JSON and original archive size are saved in stateDir before
 * anything is modified, enabling a byte-exact rollback. All changes are length-preserving
 * for the directory entry, and the append is fsynced before the header is pointed at it.
 */
async function appendEntry(options) {
  const { sourcePath, entryPath = MAIN_ENTRY, replacement, expectedSourceSha256, stateDir, expectedOriginalSha256 } = options;
  if (!stateDir) throw new Error('appendEntry requires stateDir for its rollback records');
  if (!Buffer.isBuffer(replacement) || replacement.length === 0) throw new Error('replacement must be a non-empty Buffer');
  const sourceBefore = await hashFile(sourcePath);
  if (expectedSourceSha256 && sourceBefore !== expectedSourceSha256) {
    const error = new Error('archive changed: expected sha256 ' + expectedSourceSha256 + ', got ' + sourceBefore);
    error.code = 'ARCHIVE_CHANGED';
    throw error;
  }
  const fd = fs.openSync(sourcePath, 'r+');
  let originalSize;
  let meta;
  let oldEntryBuf;
  let newEntryBuf;
  let entryStart;
  let originalHeader;
  let headerPatched = false;
  let appended = false;
  try {
    originalSize = fs.fstatSync(fd).size;
    meta = readHeaderFromFd(fd);
    const entry = getEntry(meta.header, entryPath);
    if (!entry || entry.unpacked || entry.link !== undefined || entry.files) throw new Error('entry is not a packed regular file: ' + entryPath);
    if (!entry.integrity || entry.integrity.algorithm !== 'SHA256') throw new Error('target entry has no SHA256 integrity record');
    const oldBytes = Buffer.alloc(Number(entry.size));
    if (fs.readSync(fd, oldBytes, 0, oldBytes.length, meta.base + Number(entry.offset)) !== oldBytes.length) throw new Error('original entry is truncated');
    const oldMainSha = sha256(oldBytes);
    if (oldMainSha !== entry.integrity.hash) throw new Error('original entry bytes do not match its recorded integrity hash');
    if (expectedOriginalSha256 && oldMainSha !== expectedOriginalSha256) throw new Error('original entry sha256 mismatch: ' + oldMainSha);

    // The header emitted by Electron is compact JSON.stringify output. Require a byte-exact
    // round trip so that replacing only the serialized target entry is safe.
    const first = Buffer.alloc(16);
    if (fs.readSync(fd, first, 0, 16, 0) !== 16) throw new Error('archive header is truncated');
    const rawJson = Buffer.alloc(meta.jsonLength);
    if (fs.readSync(fd, rawJson, 0, rawJson.length, 16) !== rawJson.length) throw new Error('header JSON is truncated');
    originalHeader = Buffer.concat([first, rawJson]); // header bytes we will restore on rollback (padding bytes are unchanged and need not be saved)
    const roundTrip = Buffer.from(JSON.stringify(meta.header), 'utf8');
    if (!roundTrip.equals(rawJson)) throw new Error('archive header is not canonical JSON; refusing byte-range edit');
    oldEntryBuf = Buffer.from(JSON.stringify(entry), 'utf8');
    entryStart = rawJson.indexOf(oldEntryBuf);
    if (entryStart < 0) throw new Error('serialized target entry was not found in the header JSON');
    if (rawJson.indexOf(oldEntryBuf, entryStart + 1) >= 0) throw new Error('serialized target entry is ambiguous in the header JSON');

    const newAbs = Math.ceil(originalSize / 4) * 4;
    const padding = newAbs - originalSize;
    const newEntry = JSON.parse(JSON.stringify(entry));
    const newRel = String(newAbs - meta.base);
    newEntry.offset = newRel;
    newEntry.size = replacement.length;
    // Rebuild size/offset/integrity in the same property order as the original entry.
    const rebuilt = {};
    for (const key of Object.keys(entry)) {
      if (key === 'offset') rebuilt.offset = newRel;
      else if (key === 'size') rebuilt.size = replacement.length;
      else if (key === 'integrity') rebuilt.integrity = makeIntegrity(replacement, entry.integrity);
      else rebuilt[key] = newEntry[key];
    }
    if (!Object.prototype.hasOwnProperty.call(rebuilt, 'offset') || !Object.prototype.hasOwnProperty.call(rebuilt, 'size') || !Object.prototype.hasOwnProperty.call(rebuilt, 'integrity')) {
      throw new Error('target entry is missing offset/size/integrity fields');
    }
    newEntryBuf = Buffer.from(JSON.stringify(rebuilt), 'utf8');
    if (newEntryBuf.length !== oldEntryBuf.length) {
      throw new Error('in-place entry length would change (' + oldEntryBuf.length + ' -> ' + newEntryBuf.length + '); refusing partial header rewrite');
    }
    if (newAbs > 0x100000000 || newRel.length !== String(entry.offset).length) throw new Error('new archive offset would change the header field width');

    // Persist rollback information before the first byte on disk changes.
    fs.mkdirSync(stateDir, { recursive: true });
    const headerBackupPath = path.join(stateDir, 'header.original.bin');
    if (fs.existsSync(headerBackupPath)) {
      // A prior interrupted attempt may have left a record. It must describe this same original header.
      const prior = fs.readFileSync(headerBackupPath);
      if (!prior.equals(originalHeader)) {
        const priorJson = prior.subarray(16);
        let sameOrigin = false;
        try { sameOrigin = Buffer.from(JSON.stringify(JSON.parse(priorJson.toString('utf8'))), 'utf8').equals(priorJson); } catch {}
        if (!sameOrigin) throw new Error('existing header.original.bin does not match current original header; refusing to overwrite recovery record');
        // Header bytes may differ only if the archive already was updated. We only reach here after main hash passed as original.
        fs.copyFileSync(headerBackupPath, path.join(stateDir, 'header.original.previous-' + Date.now() + '.bin'));
      }
    }
    fs.writeFileSync(headerBackupPath, originalHeader);
    if (sha256(fs.readFileSync(headerBackupPath)) !== sha256(originalHeader)) throw new Error('failed to verify header rollback backup');
    const journal = {
      version: 1, sourcePath, entryPath,
      originalArchiveSize: originalSize, originalArchiveSha256: sourceBefore,
      originalEntryOffset: String(entry.offset), originalEntrySize: entry.size, originalMainSha256: oldMainSha,
      newAbsoluteOffset: newAbs, newEntryOffset: newRel, newEntrySize: replacement.length, newMainSha256: sha256(replacement),
      preparedAt: new Date().toISOString(),
    };
    const journalPath = path.join(stateDir, 'in-place-journal.json');
    fs.writeFileSync(journalPath, JSON.stringify(journal, null, 2) + '\n');

    // Step 1: append (padding + replacement). The old header stays valid the whole time.
    const tail = Buffer.concat([Buffer.alloc(padding), replacement]);
    appended = true;
    writeAllAt(fd, tail, originalSize);
    fs.fsyncSync(fd);

    // Step 2: point lib/main.js at the appended copy. Only the serialized entry bytes change.
    headerPatched = true;
    writeAllAt(fd, newEntryBuf, 16 + entryStart);
    fs.fsyncSync(fd);

    const check = readEntry(sourcePath, entryPath);
    if (!check.buffer.equals(replacement)) throw new Error('post-install entry read-back mismatch');
    if (Number(check.entry.offset) !== newAbs - meta.base || check.entry.size !== replacement.length) throw new Error('post-install entry metadata mismatch');
    const integrity = verifyIntegrity(sourcePath, { only: entryPath });
    if (integrity.failures.length > 0 || integrity.checked !== 1) throw new Error('post-install integrity check failed: ' + integrity.failures.join('; '));

    const afterSize = fs.fstatSync(fd).size;
    if (afterSize !== newAbs + replacement.length) throw new Error('post-install archive size mismatch');
    fs.writeFileSync(journalPath, JSON.stringify({ ...journal, committedAt: new Date().toISOString(), archiveSizeAfter: afterSize, patchedArchiveSha256: hashFileSync(sourcePath) }, null, 2) + '\n');
    return {
      mode: 'append-in-place', sourceSha256: sourceBefore, archiveSize: afterSize,
      integrityChecked: 1, entries: listFileEntries(meta.header).length,
      originalSize, newAbsoluteOffset: newAbs, newEntryOffset: newRel, headerEditOffset: 16 + entryStart,
      headerEditLength: newEntryBuf.length, archiveSha256: hashFileSync(sourcePath),
    };
  } catch (error) {
    // Best-effort transaction rollback. Restore the old header bytes first, then remove the appended tail.
    try {
      if (headerPatched && oldEntryBuf && originalHeader) {
        writeAllAt(fd, oldEntryBuf, 16 + entryStart);
        fs.fsyncSync(fd);
        headerPatched = false;
      }
      if (appended) {
        fs.ftruncateSync(fd, originalSize);
        fs.fsyncSync(fd);
        appended = false;
      }
      error.rolledBack = true;
    } catch (rollbackError) {
      error.rolledBack = false;
      error.message += ' | rollback failed: ' + rollbackError.message;
    }
    throw error;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Restore the exact original header saved by appendEntry and truncate the appended tail.
 * Other bytes are untouched. Works while Electron is running because no rename is needed.
 */
async function restoreHeader(options) {
  const { sourcePath, stateDir, expectedPatchedMainSha256, expectedOriginalMainSha256, expectedOriginalArchiveSha256 } = options;
  if (!stateDir) throw new Error('restoreHeader requires stateDir');
  const headerPath = path.join(stateDir, 'header.original.bin');
  if (!fs.existsSync(headerPath)) throw new Error('missing original header backup: ' + headerPath);
  const originalHeader = fs.readFileSync(headerPath);
  if (originalHeader.length < 16) throw new Error('original header backup is truncated');
  const originalJsonLength = originalHeader.readUInt32LE(12);
  if (originalHeader.length !== 16 + originalJsonLength) throw new Error('original header backup has unexpected size');
  const originalPickle = originalHeader.readUInt32LE(4);
  const originalBase = 8 + originalPickle;
  const originalJson = JSON.parse(originalHeader.subarray(16, 16 + originalJsonLength).toString('utf8'));
  const originalEntry = getEntry(originalJson, MAIN_ENTRY);
  const fd = fs.openSync(sourcePath, 'r+');
  let headerRestored = false;
  try {
    const current = readHeaderFromFd(fd);
    const currentEntry = getEntry(current.header, MAIN_ENTRY);
    const currentBuf = Buffer.alloc(Number(currentEntry.size));
    if (fs.readSync(fd, currentBuf, 0, currentBuf.length, current.base + Number(currentEntry.offset)) !== currentBuf.length) throw new Error('current main entry is truncated');
    const currentSha = sha256(currentBuf);
    if (expectedPatchedMainSha256 && currentSha !== expectedPatchedMainSha256) throw new Error('当前 main.js 与已安装补丁不一致，拒绝回滚覆盖');
    if (!currentEntry.integrity || currentEntry.integrity.hash !== currentSha) throw new Error('current main entry integrity mismatch; refusing rollback');
    if (expectedOriginalMainSha256 && originalEntry.integrity && originalEntry.integrity.hash !== expectedOriginalMainSha256) throw new Error('original header backup describes a different main.js');
    // The original archive size is required: the archive may have alignment padding after
    // the last entry, and truncating to the last entry end would lose that tail.
    const journalPath = path.join(stateDir, 'in-place-journal.json');
    let journal = null;
    try { journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')); } catch {}
    if (!journal || !Number.isInteger(journal.originalArchiveSize)) throw new Error('missing in-place rollback journal');
    if (journal.originalArchiveSha256 && journal.originalArchiveSha256 !== expectedOriginalArchiveSha256) throw new Error('rollback journal describes a different original archive');
    if (journal.originalMainSha256 && expectedOriginalMainSha256 && journal.originalMainSha256 !== expectedOriginalMainSha256) throw new Error('rollback journal original main hash mismatch');
    const lastEnd = listFileEntries(originalJson).reduce((max, item) => Math.max(max, originalBase + Number(item.entry.offset) + Number(item.entry.size)), 0);
    const targetSize = journal.originalArchiveSize;
    if (targetSize < lastEnd || targetSize > fs.fstatSync(fd).size) throw new Error('recorded original archive size is not plausible: ' + targetSize);
    const currentSize = fs.fstatSync(fd).size;
    if (currentSize < 16 + originalJsonLength) throw new Error('archive is smaller than the original header');
    writeAllAt(fd, originalHeader, 0);
    headerRestored = true;
    fs.fsyncSync(fd);
    fs.ftruncateSync(fd, targetSize);
    fs.fsyncSync(fd);
  } catch (error) {
    throw error;
  } finally {
    try { fs.closeSync(fd); } catch {}
  }
  const after = fs.statSync(sourcePath).size;
  const afterMain = readEntry(sourcePath, MAIN_ENTRY);
  if (expectedOriginalMainSha256 && sha256(afterMain.buffer) !== expectedOriginalMainSha256) throw new Error('rollback verification failed: main.js hash mismatch');
  const whole = hashFileSync(sourcePath);
  if (expectedOriginalArchiveSha256 && whole !== expectedOriginalArchiveSha256) {
    const error = new Error('rollback restored main.js but full archive hash differs from original: ' + whole);
    error.code = 'ROLLBACK_HASH_MISMATCH';
    throw error;
  }
  return { sourcePath, archiveSize: after, archiveSha256: whole, mainSha256: sha256(afterMain.buffer) };
}

/**
 * Offline rebuild alternative (kept for tooling/tests; install on Windows uses appendEntry).
 */
async function replaceEntry(options) {
  const { sourcePath, targetPath = sourcePath, entryPath, replacement, expectedSourceSha256 } = options;
  const sourceBefore = await hashFile(sourcePath);
  if (expectedSourceSha256 && sourceBefore !== expectedSourceSha256) {
    const error = new Error('archive changed: expected sha256 ' + expectedSourceSha256 + ', got ' + sourceBefore);
    error.code = 'ARCHIVE_CHANGED';
    throw error;
  }
  const fd = fs.openSync(sourcePath, 'r');
  let meta;
  try {
    meta = readHeaderFromFd(fd);
    const entries = listFileEntries(meta.header);
    const sorted = entries.slice().sort((a, b) => Number(a.entry.offset) - Number(b.entry.offset));
    const targetEntry = sorted.find((item) => item.path === entryPath);
    if (!targetEntry) throw new Error('entry is not stored in archive: ' + entryPath);
    const newHeader = JSON.parse(JSON.stringify(meta.header));
    const newEntries = new Map(sorted.map((item) => [item.path, getEntry(newHeader, item.path)]));
    let position = 0;
    const layout = [];
    for (const item of sorted) {
      const newEntry = newEntries.get(item.path);
      const isTarget = item.path === entryPath;
      const size = isTarget ? replacement.length : item.entry.size;
      newEntry.offset = String(position);
      newEntry.size = size;
      if (isTarget) {
        if (item.entry.integrity) newEntry.integrity = makeIntegrity(replacement, item.entry.integrity);
        else delete newEntry.integrity;
      }
      layout.push({ oldOffset: Number(item.entry.offset), size, isTarget });
      position += size;
    }
    const newHeaderBuf = buildHeaderBuffer(newHeader);
    const tmpPath = targetPath + '.autoreload-' + process.pid + '-' + Date.now() + '.tmp';
    let outFd;
    try {
      outFd = fs.openSync(tmpPath, 'wx');
      writeAll(outFd, newHeaderBuf.buffer);
      for (const item of layout) {
        if (item.isTarget) writeAll(outFd, replacement);
        else copyRange(fd, outFd, meta.base + item.oldOffset, item.size);
      }
      fs.fsyncSync(outFd);
      fs.closeSync(outFd); outFd = undefined;
      const finalSize = fs.statSync(tmpPath).size;
      if (finalSize !== newHeaderBuf.buffer.length + position) throw new Error('rebuilt archive size mismatch');
      const check = verifyIntegrity(tmpPath);
      if (check.failures.length > 0) throw new Error('rebuilt archive integrity check failed: ' + check.failures.slice(0, 5).join('; '));
      if (check.checked < 1) throw new Error('rebuilt archive has no integrity-protected entries');
      const sourceAfter = await hashFile(sourcePath);
      if (sourceAfter !== sourceBefore) { const error = new Error('archive changed while rebuilding; nothing was replaced'); error.code = 'ARCHIVE_CHANGED'; throw error; }
      fs.renameSync(tmpPath, targetPath);
      return { sourceSha256: sourceBefore, archiveSize: finalSize, integrityChecked: check.checked, entries: check.entries, mainEntrySize: newHeaderBuf.buffer.length };
    } catch (error) {
      if (outFd !== undefined) { try { fs.closeSync(outFd); } catch {} }
      try { fs.unlinkSync(tmpPath); } catch {}
      throw error;
    }
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = {
  MAIN_ENTRY, readHeaderFromFd, buildHeaderBuffer, getEntry, listFileEntries,
  sha256, hashFile, hashFileSync, readEntry, verifyIntegrity, makeIntegrity, replaceEntry, appendEntry, restoreHeader,
};
