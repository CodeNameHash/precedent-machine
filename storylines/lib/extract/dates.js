// Date normalization for WP3. Stores the original date_expression verbatim
// and normalizes to date_start/date_end deterministically in code — the LLM's
// ISO dates are cross-checked, never trusted blind.

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

const MONTH_RE = MONTHS.join('|');

function pad(n) {
  return String(n).padStart(2, '0');
}

function iso(y, m, d) {
  return `${y}-${pad(m)}-${pad(d)}`;
}

function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * Parse a verbatim date expression into an ISO {start, end} range.
 * Handles: "February 19, 2025" | "19 February 2025" | "February 2025" |
 * "early/mid/late April 2015" | "2015" | "the week of March 3, 2025".
 * @param {string} expr
 * @returns {{start: string, end: string}|null}
 */
function parseDateExpression(expr) {
  if (!expr) return null;
  const s = String(expr).toLowerCase().replace(/\s+/g, ' ').trim();

  // Month D, YYYY (optionally "the week of ...")
  let m = s.match(new RegExp(`(${MONTH_RE}) (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})`));
  if (m) {
    const mo = MONTHS.indexOf(m[1]) + 1;
    const d = iso(parseInt(m[3], 10), mo, parseInt(m[2], 10));
    if (/week of/.test(s)) {
      const end = new Date(`${d}T00:00:00Z`);
      end.setUTCDate(end.getUTCDate() + 6);
      return { start: d, end: iso(end.getUTCFullYear(), end.getUTCMonth() + 1, end.getUTCDate()) };
    }
    return { start: d, end: d };
  }

  // D Month YYYY
  m = s.match(new RegExp(`(\\d{1,2}) (${MONTH_RE}),? (\\d{4})`));
  if (m) {
    const mo = MONTHS.indexOf(m[2]) + 1;
    const d = iso(parseInt(m[3], 10), mo, parseInt(m[1], 10));
    return { start: d, end: d };
  }

  // early/mid/late Month YYYY, or Month YYYY
  m = s.match(new RegExp(`(early|mid-?|late)? ?(${MONTH_RE}) (\\d{4})`));
  if (m) {
    const y = parseInt(m[3], 10);
    const mo = MONTHS.indexOf(m[2]) + 1;
    const last = daysInMonth(y, mo);
    if (m[1] === 'early') return { start: iso(y, mo, 1), end: iso(y, mo, 10) };
    if (m[1] && m[1].startsWith('mid')) return { start: iso(y, mo, 11), end: iso(y, mo, 20) };
    if (m[1] === 'late') return { start: iso(y, mo, 21), end: iso(y, mo, last) };
    return { start: iso(y, mo, 1), end: iso(y, mo, last) };
  }

  // bare year
  m = s.match(/\b(19|20)(\d{2})\b/);
  if (m) {
    const y = parseInt(m[1] + m[2], 10);
    return { start: iso(y, 1, 1), end: iso(y, 12, 31) };
  }

  return null;
}

/**
 * Textual renderings of an ISO date for the date-in-span guard check
 * ("February 19, 2025", "February 19", "19 February 2025", "2025").
 * @param {string} isoDate YYYY-MM-DD
 * @returns {string[]}
 */
function renderDateStrings(isoDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate || '');
  if (!m) return [];
  const y = m[1];
  const monthName = MONTHS[parseInt(m[2], 10) - 1];
  const cap = monthName.charAt(0).toUpperCase() + monthName.slice(1);
  const d = String(parseInt(m[3], 10));
  const out = [
    `${cap} ${d}, ${y}`,
    `${cap} ${d} ${y}`,
    `${cap} ${d}`,
    `${d} ${cap} ${y}`,
  ];
  // Month/year renderings only for range boundaries (day 1 / month end) —
  // normalized month or year ranges. A specific mid-month date must not pass
  // the guard off a bare year mention.
  if (d === '1') out.push(`${cap} ${y}`, y);
  if (parseInt(m[3], 10) === daysInMonth(parseInt(y, 10), parseInt(m[2], 10))) out.push(`${cap} ${y}`, y);
  return out;
}

module.exports = { parseDateExpression, renderDateStrings, MONTHS };
