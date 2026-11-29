function getPlainEnglishDescription(row) {
  if (typeof row?.plain_english_description === 'string' && row.plain_english_description.trim()) {
    return row.plain_english_description.trim();
  }
  return `Summary pending. This item covers ${row?.name || 'this item'}.`;
}

module.exports = { getPlainEnglishDescription };
