const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const Ajv2020 = require('ajv/dist/2020').default;
const addFormats = require('ajv-formats');

function sha256(bytes) {
  return `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertSafeInteger(value, label) {
  assert(Number.isSafeInteger(value), `${label} must be a safe integer`);
}

function validateWithSchema(schema, value, label) {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  if (!validate(value)) {
    throw new Error(`${label} schema validation failed: ${JSON.stringify(validate.errors)}`);
  }
}

function resolveRepoPath(rootDir, relativePath, label) {
  assert(typeof relativePath === 'string' && relativePath.length > 0, `${label} path is required`);
  assert(!path.isAbsolute(relativePath), `${label} path must be repository-relative`);
  const resolved = path.resolve(rootDir, relativePath);
  const relative = path.relative(rootDir, resolved);
  assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), `${label} path escapes repository root`);
  return resolved;
}

function readBoundArtifact(rootDir, reference, label) {
  assert(reference && typeof reference === 'object', `${label} reference is required`);
  const resolved = resolveRepoPath(rootDir, reference.path, `${label}`);
  const realRoot = fs.realpathSync(rootDir);
  const realResolved = fs.realpathSync(resolved);
  const realRelative = path.relative(realRoot, realResolved);
  assert(realRelative && !realRelative.startsWith('..') && !path.isAbsolute(realRelative), `${label} path escapes repository root via symlink`);
  const stats = fs.statSync(realResolved);
  assert(stats.isFile(), `${label} path must be a regular file`);
  const bytes = fs.readFileSync(resolved);
  const digest = sha256(bytes);
  assert(digest === reference.digest, `${label} digest must match current bytes`);
  return { path: reference.path, resolved, realResolved, bytes, value: JSON.parse(bytes.toString('utf8')) };
}

function getManifestRowsByTransaction(rows) {
  const grouped = new Map();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const transactionId = row.transaction_id;
    if (typeof transactionId !== 'string' || transactionId.length === 0) continue;
    if (!grouped.has(transactionId)) grouped.set(transactionId, []);
    grouped.get(transactionId).push(row);
  }
  return grouped;
}

function getRowId(row) {
  if (typeof row.row_id === 'string' && row.row_id.length > 0) return row.row_id;
  if (typeof row.source_id === 'string' && row.source_id.length > 0) return row.source_id;
  if (typeof row.gap_id === 'string' && row.gap_id.length > 0) return row.gap_id;
  return null;
}

function getRowKind(row) {
  if (row.row_kind === 'selected_source' || row.row_kind === 'reviewed_gap') return row.row_kind;
  if (row.review_outcome === 'included') return 'selected_source';
  if (typeof row.gap_type === 'string' && row.gap_type.length > 0) return 'reviewed_gap';
  return null;
}

function isAdmittedSelectedSource(row) {
  return getRowKind(row) === 'selected_source' && row.review_outcome !== 'excluded' && row.review_outcome !== 'duplicate' && row.review_outcome !== 'wrong_deal';
}

function isReviewedGap(row) {
  return getRowKind(row) === 'reviewed_gap' && typeof row.gap_type === 'string' && row.gap_type.length > 0;
}

function validatePerDealAgainstManifest(row, manifestRows) {
  assert(Array.isArray(manifestRows) && manifestRows.length > 0, `W6A pilot ${row.transaction_id} must retain non-empty manifest rows`);
  const rowIds = new Set();
  const selectedRows = [];
  const gapRows = [];
  const rowsById = new Map();
  for (const manifestRow of manifestRows) {
    const rowId = getRowId(manifestRow);
    assert(rowId, `W6A pilot manifest row for ${row.transaction_id} must expose row_id, source_id or gap_id`);
    assert(!rowsById.has(rowId), `W6A pilot manifest row IDs must be unique within ${row.transaction_id}`);
    rowsById.set(rowId, manifestRow);
    rowIds.add(rowId);
    if (isAdmittedSelectedSource(manifestRow)) selectedRows.push(manifestRow);
    if (isReviewedGap(manifestRow)) gapRows.push(manifestRow);
  }

  assert(selectedRows.length > 0, `W6A pilot ${row.transaction_id} must retain at least one admitted selected source row`);
  assert(selectedRows.length + gapRows.length === manifestRows.length, `W6A pilot ${row.transaction_id} must not use thin manifest rows without selected-source or reviewed-gap typing`);
  assert(row.manifest_row_count === manifestRows.length, `W6A pilot ${row.transaction_id} manifest_row_count is stale`);
  assert(row.selected_document_count === selectedRows.length, `W6A pilot ${row.transaction_id} selected_document_count must equal admitted selected source rows`);
  assert(row.selected_document_count > 0, `W6A pilot ${row.transaction_id} selected_document_count must be positive`);
  assert(row.candidate_document_count >= row.selected_document_count, `W6A pilot ${row.transaction_id} candidate_document_count must cover selected documents`);

  const selectedIds = new Set(selectedRows.map((item) => getRowId(item)));
  const openedIds = new Set();
  for (const evidence of row.opened_and_checked_evidence) {
    assert(selectedIds.has(evidence.manifest_row_id), `W6A pilot ${row.transaction_id} opened-and-checked evidence must reference an admitted selected source row`);
    assert(evidence.checked_by === row.operator_id, `W6A pilot ${row.transaction_id} opened-and-checked evidence must name the operator`);
    openedIds.add(evidence.manifest_row_id);
  }
  assert(row.opened_and_checked_document_count === selectedRows.length, `W6A pilot ${row.transaction_id} opened_and_checked_document_count must equal admitted selected source rows`);
  assert(openedIds.size === selectedRows.length, `W6A pilot ${row.transaction_id} must show opened-and-checked evidence for every selected document`);

  const coveredRoles = new Set();
  for (const coverage of row.expected_role_coverage) {
    assert(!coveredRoles.has(coverage.expected_role_id), `W6A pilot ${row.transaction_id} expected_role_coverage must not repeat an expected role`);
    coveredRoles.add(coverage.expected_role_id);
    for (const manifestRowId of coverage.manifest_row_ids) {
      assert(rowIds.has(manifestRowId), `W6A pilot ${row.transaction_id} expected_role_coverage references an unknown manifest row`);
      const manifestRow = rowsById.get(manifestRowId);
      assert(manifestRow.expected_role_id === coverage.expected_role_id, `W6A pilot ${row.transaction_id} expected_role_coverage must match manifest expected_role_id`);
      if (coverage.coverage_type === 'selected_source') {
        assert(isAdmittedSelectedSource(manifestRow), `W6A pilot ${row.transaction_id} expected_role_coverage selected_source must reference admitted selected rows`);
      } else {
        assert(isReviewedGap(manifestRow), `W6A pilot ${row.transaction_id} expected_role_coverage reviewed_gap must reference typed reviewed gaps`);
      }
    }
  }

  const manifestExpectedRoles = new Set(manifestRows.map((item) => item.expected_role_id).filter((value) => typeof value === 'string' && value.length > 0));
  assert(manifestExpectedRoles.size > 0, `W6A pilot ${row.transaction_id} manifest rows must expose expected_role_id values`);
  assert(coveredRoles.size === manifestExpectedRoles.size, `W6A pilot ${row.transaction_id} expected_role_coverage must reconcile to manifest expected roles`);

  assert(row.second_review.reviewed_by === row.reviewer_id, `W6A pilot ${row.transaction_id} second_review must name the second reviewer`);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function ceilDiv(minutes, focusedMinutesPerDay) {
  return Math.ceil(minutes / focusedMinutesPerDay);
}

function buildCanonicalReceiptPayload(receipt) {
  const copy = JSON.parse(JSON.stringify(receipt));
  delete copy.receipt_id;
  return copy;
}

function recomputeDerivedEstimates({ roadmap, receipt, operatorMedian, operatorMax, reviewerMedian, reviewerMax, combinedTotal }) {
  const focused = receipt.focused_minutes_per_day;
  const w6a = roadmap.workstreams.find((row) => row.id === 'W6A');
  assert(w6a, 'ROADMAP missing W6A');
  const childById = new Map((w6a.children || []).map((child) => [child.id, child]));
  const w6a1 = childById.get('W6A-1');
  const w6a2 = childById.get('W6A-2');
  const w6a3a = childById.get('W6A-3A');
  const w6a4a = childById.get('W6A-4A');
  const w6a5 = childById.get('W6A-5');
  const w6a6 = childById.get('W6A-6');
  assert(w6a1 && w6a2 && w6a3a && w6a4a && w6a5 && w6a6, 'ROADMAP missing W6A child rows needed for pilot estimate calculation');
  assert(Number.isInteger(w6a1.min_days) && Number.isInteger(w6a1.max_days), 'W6A-1 must have numeric range');
  assert(Number.isInteger(w6a2.min_days) && Number.isInteger(w6a2.max_days), 'W6A-2 must have numeric range');
  assert(Number.isInteger(w6a3a.min_days) && Number.isInteger(w6a3a.max_days), 'W6A-3A must have numeric range');
  assert(Number.isInteger(w6a4a.min_days) && Number.isInteger(w6a4a.max_days), 'W6A-4A must have numeric range');
  assert(Number.isInteger(w6a5.min_days) && Number.isInteger(w6a5.max_days), 'W6A-5 must have numeric range');
  assert(Number.isInteger(w6a6.min_days) && Number.isInteger(w6a6.max_days), 'W6A-6 must have numeric range');
  assertSafeInteger(focused, 'W6A pilot focused_minutes_per_day');
  assertSafeInteger(w6a1.min_days, 'W6A-1 min_days');
  assertSafeInteger(w6a1.max_days, 'W6A-1 max_days');
  assertSafeInteger(w6a2.min_days, 'W6A-2 min_days');
  assertSafeInteger(w6a2.max_days, 'W6A-2 max_days');
  assertSafeInteger(w6a3a.min_days, 'W6A-3A min_days');
  assertSafeInteger(w6a3a.max_days, 'W6A-3A max_days');
  assertSafeInteger(w6a4a.min_days, 'W6A-4A min_days');
  assertSafeInteger(w6a4a.max_days, 'W6A-4A max_days');
  assertSafeInteger(w6a5.min_days, 'W6A-5 min_days');
  assertSafeInteger(w6a5.max_days, 'W6A-5 max_days');
  assertSafeInteger(w6a6.min_days, 'W6A-6 min_days');
  assertSafeInteger(w6a6.max_days, 'W6A-6 max_days');

  const w6a3pMin = ceilDiv(combinedTotal, focused);
  const w6a3pMax = w6a3pMin;
  const w6a3Min = ceilDiv(45 * operatorMedian, focused);
  const w6a3Max = ceilDiv(45 * operatorMax, focused);
  const w6a4Min = ceilDiv(45 * reviewerMedian, focused);
  const w6a4Max = ceilDiv(45 * reviewerMax, focused);
  const parentMin = Math.max(w6a1.min_days, w6a2.min_days) + w6a3pMin + w6a3Min + w6a3a.min_days + w6a4Min + w6a4a.min_days + w6a5.min_days + w6a6.min_days;
  const parentMax = Math.max(w6a1.max_days, w6a2.max_days) + w6a3pMax + w6a3Max + w6a3a.max_days + w6a4Max + w6a4a.max_days + w6a5.max_days + w6a6.max_days;

  return {
    w6a_3p_min_days: w6a3pMin,
    w6a_3p_max_days: w6a3pMax,
    w6a_3_min_days: w6a3Min,
    w6a_3_max_days: w6a3Max,
    w6a_4_min_days: w6a4Min,
    w6a_4_max_days: w6a4Max,
    w6a_parent_min_days: parentMin,
    w6a_parent_max_days: parentMax
  };
}

function validateW6AManifestPilot(rootDir, receiptPath) {
  const schema = readJson(path.join(rootDir, 'docs/reports/w6a-manifest-pilot.schema.json'));
  const roadmap = readJson(path.join(rootDir, 'docs/core/ROADMAP.json'));
  const receiptFile = resolveRepoPath(rootDir, receiptPath, 'W6A pilot receipt');
  const receiptBytes = fs.readFileSync(receiptFile);
  const receipt = JSON.parse(receiptBytes.toString('utf8'));
  validateWithSchema(schema, receipt, 'W6A pilot receipt');

  const canonicalPayload = buildCanonicalReceiptPayload(receipt);
  assert(receipt.receipt_id === sha256(Buffer.from(`${JSON.stringify(canonicalPayload, null, 2)}\n`)), 'W6A pilot receipt_id must match canonical receipt payload without receipt_id');

  const ledger = readBoundArtifact(rootDir, receipt.fixed_50_ledger, 'W6A pilot fixed_50_ledger');
  const manifest = readBoundArtifact(rootDir, receipt.manifest, 'W6A pilot manifest');
  const ledgerRows = Array.isArray(ledger.value.rows) ? ledger.value.rows : ledger.value;
  assert(Array.isArray(ledgerRows), 'W6A pilot fixed_50_ledger must be a row array or { rows } object');
  const ledgerIds = ledgerRows.map((row) => row.transaction_id);
  assert(ledgerIds.length === 50, 'W6A pilot fixed_50_ledger must contain exactly 50 rows');
  assert(new Set(ledgerIds).size === 50, 'W6A pilot fixed_50_ledger transaction IDs must be unique');

  const pilotIds = receipt.pilot_transaction_ids;
  assert(new Set(pilotIds).size === 5, 'W6A pilot receipt must bind exactly 5 unique pilot transaction IDs');
  for (const id of pilotIds) assert(ledgerIds.includes(id), 'W6A pilot transaction IDs must all exist in the fixed 50 ledger');

  const manifestRows = Array.isArray(manifest.value.rows) ? manifest.value.rows : manifest.value;
  assert(Array.isArray(manifestRows), 'W6A pilot manifest must be a row array or { rows } object');
  const manifestRowsByTransaction = getManifestRowsByTransaction(manifestRows);
  const manifestIds = manifestRows.map((row) => row.transaction_id);
  for (const id of pilotIds) {
    assert(manifestIds.includes(id), `W6A pilot manifest must retain transaction ${id}`);
  }

  const coverageIds = Object.values(receipt.path_class_coverage);
  for (const id of coverageIds) assert(pilotIds.includes(id), 'W6A pilot path_class_coverage must use only retained pilot transaction IDs');

  assert(receipt.per_deal.length === 5, 'W6A pilot per_deal must contain exactly 5 rows');
  const perDealIds = receipt.per_deal.map((row) => row.transaction_id);
  assert(new Set(perDealIds).size === 5, 'W6A pilot per_deal transaction IDs must be unique');
  assert(pilotIds.every((id) => perDealIds.includes(id)), 'W6A pilot per_deal must match pilot_transaction_ids exactly');

  const operatorMinutes = [];
  const reviewerMinutes = [];
  let operatorTotal = 0;
  let reviewerTotal = 0;
  for (const row of receipt.per_deal) {
    assert(row.operator_id !== row.reviewer_id, `W6A pilot per_deal ${row.transaction_id} reviewer must differ from operator`);
    assertSafeInteger(row.operator_active_minutes, `W6A pilot per_deal ${row.transaction_id} operator_active_minutes`);
    assertSafeInteger(row.reviewer_active_minutes, `W6A pilot per_deal ${row.transaction_id} reviewer_active_minutes`);
    assertSafeInteger(row.candidate_document_count, `W6A pilot per_deal ${row.transaction_id} candidate_document_count`);
    assertSafeInteger(row.manifest_row_count, `W6A pilot per_deal ${row.transaction_id} manifest_row_count`);
    assertSafeInteger(row.selected_document_count, `W6A pilot per_deal ${row.transaction_id} selected_document_count`);
    assertSafeInteger(row.opened_and_checked_document_count, `W6A pilot per_deal ${row.transaction_id} opened_and_checked_document_count`);
    validatePerDealAgainstManifest(row, manifestRowsByTransaction.get(row.transaction_id) || []);
    operatorMinutes.push(row.operator_active_minutes);
    reviewerMinutes.push(row.reviewer_active_minutes);
    operatorTotal += row.operator_active_minutes;
    reviewerTotal += row.reviewer_active_minutes;
  }
  assertSafeInteger(operatorTotal, 'W6A pilot operator active minutes total');
  assertSafeInteger(reviewerTotal, 'W6A pilot reviewer active minutes total');
  const operatorMedian = median(operatorMinutes);
  const operatorMax = Math.max(...operatorMinutes);
  const reviewerMedian = median(reviewerMinutes);
  const reviewerMax = Math.max(...reviewerMinutes);
  const combinedTotal = operatorTotal + reviewerTotal;
  assertSafeInteger(combinedTotal, 'W6A pilot combined active minutes total');

  const metrics = receipt.derived_metrics;
  assert(metrics.operator_median_minutes === operatorMedian, 'W6A pilot derived operator median is stale');
  assert(metrics.operator_max_minutes === operatorMax, 'W6A pilot derived operator max is stale');
  assert(metrics.reviewer_median_minutes === reviewerMedian, 'W6A pilot derived reviewer median is stale');
  assert(metrics.reviewer_max_minutes === reviewerMax, 'W6A pilot derived reviewer max is stale');
  assert(metrics.operator_active_minutes_total === operatorTotal, 'W6A pilot derived operator total is stale');
  assert(metrics.reviewer_active_minutes_total === reviewerTotal, 'W6A pilot derived reviewer total is stale');
  assert(metrics.combined_active_minutes_total === combinedTotal, 'W6A pilot derived combined total is stale');

  const estimates = recomputeDerivedEstimates({ roadmap, receipt, operatorMedian, operatorMax, reviewerMedian, reviewerMax, combinedTotal });
  for (const [key, value] of Object.entries(estimates)) {
    assert(receipt.derived_estimates[key] === value, `W6A pilot derived estimate ${key} is stale`);
  }

  return { receipt, estimates };
}

if (require.main === module) {
  const receiptPath = process.argv[2];
  if (!receiptPath) {
    console.error('Usage: node scripts/validate-w6a-manifest-pilot.js <receipt-path>');
    process.exit(1);
  }
  try {
    validateW6AManifestPilot(path.resolve(__dirname, '..'), receiptPath);
    console.log(`OK ${receiptPath}`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = {
  recomputeDerivedEstimates,
  validateW6AManifestPilot
};
