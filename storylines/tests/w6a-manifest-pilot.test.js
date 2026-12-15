const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { validateW6AManifestPilot } = require('../scripts/validate-w6a-manifest-pilot');

function sha256(bytes) {
  return `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const bytes = Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
  fs.writeFileSync(file, bytes);
  return bytes;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function withReceiptId(value) {
  const receipt = JSON.parse(JSON.stringify(value));
  delete receipt.receipt_id;
  receipt.receipt_id = sha256(Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`));
  return receipt;
}

function writeReceipt(root, receiptPath, receipt) {
  writeJson(path.join(root, receiptPath), withReceiptId(receipt));
}

function buildManifestRows(pilotIds, allDealIds) {
  const rows = [];
  for (const transactionId of allDealIds) {
    if (!pilotIds.includes(transactionId)) {
      rows.push({
        row_id: `${transactionId}-summary-gap`,
        transaction_id: transactionId,
        expected_role_id: 'proxy_or_equivalent',
        row_kind: 'reviewed_gap',
        gap_id: `${transactionId}-summary-gap`,
        gap_type: 'not_started'
      });
      continue;
    }

    const pilotIndex = pilotIds.indexOf(transactionId);
    rows.push({
      row_id: `${transactionId}-proxy`,
      source_id: `${transactionId}-proxy`,
      transaction_id: transactionId,
      expected_role_id: 'proxy_or_equivalent',
      row_kind: 'selected_source',
      review_outcome: 'included'
    });

    if (pilotIndex !== 3) {
      rows.push({
        row_id: `${transactionId}-merger-agreement`,
        source_id: `${transactionId}-merger-agreement`,
        transaction_id: transactionId,
        expected_role_id: 'merger_agreement',
        row_kind: 'selected_source',
        review_outcome: 'included'
      });
    }

    if (pilotIndex === 1) {
      rows.push({
        row_id: `${transactionId}-offer`,
        source_id: `${transactionId}-offer`,
        transaction_id: transactionId,
        expected_role_id: 'tender_offer',
        row_kind: 'selected_source',
        review_outcome: 'included'
      });
    }

    if (pilotIndex === 2) {
      rows.push({
        row_id: `${transactionId}-s4`,
        source_id: `${transactionId}-s4`,
        transaction_id: transactionId,
        expected_role_id: 'registration_statement',
        row_kind: 'selected_source',
        review_outcome: 'included'
      });
    }

    if (pilotIndex === 4) {
      rows.push({
        row_id: `${transactionId}-amendment-gap`,
        transaction_id: transactionId,
        expected_role_id: 'post_signing_amendment',
        row_kind: 'reviewed_gap',
        gap_id: `${transactionId}-amendment-gap`,
        gap_type: 'missing_expected_document'
      });
    }
  }
  return rows;
}

function buildPerDeal(pilotIds, manifestRows) {
  const byTransaction = new Map();
  for (const row of manifestRows) {
    if (!byTransaction.has(row.transaction_id)) byTransaction.set(row.transaction_id, []);
    byTransaction.get(row.transaction_id).push(row);
  }

  return pilotIds.map((transactionId, index) => {
    const transactionRows = byTransaction.get(transactionId);
    const selectedRows = transactionRows.filter((row) => row.row_kind === 'selected_source' && row.review_outcome === 'included');
    const expectedRoleCoverage = [];
    const expectedRoles = new Set(transactionRows.map((row) => row.expected_role_id));
    for (const expectedRoleId of expectedRoles) {
      const matchingRows = transactionRows.filter((row) => row.expected_role_id === expectedRoleId);
      const selectedMatches = matchingRows.filter((row) => row.row_kind === 'selected_source');
      if (selectedMatches.length > 0) {
        expectedRoleCoverage.push({
          expected_role_id: expectedRoleId,
          coverage_type: 'selected_source',
          manifest_row_ids: selectedMatches.map((row) => row.row_id)
        });
      } else {
        expectedRoleCoverage.push({
          expected_role_id: expectedRoleId,
          coverage_type: 'reviewed_gap',
          manifest_row_ids: matchingRows.map((row) => row.row_id)
        });
      }
    }

    const reviewHour = String(index + 8).padStart(2, '0');
    return {
      transaction_id: transactionId,
      candidate_document_count: selectedRows.length + 2,
      manifest_row_count: transactionRows.length,
      selected_document_count: selectedRows.length,
      operator_id: `op-${index + 1}`,
      operator_active_minutes: 60 + (index * 30),
      reviewer_id: `rv-${index + 1}`,
      reviewer_active_minutes: 30 + (index * 15),
      opened_and_checked_document_count: selectedRows.length,
      opened_and_checked_evidence: selectedRows.map((row, selectedIndex) => ({
        manifest_row_id: row.row_id,
        checked_at: `2026-09-04T1${index}:${selectedIndex}0:00Z`,
        checked_by: `op-${index + 1}`
      })),
      second_review: {
        reviewed_at: `2026-09-04T${reviewHour}:00:00Z`,
        reviewed_by: `rv-${index + 1}`,
        status: expectedRoleCoverage.some((item) => item.coverage_type === 'reviewed_gap') ? 'complete_with_gaps' : 'complete'
      },
      expected_role_coverage: expectedRoleCoverage,
      exception_classes: index === 1 ? ['filing_amendment'] : index === 4 ? ['source_gap'] : []
    };
  });
}

function createFixture(overrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'w6a-pilot-'));
  fs.mkdirSync(path.join(root, 'docs/reports'), { recursive: true });
  fs.mkdirSync(path.join(root, 'db/crosswalk'), { recursive: true });
  const sourceSchema = path.resolve(__dirname, '../docs/reports/w6a-manifest-pilot.schema.json');
  fs.copyFileSync(sourceSchema, path.join(root, 'docs/reports/w6a-manifest-pilot.schema.json'));

  const roadmap = {
    workstreams: [
      {
        id: 'W6A',
        children: [
          { id: 'W6A-1', min_days: 1, max_days: 2 },
          { id: 'W6A-2', min_days: 1, max_days: 1 },
          { id: 'W6A-3P', min_days: null, max_days: null },
          { id: 'W6A-3', min_days: null, max_days: null },
          { id: 'W6A-3A', min_days: 2, max_days: 4 },
          { id: 'W6A-4', min_days: null, max_days: null },
          { id: 'W6A-4A', min_days: 1, max_days: 2 },
          { id: 'W6A-5', min_days: 1, max_days: 1 },
          { id: 'W6A-6', min_days: 1, max_days: 2 }
        ]
      }
    ]
  };
  writeJson(path.join(root, 'docs/core/ROADMAP.json'), roadmap);

  const dealIds = Array.from({ length: 50 }, (_, i) => `deal-${String(i + 1).padStart(3, '0')}`);
  const selection = { rows: dealIds.map((transaction_id) => ({ transaction_id })) };
  const selectionBytes = writeJson(path.join(root, 'db/crosswalk/proof-corpus-selection.json'), overrides.selection || selection);

  const pilotIds = overrides.pilotIds || dealIds.slice(0, 5);
  const manifestRows = overrides.manifestRows || buildManifestRows(pilotIds, dealIds);
  const manifestBytes = writeJson(path.join(root, 'db/crosswalk/proof-source-manifest.json'), overrides.manifest || { rows: manifestRows });

  const perDeal = overrides.perDeal || buildPerDeal(pilotIds, manifestRows);
  const focused = overrides.focusedMinutesPerDay || 240;
  const operatorMinutes = perDeal.map((row) => row.operator_active_minutes).sort((a, b) => a - b);
  const reviewerMinutes = perDeal.map((row) => row.reviewer_active_minutes).sort((a, b) => a - b);
  const operatorTotal = perDeal.reduce((sum, row) => sum + row.operator_active_minutes, 0);
  const reviewerTotal = perDeal.reduce((sum, row) => sum + row.reviewer_active_minutes, 0);
  const combined = operatorTotal + reviewerTotal;
  const derivedMetrics = overrides.derivedMetrics || {
    operator_median_minutes: operatorMinutes[2],
    operator_max_minutes: operatorMinutes[4],
    reviewer_median_minutes: reviewerMinutes[2],
    reviewer_max_minutes: reviewerMinutes[4],
    operator_active_minutes_total: operatorTotal,
    reviewer_active_minutes_total: reviewerTotal,
    combined_active_minutes_total: combined
  };
  const derivedEstimates = overrides.derivedEstimates || {
    w6a_3p_min_days: Math.ceil(combined / focused),
    w6a_3p_max_days: Math.ceil(combined / focused),
    w6a_3_min_days: Math.ceil((45 * operatorMinutes[2]) / focused),
    w6a_3_max_days: Math.ceil((45 * operatorMinutes[4]) / focused),
    w6a_4_min_days: Math.ceil((45 * reviewerMinutes[2]) / focused),
    w6a_4_max_days: Math.ceil((45 * reviewerMinutes[4]) / focused),
    w6a_parent_min_days: Math.max(1, 1) + Math.ceil(combined / focused) + Math.ceil((45 * operatorMinutes[2]) / focused) + 2 + Math.ceil((45 * reviewerMinutes[2]) / focused) + 1 + 1 + 1,
    w6a_parent_max_days: Math.max(2, 1) + Math.ceil(combined / focused) + Math.ceil((45 * operatorMinutes[4]) / focused) + 4 + Math.ceil((45 * reviewerMinutes[4]) / focused) + 2 + 1 + 2
  };
  const receipt = overrides.receipt || {
    schema_version: 1,
    kind: 'w6a_manifest_pilot',
    created_at: '2026-09-04T12:00:00Z',
    fixed_50_ledger: { path: 'db/crosswalk/proof-corpus-selection.json', digest: sha256(selectionBytes) },
    manifest: { path: 'db/crosswalk/proof-source-manifest.json', digest: sha256(manifestBytes) },
    pilot_transaction_ids: pilotIds,
    path_class_coverage: {
      standard_merger: pilotIds[0],
      tender_offer: pilotIds[1],
      stock_consideration: pilotIds[2],
      cvr: pilotIds[3],
      older_filing_or_amendment_path: pilotIds[4]
    },
    focused_minutes_per_day: focused,
    per_deal: perDeal,
    derived_metrics: derivedMetrics,
    derived_estimates: derivedEstimates
  };
  const canonicalReceipt = withReceiptId(receipt);
  const receiptPath = 'docs/reports/w6a-manifest-pilot.json';
  writeJson(path.join(root, receiptPath), canonicalReceipt);
  return { root, receiptPath, receipt: canonicalReceipt };
}

test('W6A pilot accepts a valid retained-five receipt with row-level evidence', () => {
  const fixture = createFixture();
  assert.doesNotThrow(() => validateW6AManifestPilot(fixture.root, fixture.receiptPath));
});

test('W6A pilot rejects non-five pilot membership', () => {
  const fixture = createFixture({ pilotIds: ['deal-001', 'deal-002', 'deal-003', 'deal-004'] });
  const receipt = readJson(path.join(fixture.root, fixture.receiptPath));
  receipt.pilot_transaction_ids = ['deal-001', 'deal-002', 'deal-003', 'deal-004'];
  writeReceipt(fixture.root, fixture.receiptPath, receipt);
  assert.throws(() => validateW6AManifestPilot(fixture.root, fixture.receiptPath), /schema validation failed|must bind exactly 5 unique/);
});

test('W6A pilot rejects stale fixed-50 digest', () => {
  const fixture = createFixture();
  const receipt = readJson(path.join(fixture.root, fixture.receiptPath));
  receipt.fixed_50_ledger.digest = sha256(Buffer.from('stale'));
  writeReceipt(fixture.root, fixture.receiptPath, receipt);
  assert.throws(() => validateW6AManifestPilot(fixture.root, fixture.receiptPath), /fixed_50_ledger digest must match current bytes/);
});

test('W6A pilot rejects stale manifest digest', () => {
  const fixture = createFixture();
  const receipt = readJson(path.join(fixture.root, fixture.receiptPath));
  receipt.manifest.digest = sha256(Buffer.from('stale'));
  writeReceipt(fixture.root, fixture.receiptPath, receipt);
  assert.throws(() => validateW6AManifestPilot(fixture.root, fixture.receiptPath), /manifest digest must match current bytes/);
});

test('W6A pilot rejects same operator and reviewer on one path', () => {
  const fixture = createFixture();
  const receipt = readJson(path.join(fixture.root, fixture.receiptPath));
  receipt.per_deal[0].reviewer_id = receipt.per_deal[0].operator_id;
  receipt.per_deal[0].second_review.reviewed_by = receipt.per_deal[0].operator_id;
  writeReceipt(fixture.root, fixture.receiptPath, receipt);
  assert.throws(() => validateW6AManifestPilot(fixture.root, fixture.receiptPath), /reviewer must differ from operator/);
});

test('W6A pilot rejects stale derived metrics', () => {
  const fixture = createFixture();
  const receipt = readJson(path.join(fixture.root, fixture.receiptPath));
  receipt.derived_metrics.operator_median_minutes += 1;
  writeReceipt(fixture.root, fixture.receiptPath, receipt);
  assert.throws(() => validateW6AManifestPilot(fixture.root, fixture.receiptPath), /derived operator median is stale/);
});

test('W6A pilot rejects stale selected document count against admitted rows', () => {
  const fixture = createFixture();
  const receipt = readJson(path.join(fixture.root, fixture.receiptPath));
  receipt.per_deal[0].selected_document_count -= 1;
  writeReceipt(fixture.root, fixture.receiptPath, receipt);
  assert.throws(() => validateW6AManifestPilot(fixture.root, fixture.receiptPath), /selected_document_count must equal admitted selected source rows/);
});

test('W6A pilot rejects stale manifest row count', () => {
  const fixture = createFixture();
  const receipt = readJson(path.join(fixture.root, fixture.receiptPath));
  receipt.per_deal[1].manifest_row_count -= 1;
  writeReceipt(fixture.root, fixture.receiptPath, receipt);
  assert.throws(() => validateW6AManifestPilot(fixture.root, fixture.receiptPath), /manifest_row_count is stale/);
});

test('W6A pilot rejects missing opened-and-checked evidence for a selected source', () => {
  const fixture = createFixture();
  const receipt = readJson(path.join(fixture.root, fixture.receiptPath));
  receipt.per_deal[0].opened_and_checked_evidence.pop();
  receipt.per_deal[0].opened_and_checked_document_count -= 1;
  writeReceipt(fixture.root, fixture.receiptPath, receipt);
  assert.throws(() => validateW6AManifestPilot(fixture.root, fixture.receiptPath), /opened_and_checked_document_count must equal admitted selected source rows|must show opened-and-checked evidence for every selected document/);
});

test('W6A pilot rejects expected-role coverage that omits a typed reviewed gap', () => {
  const fixture = createFixture();
  const receipt = readJson(path.join(fixture.root, fixture.receiptPath));
  receipt.per_deal[4].expected_role_coverage = receipt.per_deal[4].expected_role_coverage.filter((item) => item.expected_role_id !== 'post_signing_amendment');
  writeReceipt(fixture.root, fixture.receiptPath, receipt);
  assert.throws(() => validateW6AManifestPilot(fixture.root, fixture.receiptPath), /expected_role_coverage must reconcile to manifest expected roles/);
});

test('W6A pilot rejects expected-role coverage that points selected_source to a reviewed gap', () => {
  const fixture = createFixture();
  const receipt = readJson(path.join(fixture.root, fixture.receiptPath));
  const gapCoverage = receipt.per_deal[4].expected_role_coverage.find((item) => item.expected_role_id === 'post_signing_amendment');
  gapCoverage.coverage_type = 'selected_source';
  writeReceipt(fixture.root, fixture.receiptPath, receipt);
  assert.throws(() => validateW6AManifestPilot(fixture.root, fixture.receiptPath), /selected_source must reference admitted selected rows/);
});

test('W6A pilot rejects thin manifest rows without selected-source or reviewed-gap typing', () => {
  const fixture = createFixture();
  const manifestPath = path.join(fixture.root, 'db/crosswalk/proof-source-manifest.json');
  const manifest = readJson(manifestPath);
  delete manifest.rows[0].row_kind;
  delete manifest.rows[0].review_outcome;
  const manifestBytes = writeJson(manifestPath, manifest);
  const receipt = readJson(path.join(fixture.root, fixture.receiptPath));
  receipt.manifest.digest = sha256(manifestBytes);
  writeReceipt(fixture.root, fixture.receiptPath, receipt);
  assert.throws(() => validateW6AManifestPilot(fixture.root, fixture.receiptPath), /must not use thin manifest rows without selected-source or reviewed-gap typing/);
});

test('W6A pilot rejects zero selected source rows for a pilot deal', () => {
  const fixture = createFixture();
  const manifestPath = path.join(fixture.root, 'db/crosswalk/proof-source-manifest.json');
  const manifest = readJson(manifestPath);
  manifest.rows = manifest.rows.filter((row) => row.transaction_id !== 'deal-004');
  manifest.rows.push({
    row_id: 'deal-004-gap-only',
    transaction_id: 'deal-004',
    expected_role_id: 'proxy_or_equivalent',
    row_kind: 'reviewed_gap',
    gap_id: 'deal-004-gap-only',
    gap_type: 'missing_expected_document'
  });
  const manifestBytes = writeJson(manifestPath, manifest);
  const receipt = readJson(path.join(fixture.root, fixture.receiptPath));
  receipt.manifest.digest = sha256(manifestBytes);
  writeReceipt(fixture.root, fixture.receiptPath, receipt);
  assert.throws(() => validateW6AManifestPilot(fixture.root, fixture.receiptPath), /must retain at least one admitted selected source row/);
});

test('W6A pilot rejects second-review evidence that names a different reviewer', () => {
  const fixture = createFixture();
  const receipt = readJson(path.join(fixture.root, fixture.receiptPath));
  receipt.per_deal[2].second_review.reviewed_by = 'rv-other';
  writeReceipt(fixture.root, fixture.receiptPath, receipt);
  assert.throws(() => validateW6AManifestPilot(fixture.root, fixture.receiptPath), /second_review must name the second reviewer/);
});

test('W6A pilot rejects missing focused minutes per day', () => {
  const fixture = createFixture();
  const receipt = readJson(path.join(fixture.root, fixture.receiptPath));
  delete receipt.focused_minutes_per_day;
  writeReceipt(fixture.root, fixture.receiptPath, receipt);
  assert.throws(() => validateW6AManifestPilot(fixture.root, fixture.receiptPath), /schema validation failed/);
});

test('W6A pilot rejects stale derived estimates', () => {
  const fixture = createFixture();
  const receipt = readJson(path.join(fixture.root, fixture.receiptPath));
  receipt.derived_estimates.w6a_parent_max_days += 1;
  writeReceipt(fixture.root, fixture.receiptPath, receipt);
  assert.throws(() => validateW6AManifestPilot(fixture.root, fixture.receiptPath), /derived estimate w6a_parent_max_days is stale/);
});

test('W6A pilot rejects stale receipt identity', () => {
  const fixture = createFixture();
  const receiptFile = path.join(fixture.root, fixture.receiptPath);
  const receipt = readJson(receiptFile);
  receipt.derived_metrics.operator_median_minutes += 1;
  writeJson(receiptFile, receipt);
  assert.throws(() => validateW6AManifestPilot(fixture.root, fixture.receiptPath), /receipt_id must match canonical receipt payload without receipt_id/);
});

test('W6A pilot rejects manifest symlink escape', () => {
  const fixture = createFixture();
  const externalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w6a-pilot-external-'));
  const externalFile = path.join(externalDir, 'external-manifest.json');
  const externalBytes = writeJson(externalFile, { rows: [{ row_id: 'external-row', transaction_id: 'deal-001', expected_role_id: 'proxy_or_equivalent', row_kind: 'selected_source', review_outcome: 'included' }] });
  const linkPath = path.join(fixture.root, 'db/crosswalk/manifest-link.json');
  fs.symlinkSync(externalFile, linkPath);
  const receipt = readJson(path.join(fixture.root, fixture.receiptPath));
  receipt.manifest = {
    path: 'db/crosswalk/manifest-link.json',
    digest: sha256(externalBytes)
  };
  writeReceipt(fixture.root, fixture.receiptPath, receipt);
  assert.throws(() => validateW6AManifestPilot(fixture.root, fixture.receiptPath), /manifest path escapes repository root via symlink/);
});

test('W6A pilot rejects non-regular manifest path', () => {
  const fixture = createFixture();
  const directoryPath = path.join(fixture.root, 'db/crosswalk/manifest-dir');
  fs.mkdirSync(directoryPath);
  const receipt = readJson(path.join(fixture.root, fixture.receiptPath));
  receipt.manifest = {
    path: 'db/crosswalk/manifest-dir',
    digest: sha256(Buffer.from('unused'))
  };
  writeReceipt(fixture.root, fixture.receiptPath, receipt);
  assert.throws(() => validateW6AManifestPilot(fixture.root, fixture.receiptPath), /manifest path must be a regular file/);
});

test('W6A pilot rejects unsafe integer minute inputs', () => {
  const fixture = createFixture();
  const receipt = readJson(path.join(fixture.root, fixture.receiptPath));
  receipt.per_deal[0].operator_active_minutes = Number.MAX_SAFE_INTEGER + 1;
  writeReceipt(fixture.root, fixture.receiptPath, receipt);
  assert.throws(() => validateW6AManifestPilot(fixture.root, fixture.receiptPath), /operator_active_minutes must be a safe integer/);
});
