'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { assertOrdinaryAnalysisJob } = require('../storylines/ordinary-analysis-job');
const { validateOrdinaryAnalysisResultReceipt, reopenOrdinaryAnalysisResultPackage,
  reopenOrdinaryAnalysisResultPackageWithArtifact,
  verifyOrdinaryAnalysisResultPackageFiles }
  = require('./ordinary-analysis-result-package');
const { MAX_RECEIPT_BYTES } = require('./ordinary-analysis-result-storage');

function fail(code) { return new Error(`ORDINARY_ANALYSIS_RESULT_DELIVERY_${code}`); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function sha256(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }

function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])]));
  }
  return value;
}

function receiptKey(job) {
  assertOrdinaryAnalysisJob(job);
  if (job.status !== 'READY') throw fail('JOB_NOT_READY');
  return `jobs/${job.ordinary_analysis_job_id.split(':')[1]}/${job.version}.json`;
}

function assertDirectory(directory) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)
    || path.resolve(directory) !== directory) throw fail('DIRECTORY_UNSAFE');
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(directory) !== directory
    || (stat.mode & 0o777) !== 0o700) throw fail('DIRECTORY_UNSAFE');
}

function createReceiptDirectories(directory, receipt) {
  const checked = new Set([directory]);
  for (const row of receipt.files) {
    const parent = path.posix.dirname(row.relative_path);
    if (parent === '.') continue;
    let current = directory;
    for (const part of parent.split('/')) {
      current = path.join(current, part);
      if (checked.has(current)) continue;
      try { fs.mkdirSync(current, { mode: 0o700 }); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
      assertDirectory(current);
      checked.add(current);
    }
  }
}

function assertBytes(bytes, row) {
  if (!Buffer.isBuffer(bytes) || bytes.length !== row.byte_length
    || sha256(bytes) !== row.sha256) throw fail('BYTES_MISMATCH');
  return bytes;
}

function readPackageBytes(directory, row) {
  const fd = fs.openSync(path.join(directory, row.relative_path),
    fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size !== row.byte_length || (stat.mode & 0o777) !== 0o600) {
      throw fail('FILE_UNSAFE');
    }
    return assertBytes(fs.readFileSync(fd), row);
  } finally { fs.closeSync(fd); }
}

function createVerifiedPackageReuse() {
  const entries = new Map();
  const lifetime = 5 * 60 * 1000;
  function retire(entry) {
    if (entries.get(entry.key) === entry) entries.delete(entry.key);
    entry.retired = true;
    clearTimeout(entry.timer);
    if (entry.opened && entry.users === 0 && !entry.cleaned) {
      entry.cleaned = true;
      entry.opened.release();
    }
  }
  return async function acquire(key, load, verify) {
    for (const entry of entries.values()) {
      if (Date.now() >= entry.expires) retire(entry);
    }
    let entry = entries.get(key);
    if (!entry) {
      while (entries.size >= 2) retire(entries.values().next().value);
      entry = { key, users: 0, opened: null, retired: false, cleaned: false,
        expires: Date.now() + lifetime, timer: null };
      entries.set(key, entry);
      entry.pending = Promise.resolve().then(load).then(opened => {
        entry.opened = opened;
        return opened;
      });
      entry.timer = setTimeout(() => {
        try { retire(entry); } catch { /* A replaced directory must remain untouched. */ }
      }, lifetime);
      entry.timer.unref?.();
    }
    entry.users += 1;
    let released = false;
    function release() {
      if (released) return;
      released = true;
      entry.users -= 1;
      if (entry.retired) retire(entry);
    }
    try {
      const opened = await entry.pending;
      verify(opened);
      return Object.freeze({ ...opened, receipt: clone(opened.receipt), release });
    } catch (error) {
      retire(entry);
      release();
      throw error;
    }
  };
}

function createOrdinaryAnalysisResultDelivery({ storage, cacheDirectory,
  reuseVerifiedPackages = false } = {}) {
  if (typeof window !== 'undefined') throw fail('SERVER_ONLY');
  if (!storage || typeof storage.read !== 'function' || typeof storage.put !== 'function') {
    throw fail('STORAGE_REQUIRED');
  }
  assertDirectory(cacheDirectory);
  if (typeof reuseVerifiedPackages !== 'boolean') throw fail('CONFIG_INVALID');
  const acquire = reuseVerifiedPackages ? createVerifiedPackageReuse() : null;
  return Object.freeze({
    async publish(input) {
      const { job, directory, receipt, extractionProfile, sourceAuditProfile } = clone(input);
      const selected = { job, receipt, extractionProfile, sourceAuditProfile };
      const checked = validateOrdinaryAnalysisResultReceipt(selected);
      await reopenOrdinaryAnalysisResultPackage({ ...selected, directory });
      const files = checked.files.map(row => ({ row, bytes: readPackageBytes(directory, row) }));
      const receiptBytes = Buffer.from(JSON.stringify(sorted(checked)));
      if (receiptBytes.length > MAX_RECEIPT_BYTES) throw fail('RECEIPT_TOO_LARGE');
      for (const file of files) {
        await storage.put({ key: `objects/${file.row.sha256}.json`, bytes: file.bytes });
      }
      // The receipt is the availability marker. Save it only after every object is verified.
      await storage.put({ key: receiptKey(job), bytes: receiptBytes });
      return checked;
    },
    async open(input) {
      const { job, extractionProfile, sourceAuditProfile } = clone(input);
      const bytes = await storage.read({ key: receiptKey(job), maxBytes: MAX_RECEIPT_BYTES });
      if (bytes === null) return null;
      if (!Buffer.isBuffer(bytes) || bytes.length < 1 || bytes.length > MAX_RECEIPT_BYTES) {
        throw fail('RECEIPT_INVALID');
      }
      let receipt;
      try { receipt = JSON.parse(bytes.toString('utf8')); } catch { throw fail('RECEIPT_INVALID'); }
      receipt = validateOrdinaryAnalysisResultReceipt({ job, receipt, extractionProfile, sourceAuditProfile });
      assertDirectory(cacheDirectory);
      const load = async () => {
      const directory = fs.mkdtempSync(path.join(cacheDirectory, 'ordinary-result-'));
      fs.chmodSync(directory, 0o700);
      const ownedDirectory = fs.lstatSync(directory);
      let released = false;
      function release() {
        if (released) return;
        let current;
        try { current = fs.lstatSync(directory); } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          released = true;
          return;
        }
        if (!current.isDirectory() || current.isSymbolicLink()
          || current.dev !== ownedDirectory.dev || current.ino !== ownedDirectory.ino
          || (current.mode & 0o777) !== 0o700) throw fail('DIRECTORY_REPLACED');
        fs.rmSync(directory, { recursive: true, force: true });
        released = true;
      }
      try {
        createReceiptDirectories(directory, receipt);
        const objects = await Promise.all(receipt.files.map(async row => {
          const object = await storage.read({ key: `objects/${row.sha256}.json`,
            sha256: row.sha256, byteLength: row.byte_length });
          return assertBytes(object, row);
        }));
        for (const [index, row] of receipt.files.entries()) {
          const object = objects[index];
          const destination = path.join(directory, row.relative_path);
          assertDirectory(path.dirname(destination));
          fs.writeFileSync(destination, object,
            { flag: 'wx', mode: 0o600 });
        }
        const verified = await reopenOrdinaryAnalysisResultPackageWithArtifact({ job, directory, receipt,
          extractionProfile, sourceAuditProfile });
        return Object.freeze({ ...verified, directory, release });
      } catch (error) { release(); throw error; }
      };
      if (!acquire) return load();
      return acquire(receipt.receipt_id, load, opened => {
        verifyOrdinaryAnalysisResultPackageFiles({ job, receipt, extractionProfile,
          sourceAuditProfile, directory: opened.directory });
      });
    }
  });
}

module.exports = { createOrdinaryAnalysisResultDelivery };
