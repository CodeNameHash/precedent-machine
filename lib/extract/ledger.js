// Run ledger + per-filing-version batch checkpoints for the WP3 extractor.
//
// Layout (default dir: .extract-runs/, gitignored):
//   ledger.json               progress per deal: batches done/total, events,
//                             guard pass rate, timing samples (for ETA)
//   checkpoint-<fvId>.json    per-batch completion for one filing version,
//                             scoped to an extractor version — a prompt bump
//                             invalidates old checkpoints automatically
//   retry-queue.jsonl         quarantined batches (one JSON object per line)
//
// Resume contract: a batch is marked done only AFTER all its DB writes have
// been applied. Re-running the same command skips done batches; the events
// unique constraint (filing_version_id, char_start,
// char_end, event_type, _extractor_version)
// plus upsert/ignoreDuplicates makes replays of a half-applied batch
// idempotent. Quarantined batches are simply not marked done, so a re-run
// retries them.
//
// All writes are atomic (tmp file + rename) so a crash never corrupts state.

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_DIR = '.extract-runs';

/** Stable identity for a batch within one filing version. */
function batchKey(batch) {
  return `${batch[0].char_start}-${batch[batch.length - 1].char_end}-${batch.length}`;
}

function writeJsonAtomic(file, obj) {
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

/**
 * @param {object} [opts]
 * @param {string} [opts.dir] ledger directory (created if missing)
 * @param {string} [opts.extractorVersion] checkpoints from other versions are ignored
 */
function createRunLedger({ dir = DEFAULT_DIR, extractorVersion } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const ledgerFile = path.join(dir, 'ledger.json');
  const queueFile = path.join(dir, 'retry-queue.jsonl');
  const checkpointFile = (fvId) => path.join(dir, `checkpoint-${fvId}.json`);

  const checkpoints = new Map(); // fvId -> {extractor_version, batches:{}}

  function loadCheckpoint(fvId) {
    if (checkpoints.has(fvId)) return checkpoints.get(fvId);
    let cp = readJson(checkpointFile(fvId), null);
    if (!cp || cp.extractor_version !== extractorVersion) {
      cp = { filing_version_id: fvId, extractor_version: extractorVersion, batches: {} };
    }
    checkpoints.set(fvId, cp);
    return cp;
  }

  function isBatchDone(fvId, key) {
    return Boolean(loadCheckpoint(fvId).batches[key]);
  }

  function markBatchDone(fvId, key, info = {}) {
    const cp = loadCheckpoint(fvId);
    cp.batches[key] = { done_at: new Date().toISOString(), ...info };
    writeJsonAtomic(checkpointFile(fvId), cp);
  }

  function clearCheckpoint(fvId) {
    checkpoints.delete(fvId);
    try {
      fs.unlinkSync(checkpointFile(fvId));
    } catch {
      /* absent is fine */
    }
  }

  /** Merge a patch into one deal's ledger entry. Cheap enough per batch. */
  function updateDeal(dealKey, patch) {
    const ledger = readJson(ledgerFile, { deals: {} });
    ledger.deals[dealKey] = { ...(ledger.deals[dealKey] || {}), ...patch, updated_at: new Date().toISOString() };
    ledger.updated_at = new Date().toISOString();
    writeJsonAtomic(ledgerFile, ledger);
  }

  function readLedger() {
    return readJson(ledgerFile, { deals: {} });
  }

  /** Append a quarantined batch to the retry queue (JSONL, append-only). */
  function quarantine(entry) {
    fs.appendFileSync(queueFile, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
  }

  function readQueue() {
    try {
      return fs
        .readFileSync(queueFile, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l));
    } catch {
      return [];
    }
  }

  return {
    dir,
    loadCheckpoint,
    isBatchDone,
    markBatchDone,
    clearCheckpoint,
    updateDeal,
    readLedger,
    quarantine,
    readQueue,
  };
}

module.exports = { createRunLedger, batchKey, DEFAULT_DIR };
