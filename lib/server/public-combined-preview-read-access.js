'use strict';

const { isDeepStrictEqual: equal } = require('node:util');

function isPublicCombinedPreviewEnvironment(req, env) {
  return req?.method === 'GET' && env?.VERCEL_ENV === 'preview';
}

function publicSelections() {
  const inphi = require('./registered-inphi-reviewed-connected-reading');
  const current = require('./current-private-readings').CURRENT_PRIVATE_READINGS
    .map(row => require('./registered-combined-reading-runtime').selectionOf(row.registration));
  const completed = require('./completed-reading-packages').loadCompletedPackageDescriptors()
    .map(row => row.selection);
  return [require('./registered-combined-reading-runtime').selectionOf(inphi.registration),
    ...current, ...completed];
}

function isPublicCombinedPreviewRead(req, env, selection) {
  const selected = selection && Object.fromEntries(['selection_kind', 'registration_key',
    'transaction_id', 'reading_revision'].map(key => [key, selection[key]]));
  return isPublicCombinedPreviewEnvironment(req, env)
    && publicSelections().some(candidate => equal(candidate, selected));
}

module.exports = { isPublicCombinedPreviewEnvironment, isPublicCombinedPreviewRead };
