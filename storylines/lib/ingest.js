// Ingest orchestrator: EDGAR fetch -> hash -> immutable filing_version ->
// normalize -> locate sections -> classify Background paragraphs -> storage.
// Spec: docs/spec/wp/WP2-ingest.md. Non-negotiables honored:
// - re-fetch with unchanged sha256 => no new filing_versions row
// - filing_versions are immutable; normalization runs once per version
// - failures land in ingest_log with a reason; no silent drops
// - a version stranded without its Background paragraphs (a failure after the
//   filing_versions insert) is repaired on the next re-fetch instead of being
//   reported 'unchanged' with nothing for the extractor to read

const crypto = require('node:crypto');
const { getSubmissions, listFilings, fetchText, primaryDocumentUrl } = require('./edgar');
const { normalizeHtml } = require('./normalize');
const { locateSections } = require('./locate-sections');
const { splitSectionParagraphs, classifyParagraphs } = require('./classify-paragraphs');
const { ensureBucket, uploadRawHtml, uploadNormalizedText } = require('./storage');

const INGEST_VERSION = 'ingest-v1';

async function logIngest(client, row) {
  const { error } = await client.from('ingest_log').insert(row);
  if (error) console.error(`ingest_log write failed: ${error.message}`);
}

/**
 * Find a filing on EDGAR by CIK + form type (+ optional accession pin).
 * @param {{cik: string, formType?: string, accessionNumber?: string}} p
 * @returns {Promise<{formType: string, accessionNumber: string, filingDate: string, primaryDocument: string}>}
 */
async function findFiling({ cik, formType, accessionNumber }) {
  const submissions = await getSubmissions(cik);
  const all = listFilings(submissions);
  if (accessionNumber) {
    const hit = all.find((f) => f.accessionNumber === accessionNumber);
    if (!hit) throw new Error(`Accession ${accessionNumber} not in recent submissions for CIK ${cik}`);
    return hit;
  }
  const hits = all.filter((f) => f.formType === formType);
  if (hits.length === 0) throw new Error(`No ${formType} found for CIK ${cik}`);
  hits.sort((a, b) => (a.filingDate < b.filingDate ? 1 : -1));
  return hits[0];
}

/** Classify the Background paragraphs of one version and insert them. Returns counts by classification. */
async function writeBackgroundParagraphs(client, versionId, text, sectionMap) {
  const paragraphs = splitSectionParagraphs(text, sectionMap.background);
  const classified = await classifyParagraphs(paragraphs);
  const rows = classified.map((c, i) => ({
    filing_version_id: versionId,
    section_name: 'background',
    para_index: i,
    char_start: c.char_start,
    char_end: c.char_end,
    classification: c.classification,
    classifier_version: c.classifier_version,
  }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error: pErr } = await client.from('section_paragraphs').insert(rows.slice(i, i + 500));
    if (pErr) throw new Error(`section_paragraphs insert failed: ${pErr.message}`);
  }
  const counts = {};
  for (const c of classified) counts[c.classification] = (counts[c.classification] || 0) + 1;
  return counts;
}

/**
 * An existing version whose Background was located but which has no
 * section_paragraphs rows was stranded by a failure after its insert. Write
 * the paragraphs from the stored section_map (offsets are frozen per version)
 * and return their counts; return null when nothing needed repair.
 */
async function repairMissingParagraphs(client, existing, getText) {
  const sectionMap = existing.section_map || {};
  if (!Array.isArray(sectionMap.background)) return null;
  const { count, error } = await client
    .from('section_paragraphs')
    .select('id', { count: 'exact', head: true })
    .eq('filing_version_id', existing.id)
    .eq('section_name', 'background');
  if (error) throw new Error(`section_paragraphs count failed: ${error.message}`);
  if (count > 0) return null;
  return writeBackgroundParagraphs(client, existing.id, getText(), sectionMap);
}

/**
 * Ingest one filing end to end.
 * @param {object} p
 * @param {object} p.client Supabase service-role client (lib/db getLocalClient())
 * @param {string} p.cik
 * @param {string} p.formType
 * @param {string} [p.accessionNumber] pin an exact filing
 * @param {string} [p.dealId] resolved PM deal_id (never minted here)
 * @param {string} [p.filingScope] 'target'|'acquirer'|'opposition'|'supplemental'
 * @returns {Promise<{status:('ingested'|'unchanged'|'healed'), filing_id: string, filing_version_id: string, section_map: object, char_count: number, paragraph_counts: (object|null)}>}
 */
async function ingestFiling(p) {
  const { client, cik, formType, dealId = null, filingScope = null } = p;
  const meta = await findFiling(p);
  const url = primaryDocumentUrl(cik, meta.accessionNumber, meta.primaryDocument);

  try {
    const html = await fetchText(url);
    const contentHash = crypto.createHash('sha256').update(html, 'utf8').digest('hex');

    // Re-fetch with unchanged content => reuse existing immutable version.
    const { data: existing, error: exErr } = await client
      .from('filing_versions')
      .select('id, filing_id, section_map, char_count')
      .eq('content_hash', contentHash)
      .maybeSingle();
    if (exErr) throw new Error(`filing_versions lookup failed: ${exErr.message}`);
    if (existing) {
      const healed = await repairMissingParagraphs(client, existing, () => normalizeHtml(html).text);
      await logIngest(client, {
        cik, form_type: meta.formType, accession_number: meta.accessionNumber,
        stage: 'fetch', status: healed ? 'healed' : 'unchanged',
        reason: healed
          ? 'content hash already ingested; Background paragraphs were missing and have been written'
          : 'content hash already ingested',
        filing_version_id: existing.id,
      });
      return {
        status: healed ? 'healed' : 'unchanged',
        filing_id: existing.filing_id,
        filing_version_id: existing.id,
        section_map: existing.section_map,
        char_count: existing.char_count,
        paragraph_counts: healed,
      };
    }

    // Upsert filings row keyed on accession_number.
    const { data: filing, error: fErr } = await client
      .from('filings')
      .upsert(
        {
          cik: String(cik),
          form_type: meta.formType,
          accession_number: meta.accessionNumber,
          filing_date: meta.filingDate,
          primary_document: meta.primaryDocument,
          primary_document_url: url,
          deal_id: dealId,
          filing_scope: filingScope,
        },
        { onConflict: 'accession_number' }
      )
      .select('id')
      .single();
    if (fErr) throw new Error(`filings upsert failed: ${fErr.message}`);

    // Normalize once; offsets are frozen for the life of this version.
    const { text, headings } = normalizeHtml(html);
    const { section_map } = locateSections(text, meta.formType, headings);

    await ensureBucket(client);
    const rawUrl = await uploadRawHtml(client, contentHash, html);
    const normUrl = await uploadNormalizedText(client, contentHash, text);

    const { data: version, error: vErr } = await client
      .from('filing_versions')
      .insert({
        filing_id: filing.id,
        content_hash: contentHash,
        raw_bytes_url: rawUrl,
        normalized_text_url: normUrl,
        char_count: text.length,
        section_map,
      })
      .select('id')
      .single();
    if (vErr) throw new Error(`filing_versions insert failed: ${vErr.message}`);

    // Classify Background paragraphs (spec scopes the classifier to Background).
    const paragraphCounts = Array.isArray(section_map.background)
      ? await writeBackgroundParagraphs(client, version.id, text, section_map)
      : {};

    const status = Array.isArray(section_map.background) ? 'ok' : 'ok_no_background';
    await logIngest(client, {
      cik, form_type: meta.formType, accession_number: meta.accessionNumber,
      stage: 'ingest', status,
      reason: status === 'ok' ? null : `background not located; misses=${JSON.stringify(section_map._meta && section_map._meta.misses)}`,
      filing_version_id: version.id,
    });

    return {
      status: 'ingested',
      filing_id: filing.id,
      filing_version_id: version.id,
      section_map,
      char_count: text.length,
      paragraph_counts: paragraphCounts,
    };
  } catch (err) {
    await logIngest(client, {
      cik, form_type: meta.formType, accession_number: meta.accessionNumber,
      stage: 'ingest', status: 'error', reason: String(err.message || err).slice(0, 1000),
    });
    throw err;
  }
}

module.exports = { ingestFiling, findFiling, repairMissingParagraphs, INGEST_VERSION };
