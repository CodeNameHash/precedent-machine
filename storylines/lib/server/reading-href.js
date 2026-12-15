'use strict';

// Link to a storyline deal page. Kept apart from completed-deal-catalogue so
// search code can build links without loading the catalogue and its data.
function readingHref(selection, view = 'timeline', filters = {}) {
  const { transaction_id, ...query } = selection;
  return `/storylines/deals/${transaction_id}?${new URLSearchParams({ ...query, view, ...filters })}`;
}

module.exports = { readingHref };
