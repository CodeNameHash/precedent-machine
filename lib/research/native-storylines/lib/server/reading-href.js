function readingHref(selection, view = 'timeline', filters = {}) {
  const { transaction_id, ...query } = selection;
  return `/storylines/deals/${transaction_id}?${new URLSearchParams({ ...query, view, ...filters })}`;
}

module.exports = { readingHref };
