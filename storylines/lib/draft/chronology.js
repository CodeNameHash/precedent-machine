// Chronology input handling. Attorneys paste free-form text (bullets, dated
// notes, a pasted table). We split into numbered lines; line numbers are
// 1-based positions in the ORIGINAL text (blank lines counted, not listed) so
// "Line 47" means the same thing to the attorney and to the tool.

function splitChronology(text) {
  const out = [];
  const rawLines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < rawLines.length; i += 1) {
    const stripped = rawLines[i]
      .replace(/^\s*(?:[-*•‣▪]|\d+[.)]\s|\(\d+\)\s)\s*/, '') // bullet / list markers
      .trim();
    if (!stripped) continue;
    out.push({ line_no: i + 1, text: stripped, raw: rawLines[i] });
  }
  return out;
}

/** Map line_no -> line for O(1) citation resolution. */
function lineMap(lines) {
  const m = new Map();
  for (const l of lines) m.set(l.line_no, l);
  return m;
}

module.exports = { splitChronology, lineMap };
