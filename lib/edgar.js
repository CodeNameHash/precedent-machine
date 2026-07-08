// EDGAR client. Spec: docs/spec/wp/WP2-ingest.md "Fetch pipeline".
//
// Deviation from spec: the spec calls for a shared Redis token bucket at
// 8 req/s across all workers. There is no Redis in this stack yet; ingest
// runs single-process, so this is an in-process token bucket at a
// conservative 5 req/s. If multi-worker ingest lands, move the bucket to
// shared state before scaling out.

const MAX_RPS = 5;

let tokens = MAX_RPS;
let lastRefill = Date.now();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function takeToken() {
  for (;;) {
    const now = Date.now();
    tokens = Math.min(MAX_RPS, tokens + ((now - lastRefill) / 1000) * MAX_RPS);
    lastRefill = now;
    if (tokens >= 1) {
      tokens -= 1;
      return;
    }
    await sleep(Math.ceil(((1 - tokens) / MAX_RPS) * 1000));
  }
}

function userAgent() {
  const ua = process.env.SEC_USER_AGENT;
  if (!ua) throw new Error('SEC_USER_AGENT is required for all EDGAR requests');
  return ua;
}

async function edgarFetch(url, { retries = 3 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    await takeToken();
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': userAgent(), 'Accept-Encoding': 'gzip, deflate' },
      });
      if (res.status === 429 || res.status === 503) {
        lastErr = new Error(`EDGAR ${res.status} for ${url}`);
        await sleep(2000 * (attempt + 1));
        continue;
      }
      if (!res.ok) throw new Error(`EDGAR ${res.status} for ${url}`);
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt === retries) break;
      await sleep(1000 * (attempt + 1));
    }
  }
  throw lastErr;
}

async function fetchText(url) {
  const res = await edgarFetch(url);
  return res.text();
}

async function fetchJson(url) {
  const res = await edgarFetch(url);
  return res.json();
}

function padCik(cik) {
  return String(cik).replace(/^0+/, '').padStart(10, '0');
}

async function getSubmissions(cik) {
  return fetchJson(`https://data.sec.gov/submissions/CIK${padCik(cik)}.json`);
}

/**
 * Enumerate filings from a submissions payload (recent window).
 * @param {object} submissions
 * @param {{formTypes?: string[]}} [opts]
 * @returns {Array<{formType: string, accessionNumber: string, filingDate: string, primaryDocument: string}>}
 */
function listFilings(submissions, { formTypes } = {}) {
  const r = submissions.filings && submissions.filings.recent;
  if (!r) return [];
  const out = [];
  for (let i = 0; i < r.form.length; i += 1) {
    if (formTypes && !formTypes.includes(r.form[i])) continue;
    out.push({
      formType: r.form[i],
      accessionNumber: r.accessionNumber[i],
      filingDate: r.filingDate[i],
      primaryDocument: r.primaryDocument[i],
    });
  }
  return out;
}

function primaryDocumentUrl(cik, accessionNumber, primaryDocument) {
  const cikNum = String(cik).replace(/^0+/, '');
  const accNoDashes = accessionNumber.replace(/-/g, '');
  return `https://www.sec.gov/Archives/edgar/data/${cikNum}/${accNoDashes}/${primaryDocument}`;
}

module.exports = {
  edgarFetch,
  fetchText,
  fetchJson,
  getSubmissions,
  listFilings,
  primaryDocumentUrl,
  padCik,
  MAX_RPS,
};
