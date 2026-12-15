// Ticker resolution via SEC company_tickers_exchange.json — the only external
// fetch the exporter is allowed. Target ticker resolves by CIK (from the
// deal's target-scope filing); acquirer best-effort by CIK when we hold an
// acquirer-scope filing, else by name. Delisted issuers (older deals) are not
// in the SEC file — those resolve to null, never guessed.

const TICKERS_URL = 'https://www.sec.gov/files/company_tickers_exchange.json';

const EXCHANGE_LABELS = { NYSE: 'NYSE', Nasdaq: 'Nasdaq', CBOE: 'CBOE', OTC: 'OTC' };

async function fetchTickerTable() {
  const res = await fetch(TICKERS_URL, {
    headers: { 'User-Agent': process.env.SEC_USER_AGENT || 'deal-storylines exporter' },
  });
  if (!res.ok) throw new Error(`SEC tickers fetch failed: ${res.status}`);
  const json = await res.json();
  const idx = Object.fromEntries(json.fields.map((f, i) => [f, i]));
  return json.data.map((row) => ({
    cik: String(row[idx.cik]),
    name: String(row[idx.name] || ''),
    ticker: String(row[idx.ticker] || ''),
    exchange: row[idx.exchange] ? String(row[idx.exchange]) : null,
  }));
}

function formatTicker(row) {
  if (!row || !row.ticker) return null;
  const ex = row.exchange && EXCHANGE_LABELS[row.exchange] ? EXCHANGE_LABELS[row.exchange] : row.exchange;
  return ex ? `${ex}: ${row.ticker}` : row.ticker;
}

const NAME_SUFFIX_RE =
  /[,.]?\s*\b(inc|incorporated|corp|corporation|co|company|holdings?|group|plc|ltd|llc|lp|trust|realty trust)\b\.?/gi;

function normalizeName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(NAME_SUFFIX_RE, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function byCik(table, cik) {
  if (!cik) return null;
  const clean = String(cik).replace(/^0+/, '');
  const rows = table.filter((r) => r.cik === clean);
  if (!rows.length) return null;
  // prefer the shortest ticker (primary listing over warrants/units)
  rows.sort((a, b) => a.ticker.length - b.ticker.length);
  return rows[0];
}

function byName(table, name) {
  const norm = normalizeName(name);
  if (norm.length < 3) return null;
  const exact = table.filter((r) => normalizeName(r.name) === norm);
  if (exact.length) {
    exact.sort((a, b) => a.ticker.length - b.ticker.length);
    return exact[0];
  }
  // unambiguous prefix match only — never guess between multiple issuers
  const prefix = table.filter((r) => {
    const rn = normalizeName(r.name);
    return rn.startsWith(norm) || norm.startsWith(rn);
  });
  const distinct = new Set(prefix.map((r) => r.cik));
  if (distinct.size === 1) {
    prefix.sort((a, b) => a.ticker.length - b.ticker.length);
    return prefix[0];
  }
  return null;
}

/**
 * Resolve {target, acquirer} display tickers ("NYSE: HCP") for a bundle.
 * @param {Array} table fetchTickerTable() output
 * @param {object} bundle getDealBundle output
 */
function resolveTickers(table, bundle) {
  const targetFiling = (bundle.filings || []).find((f) => f.filing_scope === 'target');
  const acquirerFiling = (bundle.filings || []).find((f) => f.filing_scope === 'acquirer');
  const target =
    byCik(table, targetFiling && targetFiling.cik) || byName(table, bundle.deal.pm_target);
  const acquirer =
    byCik(table, acquirerFiling && acquirerFiling.cik) || byName(table, bundle.deal.pm_acquirer);
  return { target: formatTicker(target), acquirer: formatTicker(acquirer) };
}

module.exports = { fetchTickerTable, resolveTickers, formatTicker, byCik, byName, normalizeName };
