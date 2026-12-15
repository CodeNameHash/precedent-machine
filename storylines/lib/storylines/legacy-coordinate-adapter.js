const { charRangeToByteRange, sliceUtf8 } = require('./utf8-coordinates');

function readLegacyCharacterSpan({ canonicalText, charStart, charEnd, expectedText }) {
  const range = charRangeToByteRange(canonicalText, charStart, charEnd);
  const result = sliceUtf8(canonicalText, range.startByte, range.endByte);
  if (expectedText != null && result.text !== expectedText) {
    throw new Error('Legacy character span does not match the preserved canonical text');
  }
  return { ...result, compatibilityMode: 'LEGACY_UTF16_CHARACTER_OFFSETS' };
}

module.exports = { readLegacyCharacterSpan };
