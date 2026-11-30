import { stripWithOffsetMap } from '../parser-v2/resolve-source-span';
import { reconstructReviewDeal } from '../queries/reconstruct-review-deal';
import { buildReviewV2Sections } from '../../components/review-v2/sectionList';
import { carvebackState, dispCodeSet, normalizeCode } from '../../components/research/native/review-v2/MaeSection';
import { enumerateMarketSectionRows } from './native-shared/market-metrics/section-rows';
import { loadNativeV1 } from './native-v1-data';
import index from './legacy-v1-data/index.json';
import shapes from './native-shared/contracts/product/table-shapes.v3.json';
import loadQuotedOutcomes from './legacy-v1-data/load';

// These are the cash legs of the seven signed agreements. Each pin must match
// the original document verbatim before its value or citation can be shown.
const cashPins = {
  d11: ['$17.00', '$17.00 per Ordinary Share in cash without interest'],
  d42: ['$47.50', '$47.50 in cash, without interest'],
  d52: ['$10.50', '$10.50 per Share, net to the seller in cash, without interest'],
  d87: ['$20.42', '$20.42 per Share in cash'],
  d130: ['$200.00', 'cash in an amount equal to $200.00'],
  d1025: ['$105.00', 'at a price per Share of $105.00'],
  d1045: ['$37.30', 'an amount in cash equal to $37.30'],
};

function words(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return '';
}

// Store offsets into the untouched source alongside a whitespace-folded
// index, so line wraps never force us to substitute rewritten exhibit text.
function sourceIndex(text) {
  const offsets = [];
  const normalized = text.replace(/\s+|[^\s]/g, (run, position) => {
    offsets.push(position);
    return /\s/.test(run[0]) ? ' ' : run;
  });
  offsets.push(text.length);
  const headings = [{ start: 0, reference: 'Preamble' }];
  for (const match of text.matchAll(/^[ \t]*(?:(?:Section[ \t]+)?(\d+(?:\.\d+)+)\.?(?=[ \t]+[A-Za-z])|(ARTICLE[ \t]+[IVX]+)\b(?!\|))|\b(WHEREAS),/gmi)) {
    headings.push({ start: match.index, reference: match[3] ? 'Recitals' : match[1] || match[2] });
  }
  return (value) => {
    const needle = words(value).replace(/\s+/g, ' ');
    if (needle.length < 8) return null;
    const at = normalized.indexOf(needle);
    if (at < 0) return null;
    const start = offsets[at];
    const end = offsets[at + needle.length];
    const section = headings.findLast(item => item.start <= start);
    const next = headings.find(item => item.start >= end);
    return { start, end, sectionStart: section.start, sectionEnd: next?.start || text.length, reference: section.reference };
  };
}

function reading(row) {
  const signalLabels = (row.signals || []).map(signal => words(signal.label)).filter(Boolean);
  const subject = words(row.titleText) || words(row.label) || words(row.instrument) || words(row.benefit) || words(row.card?.short_title);
  const value = signalLabels.join(' · ') || words(row.detail) || words(row.value) || words(row.text)
    || words(row.threshold) || words(row.considerationLabel) || words(row.mainConcept) || words(row.standard);
  return { subject, value, quote: row.evidence || row.sourceCard?.primary_quote || row.card?.primary_quote };
}

export function nativeAgreementWorkspace(id) {
  const native = loadNativeV1(id);
  if (!native) return null;
  const deal = native.deal;
  const dealTitle = [deal.metadata.target_display || deal.target, deal.metadata.acquirer_display || deal.acquirer].join(' / ');
  const text = stripWithOffsetMap(native.agreement_source.full_text).strippedText;
  const locate = sourceIndex(text);
  const review = reconstructReviewDeal(native.reviewDeal);
  const matchedOutcomes = loadQuotedOutcomes(id);
  const missingFamilies = { 'ioc-exceptions': 'IOC', nosol: 'NOSOL', conditions: 'COND', 'termination-rights': 'TERMR' };
  const sections = [];
  const facts = [];
  const contextRanges = {};
  const bytesAt = new Map();
  const byteOffset = n => {
    if (!bytesAt.has(n)) bytesAt.set(n, Buffer.byteLength(text.slice(0, n)));
    return bytesAt.get(n);
  };
  const add = (table, rowId, label, value, quote, highlight = null) => {
    if (!label || !value || typeof quote !== 'string') return;
    const span = locate(quote);
    if (!span) return;
    if (highlight) {
      const inside = text.slice(span.start, span.end).indexOf(highlight);
      if (inside < 0) return;
      span.start += inside;
      span.end = span.start + highlight.length;
    }
    const factId = table.table_key + '-' + rowId;
    const componentId = factId + '-source';
    const component = { component_id: componentId, kind: 'TERM', origin: 'OWN', label, text: text.slice(span.start, span.end),
      start_byte: byteOffset(span.start), end_byte: byteOffset(span.end), fact_id: factId };
    const contextKey = span.sectionStart + '-' + span.sectionEnd;
    contextRanges[contextKey] = [byteOffset(span.sectionStart), byteOffset(span.sectionEnd)];
    const fact = { fact_id: factId, section_reference: span.reference, headline: { label, summary: value, distinguishing_component_ids: [componentId] },
      components: [component], contextKey, sourceStart: span.start, sourceEnd: span.end };
    facts.push(fact);
    table.rows.push({ subject: label, backing_facts: [{ fact_id: factId, section_reference: span.reference }],
      cells: [{ kind: 'value', column_id: 'reading', label: value, fact_ids: [factId], component_ids: [componentId] }] });
  };
  const nativeSections = buildReviewV2Sections(review, deal);
  for (const section of nativeSections) {
    const table = { table_key: section.id, term_column: { header: 'Term' }, columns: [{ column_id: 'reading', header: 'Summary' }], rows: [] };
    if (section.id === 'consideration-hero') {
      const [amount, quote] = cashPins[id];
      const pin = locate(quote);
      if (pin) {
        const passage = text.slice(pin.start, Math.min(pin.sectionEnd, pin.end + 450));
        const cvr = passage.match(/one(?:\s*\(1\))?\s+(?:contractual\s+)?contingent\s+value\s+right(?:\s+per\s+(?:ordinary\s+)?share)?/i);
        const basis = cvr ? passage.slice(0, cvr.index + cvr[0].length) : quote;
        add(table, 'consideration-type', 'Consideration type', cvr ? 'Cash + CVR' : 'Cash', basis);
        add(table, 'cash-per-share', 'Cash', amount + ' per share', quote, amount);
        if (cvr) add(table, 'cvr-per-share', 'Contingent value rights', '1 CVR per share', basis, cvr[0]);
      }
    }
    for (const { row } of enumerateMarketSectionRows(section, review)) {
      if (row.present === false) continue;
      if (section.id === 'consideration-hero' && !['consideration-hero-appraisalRightsAvailable', 'consideration-hero-withholdingProvision'].includes(row.id)) continue;
      if (row.featureKey === 'carveouts' && Array.isArray(row.sourceCard?.features?.carveouts)) {
        const disproportionateCodes = dispCodeSet(row.sourceCard);
        row.sourceCard.features.carveouts.forEach((item, i) => {
          const carveback = carvebackState(item, normalizeCode(item), disproportionateCodes);
          add(table, row.id + '-' + i, words(item.label),
            carveback === true ? 'Carve-out with disproportionate impact carveback' : 'Carve-out',
            item.quotes?.[0] || item.text);
        });
        continue;
      }
      const { subject, value, quote } = reading(row);
      // Older extractions sometimes attach an equity-award definition to
      // merger timing. The definition does not establish the effective time.
      if (subject === 'Effective time' && /Equity Award CVR/i.test(quote || '')) continue;
      add(table, row.id, subject, value, quote);
    }
    if (missingFamilies[section.id]) {
      const seen = new Set();
      for (const outcome of matchedOutcomes.filter(outcome => outcome.code.split('-')[0] === missingFamilies[section.id])) {
        if (seen.has(outcome.field + outcome.code)) continue;
        const before = table.rows.length;
        add(table, outcome.id, outcome.label, outcome.value, outcome.quote);
        if (table.rows.length > before) seen.add(outcome.field + outcome.code);
      }
    }
    if (table.rows.length) {
      const rail = shapes.sections.find(item => item.section_key === section.id)?.rail;
      sections.push({ section_key: section.id, title: section.title, ...(rail ? {rail} : {}), tables: [table] });
    }
  }
  return { id, title: dealTitle, signed: index[id].signed, exhibit: index[id].url, facts, contextRanges, text,
    tableView: { sections, defined_terms: [] } };
}
