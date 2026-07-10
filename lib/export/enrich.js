// Targeted enrichment pass for the deal-object export (one LLM call per
// deal, lib/extract/llm.js backend). Operates ONLY on already-stored span
// text — the located Background section of the newest ingested filing. Every
// enriched value must cite a verbatim quote from that text; a deterministic
// contains-check (WP3 guard philosophy) rejects anything the model cannot
// cite, and rejected/absent values stay null with a named reason. Fields:
// unaffectedPrice, premium, matchingPeriodDays, enterpriseValue (only when
// PM has no deal value), stated funnel counts, per-document openTerms,
// terms-evolution values (matching period / exclusivity / MAC-financing).

const { getSectionView } = require('../ui/data');

/* ---------------- quote + value guards ---------------- */

/** Locate `quote` in `text` verbatim (whitespace-tolerant). Returns [start, end) or null. */
function locateQuote(text, quote) {
  if (!quote || typeof quote !== 'string' || quote.trim().length < 10) return null;
  const idx = text.indexOf(quote);
  if (idx !== -1) return [idx, idx + quote.length];
  // whitespace-normalized fallback: rebuild as a regex with \s+ across gaps
  const tokens = quote.trim().split(/\s+/).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!tokens.length) return null;
  const re = new RegExp(tokens.join('[\\s\\u00a0]+'));
  const m = re.exec(text);
  return m ? [m.index, m.index + m[0].length] : null;
}

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

function spellInt(n) {
  if (n < 20) return ONES[n];
  if (n < 100) {
    const t = TENS[Math.floor(n / 10)];
    return n % 10 ? `${t}-${ONES[n % 10]}` : t;
  }
  return null;
}

/** Does the numeric `value` appear in `quote` (digits, formatted, or spelled)? */
function valueInQuote(value, quote) {
  if (value === null || value === undefined) return false;
  const q = String(quote).toLowerCase();
  const numbers = String(value).match(/\d+(?:\.\d+)?/g) || [];
  if (!numbers.length) return true; // non-numeric values are covered by the quote guard alone
  return numbers.every((num) => {
    const base = num.replace(/\.0+$/, '');
    const esc = base.replace(/\./g, '\\.');
    const withCommas = base.replace(/\B(?=(\d{3})+(?!\d))/g, ',').replace(/\./g, '\\.');
    const re = new RegExp(`(?:${esc}|${withCommas})(?:\\.0+)?`);
    if (re.test(q)) return true;
    const asInt = Number(base);
    if (Number.isInteger(asInt) && asInt >= 0 && asInt < 100) {
      const spelled = spellInt(asInt);
      if (spelled && q.includes(spelled)) return true;
    }
    return false;
  });
}

/* ---------------- prompt ---------------- */

const SYSTEM_PROMPT = `You extract facts from SEC merger-proxy "Background of the Merger" sections for an M&A deal database.

Hard rules:
1. Use ONLY the provided text. Never use outside knowledge of the deal.
2. Every value must carry a "quote": a VERBATIM contiguous excerpt (20-300 chars) copied character-for-character from the provided text that states the fact. Do not paraphrase inside quotes, do not stitch fragments.
3. If the text does not state a fact, return null for it (or omit the row). Never estimate, never compute values the text does not state (a premium you would have to calculate yourself is NOT stated).
4. Numbers in "value" must appear in the quote (digits or spelled out).
5. Respond with a single JSON object, no markdown fences, no commentary.`;

function buildPrompt({ deal, backgroundText, needEnterpriseValue, documents, termsColumns }) {
  const docList = documents
    .map((d) => `  {"docId": ${d.id}, "date": ${JSON.stringify(d.date)}, "name": ${JSON.stringify(d.name)}, "type": ${JSON.stringify(d.type)}}`)
    .join('\n');
  const colList = termsColumns
    .map((c, i) => `  {"draftIndex": ${i}, "date": ${JSON.stringify(c.date)}, "label": ${JSON.stringify(c.label)}}`)
    .join('\n');

  return `Deal: ${deal.pm_acquirer} acquiring ${deal.pm_target} (announced ${deal.pm_announce_date}).

Extract the following from the Background text at the end of this message. Respond with JSON:

{
  "unaffectedPrice": {"value": <number>, "quote": "..."} | null,
      // the UNAFFECTED / undisturbed closing share price of ${deal.pm_target} stated in the text (per share, USD)
  "premium": {"value": <number>, "quote": "..."} | null,
      // the premium percentage STATED in the text (e.g. "a premium of approximately 41.8%"). null if the text never states a premium %.
  "matchingPeriodDays": {"value": <integer>, "quote": "..."} | null,
      // the match-right / matching period in business days stated for the definitive agreement
${needEnterpriseValue ? `  "enterpriseValue": {"value": "<e.g. 4.2B or 750M>", "quote": "..."} | null,
      // total transaction / enterprise value stated in the text (e.g. "approximately $11 billion"). Format value as a short string like "11B" or "505M". null if never stated.
` : ''}  "funnel": [
    {"stage": "parties_contacted" | "nda_cim" | "first_round_iois" | "second_round" | "final_offers", "count": <integer>, "quote": "..."}
  ],
      // ONLY counts the text states explicitly ("contacted 37 parties", "eight parties executed confidentiality agreements", "received three indications of interest"). Omit stages with no stated count.
  "documents": [
    {"docId": <number>, "openTerms": ["short term 1", "short term 2"], "quote": "..."}
  ],
      // For each document below, the open/negotiated terms the text discusses AROUND that document exchange (e.g. "Termination fee (2.5% vs 3.5%)", "Matching period", "MAC carve-outs"). 1-6 items, each under 60 chars. The quote must be the sentence(s) stating those terms. Omit docs where the text states no terms.
  "terms": [
    {"term": "Matching period" | "Exclusivity" | "MAC / financing condition",
     "values": [{"draftIndex": <number>, "value": "<short cell text>", "quote": "..."}]}
  ]
      // How each term stood at each draft column below, ONLY where the text states it for that stage of negotiation. Cell text under 40 chars (e.g. "4 vs 5 days", "Requested — denied", "None (committed)"). Omit columns the text is silent on.
}

Documents (for "documents"):
${docList || '  (none)'}

Draft columns (for "terms"):
${colList || '  (none)'}

BACKGROUND TEXT:
<<<
${backgroundText}
>>>`;
}

/* ---------------- response parsing ---------------- */

function parseJson(raw) {
  let s = String(raw || '').trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(s);
  if (fence) s = fence[1].trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('no JSON object in LLM response');
  return JSON.parse(s.slice(start, end + 1));
}

/* ---------------- merge with guards ---------------- */

const FUNNEL_STAGE_LABELS = {
  parties_contacted: 'Parties contacted',
  nda_cim: 'Confidentiality agreements / CIM',
  first_round_iois: 'First-round indications of interest',
  second_round: 'Invited to second round',
  final_offers: 'Final offers submitted',
};
const FUNNEL_STAGE_ORDER = ['parties_contacted', 'nda_cim', 'first_round_iois', 'second_round', 'final_offers'];
// deterministic-stage label a stated count replaces
const FUNNEL_REPLACES = {
  parties_contacted: 'Parties in the process',
  nda_cim: 'Confidentiality agreements signed',
  first_round_iois: 'Indications of interest received',
  final_offers: 'Final offers submitted',
};

/**
 * Apply one parsed enrichment payload to a deal object, guarding every value.
 * Mutates dealObject (fields + _provenance). Returns {applied, rejected}.
 */
function applyEnrichment({ dealObject, payload, backgroundText, sectionStart, filingVersionId, documents, termsColumns }) {
  const applied = [];
  const rejected = [];
  const prov = dealObject._provenance;

  const guard = (key, item, { numeric = true } = {}) => {
    if (!item || item.value === null || item.value === undefined) return null;
    const loc = locateQuote(backgroundText, item.quote);
    if (!loc) {
      rejected.push({ field: key, reason: 'quote not found verbatim in Background text' });
      return null;
    }
    if (numeric && !valueInQuote(item.value, backgroundText.slice(loc[0], loc[1]))) {
      rejected.push({ field: key, reason: 'value not present in cited quote' });
      return null;
    }
    return {
      value: item.value,
      provenance: {
        filing_version_id: filingVersionId,
        char_start: sectionStart + loc[0],
        char_end: sectionStart + loc[1],
        quote: backgroundText.slice(loc[0], loc[1]),
      },
    };
  };

  const setScalar = (key, item, assign) => {
    const ok = guard(key, item);
    if (!ok) {
      if (!prov[key]) prov[key] = { nullReason: 'not stated in the Background section' };
      return;
    }
    assign(ok.value);
    prov[key] = { ...(prov[key] || {}), ...ok.provenance };
    delete prov[key].nullReason;
    applied.push(key);
  };

  setScalar('unaffectedPrice', payload.unaffectedPrice, (v) => {
    dealObject.unaffectedPrice = Number(v);
    dealObject.metrics.unaffectedPrice = Number(v);
  });
  setScalar('premium', payload.premium, (v) => {
    dealObject.premium = Number(v);
    dealObject.metrics.premium = Number(v);
  });
  setScalar('matchingPeriodDays', payload.matchingPeriodDays, (v) => {
    dealObject.metrics.matchingPeriodDays = Number(v);
  });
  if (payload.enterpriseValue !== undefined && dealObject.enterpriseValue === null) {
    setScalar('enterpriseValue', payload.enterpriseValue, (v) => {
      dealObject.enterpriseValue = String(v);
      dealObject.metrics.enterpriseValue = String(v);
    });
  }

  // funnel stated counts
  for (const row of Array.isArray(payload.funnel) ? payload.funnel : []) {
    if (!FUNNEL_STAGE_LABELS[row.stage]) continue;
    const key = `funnel.${row.stage}`;
    const ok = guard(key, { value: row.count, quote: row.quote });
    if (!ok) continue;
    const label = FUNNEL_STAGE_LABELS[row.stage];
    const replaces = FUNNEL_REPLACES[row.stage];
    const existing = dealObject.funnel.find((s) => s.stage === label || s.stage === replaces);
    if (existing) {
      existing.stage = label;
      existing.count = Number(ok.value);
    } else {
      dealObject.funnel.push({ stage: label, count: Number(ok.value), _order: FUNNEL_STAGE_ORDER.indexOf(row.stage) });
    }
    prov[key] = ok.provenance;
    applied.push(key);
  }
  // re-sort funnel into canonical order, keep "Selected bidder" last
  const orderOf = (s) => {
    const i = FUNNEL_STAGE_ORDER.findIndex((k) => FUNNEL_STAGE_LABELS[k] === s.stage || FUNNEL_REPLACES[k] === s.stage);
    if (s.stage === 'Selected bidder') return 99;
    return i === -1 ? 50 : i;
  };
  dealObject.funnel.sort((a, b) => orderOf(a) - orderOf(b));
  for (const s of dealObject.funnel) delete s._order;

  // per-document openTerms
  const docById = new Map(documents.map((d) => [d.id, d]));
  for (const row of Array.isArray(payload.documents) ? payload.documents : []) {
    const doc = docById.get(row.docId);
    if (!doc || !Array.isArray(row.openTerms) || !row.openTerms.length) continue;
    const key = `documents[${row.docId}].openTerms`;
    const ok = guard(key, { value: row.openTerms.join(' | '), quote: row.quote }, { numeric: false });
    if (!ok) continue;
    const terms = row.openTerms.filter((t) => typeof t === 'string' && t.length <= 80).slice(0, 6);
    if (!terms.length) continue;
    const exported = dealObject.documents.find((d) => d.id === row.docId);
    if (!exported) continue;
    exported.openTerms = terms;
    prov[key] = ok.provenance;
    applied.push(key);
  }

  // terms-evolution enriched rows
  if (dealObject.termsEvolution && Array.isArray(payload.terms)) {
    const nCols = dealObject.termsEvolution.drafts.length;
    for (const row of payload.terms) {
      if (!row || typeof row.term !== 'string' || !Array.isArray(row.values)) continue;
      const values = new Array(nCols).fill('—');
      let any = false;
      for (const cell of row.values) {
        const i = Number(cell && cell.draftIndex);
        if (!Number.isInteger(i) || i < 0 || i >= nCols) continue;
        if (typeof cell.value !== 'string' || !cell.value.trim() || cell.value.length > 60) continue;
        const key = `termsEvolution.${row.term}[${i}]`;
        const ok = guard(key, cell);
        if (!ok) continue;
        values[i] = cell.value.trim();
        prov[key] = ok.provenance;
        any = true;
      }
      if (any) {
        const existing = dealObject.termsEvolution.terms.find((t) => t.term === row.term);
        if (existing) {
          existing.values = existing.values.map((v, i) => (values[i] !== '—' ? values[i] : v));
        } else {
          dealObject.termsEvolution.terms.push({ term: row.term, values });
        }
        applied.push(`termsEvolution.${row.term}`);
      }
    }
  }

  return { applied, rejected };
}

/* ---------------- driver ---------------- */

/**
 * Run the enrichment pass for one deal. Returns {applied, rejected, skipped}.
 * @param {object} args {bundle, dealObject, documents, backend}
 */
async function enrichDealObject({ bundle, dealObject, documents, backend }) {
  const section = await getSectionView(bundle.deal.deal_id, 'background', bundle);
  if (!section.found) {
    return { applied: [], rejected: [], skipped: `Background section unavailable: ${section.reason}` };
  }
  const termsColumns = dealObject.termsEvolution
    ? dealObject.termsEvolution.dates.map((date, i) => ({ date, label: dealObject.termsEvolution.drafts[i] }))
    : [];
  // v2 lineage rows carry agreementType/versionKind; v1 rows the old type
  // register. Terms discussion clusters around merger-agreement versions and
  // process letters.
  const enrichableDocs = documents.filter((d) =>
    d.agreementType
      ? ['merger_agreement', 'process_letter'].includes(d.agreementType)
      : ['Draft', 'Mark-up', 'CIM', 'Process Letter', 'Definitive Agreement'].includes(d.type)
  );
  const prompt = buildPrompt({
    deal: bundle.deal,
    backgroundText: section.text,
    needEnterpriseValue: dealObject.enterpriseValue === null,
    documents: enrichableDocs,
    termsColumns,
  });
  const raw = await backend.complete({ system: SYSTEM_PROMPT, prompt });
  const payload = parseJson(raw);
  const result = applyEnrichment({
    dealObject,
    payload,
    backgroundText: section.text,
    sectionStart: section.range[0],
    filingVersionId: section.filingVersionId,
    documents: enrichableDocs,
    termsColumns,
  });
  return { ...result, skipped: null };
}

module.exports = {
  enrichDealObject,
  applyEnrichment,
  locateQuote,
  valueInQuote,
  buildPrompt,
  parseJson,
  SYSTEM_PROMPT,
};
