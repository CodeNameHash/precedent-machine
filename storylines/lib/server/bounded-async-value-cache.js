'use strict';

function createBoundedAsyncValueCache({ maxEntries, maxBytes, sizeOf }) {
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1
    || !Number.isSafeInteger(maxBytes) || maxBytes < 1 || typeof sizeOf !== 'function') {
    throw new Error('BOUNDED_ASYNC_CACHE_CONFIG_INVALID');
  }
  const entries = new Map();
  let retainedBytes = 0;
  function remove(key, expected) {
    const current = entries.get(key);
    if (current !== expected) return false;
    entries.delete(key); retainedBytes -= current.bytes;
    return true;
  }
  function evict() {
    while (entries.size >= maxEntries) {
      const oldest = entries.entries().next().value;
      remove(oldest[0], oldest[1]);
    }
  }
  return Object.freeze({
    getOrLoad(key, load) {
      if (typeof key !== 'string' || !key || typeof load !== 'function') {
        throw new Error('BOUNDED_ASYNC_CACHE_INPUT_INVALID');
      }
      const saved = entries.get(key);
      if (saved) {
        entries.delete(key); entries.set(key, saved);
        return saved.promise;
      }
      evict();
      const entry = { bytes: 0, promise: null };
      entry.promise = Promise.resolve().then(load).then(value => {
        const measured = sizeOf(value);
        if (!Number.isSafeInteger(measured) || measured < 0) {
          throw new Error('BOUNDED_ASYNC_CACHE_SIZE_INVALID');
        }
        if (entries.get(key) !== entry) return value;
        if (measured > maxBytes) { remove(key, entry); return value; }
        entry.bytes = measured; retainedBytes += measured;
        while (retainedBytes > maxBytes && entries.size > 1) {
          const oldest = entries.entries().next().value;
          remove(oldest[0], oldest[1]);
        }
        if (retainedBytes > maxBytes) remove(key, entry);
        return value;
      }).catch(error => { remove(key, entry); throw error; });
      entries.set(key, entry);
      return entry.promise;
    }
  });
}

module.exports = { createBoundedAsyncValueCache };
