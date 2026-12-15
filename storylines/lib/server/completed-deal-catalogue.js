'use strict';

const { selectionOf } = require('./registered-combined-reading-runtime');
const { searchRuntimeForSelection } = require('./registered-combined-reading-page');
const additions = require('../../server-data/completed-deal-catalogue.json');
const HASH = /^[a-f0-9]{64}$/;

function readingHref(selection, view = 'timeline', filters = {}) {
  const { transaction_id, ...query } = selection;
  return `/storylines/deals/${transaction_id}?${new URLSearchParams({ ...query, view, ...filters })}`;
}

function validateEntries(entries) {
  if (!Array.isArray(entries) || entries.length > 100) throw Error('CATALOGUE_INVALID');
  const ids = new Set();
  for (const entry of entries) {
    const s = entry?.selection;
    if (!entry || !/^[a-z0-9][a-z0-9-]{0,99}$/.test(entry.key || '')
      || typeof entry.label !== 'string' || !entry.label.trim() || entry.label.length > 200
      || !s || Object.keys(s).sort().join(',') !== 'reading_revision,registration_key,selection_kind,transaction_id'
      || s.selection_kind !== 'COMBINED_READING' || !HASH.test(s.transaction_id || '')
      || !HASH.test(s.reading_revision || '') || typeof s.registration_key !== 'string'
      || !s.registration_key || s.registration_key.length > 200 || ids.has(entry.key)) throw Error('CATALOGUE_INVALID');
    ids.add(entry.key);
  }
  return entries;
}

function catalogueCandidates() {
  if (additions.schema !== 'completed-deal-catalogue/1') throw Error('CATALOGUE_INVALID');
  const installed = require('./completed-reading-packages').loadCompletedPackageDescriptors()
    .map(({ key, label, selection }) => ({ key, label, selection }));
  const explicit = [...installed, ...validateEntries(additions.deals)];
  const current = require('./current-private-readings').CURRENT_PRIVATE_READINGS;
  const inphi = require('./registered-inphi-reviewed-connected-reading');
  const pinned = new Map([
    ['Metsera / Pfizer', { recordCount: 348, passageCount: 95 }],
    ['SecureWorks / Sophos', { recordCount: 296, passageCount: 121 }]
  ]);
  const metadata = (label, selection, counts) => ({ dealName: label,
    readingRevision: selection.reading_revision, requestContext: selection, ...counts });
  const inphiSelection = selectionOf(inphi.registration);
  const preferred = [...explicit, { key: 'inphi', label: inphi.artifact.dealName,
    selection: inphiSelection, catalogueMetadata: metadata(inphi.artifact.dealName, inphiSelection,
      { recordCount: 331, passageCount: 76 }) }, ...current.map(row => {
    const selection = selectionOf(row.registration);
    return { key: row.label.split(' / ')[0].toLowerCase(), label: row.label, selection,
      catalogueMetadata: metadata(row.label, selection, pinned.get(row.label)) };
  })];
  const seen = new Set();
  const entries = preferred.filter(row => {
    if (seen.has(row.selection.transaction_id)) return false;
    seen.add(row.selection.transaction_id); return true;
  });
  return entries;
}

async function loadCompletedDealCatalogue({ candidates = catalogueCandidates(),
  runtimeProvider = searchRuntimeForSelection } = {}) {
  const installed = new Map(require('./completed-reading-packages').loadCompletedPackageCatalogueMetadata()
    .map(row => [JSON.stringify(row.descriptor.selection), row.metadata]));
  const results = await Promise.all(candidates.map(async entry => {
    try {
      const metadata = installed.get(JSON.stringify(entry.selection))
        || entry.catalogueMetadata || await (await runtimeProvider(entry.selection)).metadata(entry.selection);
      if (metadata.readingRevision !== entry.selection.reading_revision
        || !metadata.dealName || metadata.requestContext?.transaction_id !== entry.selection.transaction_id) {
        throw Error('CATALOGUE_BINDING_CHANGED');
      }
      return { key: entry.key, label: metadata.dealName, state: 'ready', selection: entry.selection,
        href: readingHref(entry.selection), processHref: readingHref(entry.selection, 'process'),
        searchHref: readingHref(entry.selection, 'search'), revision: metadata.readingRevision,
        recordCount: metadata.recordCount, passageCount: metadata.passageCount };
    } catch (error) {
      const code = /^[A-Z][A-Z0-9_]{1,100}$/.test(error.message || '') ? error.message : 'UNEXPECTED';
      console.error('COMPLETED_DEAL_UNAVAILABLE', entry.key, code);
      return entry.label ? { key: entry.key, label: entry.label, state: 'unavailable' } : null;
    }
  }));
  return { deals: results.filter(Boolean), unavailableCount: results.filter(row => !row || row.state !== 'ready').length };
}

module.exports = { readingHref, validateEntries, catalogueCandidates, loadCompletedDealCatalogue };
