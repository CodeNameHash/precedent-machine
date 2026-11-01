'use strict';

const { registration } = require('./registered-inphi-reviewed-connected-reading');

function isPublicInphiPreviewRead(req, env, selection) {
  return req?.method === 'GET' && env?.VERCEL_ENV === 'preview'
    && selection?.selection_kind === registration.selection_kind
    && selection?.registration_key === registration.registration_key
    && selection?.transaction_id === registration.transaction_id
    && selection?.reading_revision === registration.reading_revision;
}

module.exports = { isPublicInphiPreviewRead };
