'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');

// Server-only. The keys are seed record identities matched to one original agreement.
const deals = new Set(['d11', 'd42', 'd52', 'd87', 'd130', 'd1025', 'd1045']);
const parts = ['deal', 'provisions', 'reviewDeal', 'agreement_source'];

function loadNativeV1(id) {
  if (!deals.has(id)) return null;
  const data = { provision_types: [], provision_categories: [] };
  for (const part of parts) {
    // Each native route reads just its original resource. A header request never
    // opens the provision set, card set, or document text.
    Object.defineProperty(data, part, {
      enumerable: true,
      get() {
        const filename = path.join(process.cwd(), 'lib/research/private/native-v1', id + '-' + part + '.json.gz');
        return JSON.parse(gunzipSync(fs.readFileSync(filename)));
      },
    });
  }
  return data;
}

module.exports = { loadNativeV1 };
