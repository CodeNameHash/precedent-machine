'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const { openCohortDatabase } = require('./cohort-database');

function matchesPublishedAgreement(filename) {
  const db = openCohortDatabase(filename);
  try {
    if (!db.prepare("SELECT 1 FROM main.sqlite_master WHERE type='table' AND name='research_agreements'").get()) return false;
    const row = db.prepare(`SELECT d.target, d.buyer, d.announced, a.sec_url, a.raw_sha256, a.canonical_sha256
      FROM deals d JOIN research_agreements a ON a.deal_id=d.id WHERE d.id='d13'`).get();
    return row?.target === 'Apogee Therapeutics, Inc.' && row.buyer === 'AbbVie Inc.'
      && row.announced === '2026-06-22' && row.sec_url === getPublication().url
      && row.raw_sha256 === getPublication().cohortRawSha
      && row.canonical_sha256 === getPublication().canonicalSha;
  } finally {
    db.close();
  }
}

let publication;
function getPublication() {
  if (!publication) {
    const file = path.join(process.cwd(), 'lib/research/private/apogee-release.json.gz');
    publication = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)));
  }
  return publication;
}

function flattenComponents(components) {
  return (components || []).flatMap(component => [
    { text: component.text, start: component.start_byte, clauseOffset: component.start_byte, end: component.end_byte,
      id: component.source_span_id, label: component.label, origin: component.origin },
    ...flattenComponents(component.children),
  ]);
}

function publishedAgreement(filename, query) {
  if (query.deal !== 'd13' || !filename || !matchesPublishedAgreement(filename)) return null;
  const release = getPublication();
  const page = Number(query.page || 1);
  const needle = (query.q || '').trim().toLowerCase();
  const families = release.summary.families.map(group => ({key:group.family_key, count:group.facts.length}));
  const facts = release.summary.families.filter(group => !query.family || group.family_key === query.family)
    .flatMap(group => group.facts).filter(fact => !query.section || fact.section_reference === query.section)
    .map(fact => ({id:fact.review_item_id, family:fact.family_key, section:fact.section_reference,
      label:fact.headline?.label || fact.fact_type, statement:fact.statement,
      components:flattenComponents(fact.components)}))
    .filter(fact => !needle || [fact.family, fact.section, fact.label, fact.statement,
      ...fact.components.map(component => component.text)].join(' ').toLowerCase().includes(needle));
  const pageSize = 30;
  return {total:families.reduce((sum, family) => sum + family.count, 0), matched:facts.length,
    page, pageSize, publicationVersion:release.publicationVersion, url:release.url,
    canonicalSha:release.canonicalSha, families, facts:facts.slice((page-1)*pageSize, page*pageSize)};
}

let spanText;
function publishedRangeEnd(metadata, bytes, start, end) {
  if (metadata.id !== 'd13' || metadata.target !== 'Apogee Therapeutics, Inc.' ||
      metadata.buyer !== 'AbbVie Inc.' || metadata.announced !== '2026-06-22' || end == null) return null;
  const release = getPublication();
  if (metadata.canonical_sha256 !== release.canonicalSha || metadata.sec_url !== release.url) return null;
  if (!spanText) {
    spanText = new Map();
    for (const family of release.summary.families) {
      for (const fact of family.facts) {
        for (const part of flattenComponents(fact.components)) spanText.set(part.start + '-' + part.end, part.text);
      }
    }
  }
  const quote = spanText.get(start + '-' + end);
  return quote && bytes.subarray(start, end).equals(Buffer.from(quote)) ? end : null;
}

function nativePublishedAgreement(filename) {
  if (!filename || !matchesPublishedAgreement(filename)) return null;
  const release = getPublication();
  const db = openCohortDatabase(filename);
  try {
    const sections = db.prepare('SELECT start, end FROM research_agreement_sections WHERE deal_id=? ORDER BY start').all('d13');
    const facts = release.summary.families.flatMap(group => group.facts).map(fact => {
      const conclusion = release.conclusionsByProposal[fact.source_id];
      return conclusion ? { ...fact, conclusions: conclusion } : fact;
    });
    return { ...release.releaseMetadata, facts, sourceSections: sections, canonicalText: release.canonicalText };
  } finally {
    db.close();
  }
}

module.exports = { publishedAgreement, publishedRangeEnd, matchesPublishedAgreement, nativePublishedAgreement };
