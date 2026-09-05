const crypto = require('node:crypto');

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function asBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (typeof value === 'string') return Buffer.from(value, 'utf8');
  throw new TypeError('UTF-8 content must be a Buffer or string');
}

function assertByteRange(bytes, startByte, endByte) {
  if (!Number.isInteger(startByte) || !Number.isInteger(endByte)) {
    throw new TypeError('Byte coordinates must be integers');
  }
  if (startByte < 0 || endByte < startByte || endByte > bytes.length) {
    throw new RangeError(`Invalid UTF-8 byte range [${startByte}, ${endByte}) for ${bytes.length} bytes`);
  }
}

function sliceUtf8(value, startByte, endByte) {
  const bytes = asBuffer(value);
  assertByteRange(bytes, startByte, endByte);
  const slice = bytes.subarray(startByte, endByte);
  const text = slice.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(slice)) {
    throw new RangeError('Byte range splits a UTF-8 code point');
  }
  return { bytes: slice, text, sha256: sha256(slice), startByte, endByte };
}

function charIndexToByteOffset(text, charIndex) {
  if (typeof text !== 'string') throw new TypeError('Canonical text must be a string');
  if (!Number.isInteger(charIndex) || charIndex < 0 || charIndex > text.length) {
    throw new RangeError(`Invalid character index ${charIndex}`);
  }
  const before = text.slice(0, charIndex);
  if (before.endsWith('\ud800') || before.endsWith('\ud801') || before.endsWith('\ud802') || before.endsWith('\ud803')) {
    throw new RangeError('Character index splits a UTF-16 surrogate pair');
  }
  if (/[\uD800-\uDBFF]$/.test(before) && /^[\uDC00-\uDFFF]/.test(text.slice(charIndex))) {
    throw new RangeError('Character index splits a UTF-16 surrogate pair');
  }
  return Buffer.byteLength(before, 'utf8');
}

function charRangeToByteRange(text, charStart, charEnd) {
  return {
    startByte: charIndexToByteOffset(text, charStart),
    endByte: charIndexToByteOffset(text, charEnd)
  };
}

function convertUnitRange({ canonicalBytes, unitStartByte, unitEndByte, localStartByte, localEndByte, expectedText }) {
  const bytes = asBuffer(canonicalBytes);
  assertByteRange(bytes, unitStartByte, unitEndByte);
  if (!Number.isInteger(localStartByte) || !Number.isInteger(localEndByte)) {
    throw new TypeError('Local byte coordinates must be integers');
  }
  const unitLength = unitEndByte - unitStartByte;
  if (localStartByte < 0 || localEndByte < localStartByte || localEndByte > unitLength) {
    throw new RangeError('Local byte range escapes its source unit');
  }
  const startByte = unitStartByte + localStartByte;
  const endByte = unitStartByte + localEndByte;
  const slice = sliceUtf8(bytes, startByte, endByte);
  if (expectedText != null && slice.text !== expectedText) {
    throw new Error('Converted UTF-8 range does not re-slice to the expected text');
  }
  return slice;
}

module.exports = {
  charIndexToByteOffset,
  charRangeToByteRange,
  convertUnitRange,
  sha256,
  sliceUtf8
};
