'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createReleasedSharedSourceCore } = require('../../lib/storylines/released-shared-source-core');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../../lib/storylines/local-source-bundle');
const { createStructuralRangeProjector } = require('../../lib/storylines/background-section-source');
const { createHash } = require('node:crypto');

const SOURCES = {
  karuna: ['0001771917', '0001140361-24-005655', 'ny20017467x2_defm14a.htm', 'MERGER_PROXY_DEFINITIVE'],
  mirati: ['0001576263', '0001140361-23-051002', 'edge20012673x2_defm14a.htm', 'MERGER_PROXY_DEFINITIVE'],
  '2seventy': ['0001860782', '0001140361-25-013644', 'ny20046860x1_sc14d9.htm', 'TENDER_OFFER_RECOMMENDATION'],
  rayzebio: ['0001825367', '0001140361-24-003763', 'ny20017656x1_sc14d9.htm', 'TENDER_OFFER_RECOMMENDATION']
};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function prepare(key, start, end) {
  if (!SOURCES[key]) throw Error('BMS_SOURCE_KEY_INVALID');
  const [cik, accession, name, role] = SOURCES[key];
  const cache = path.resolve(`.extract-runs/bms-${key}-admission-20261110.json`);
  let data;
  if (fs.existsSync(cache)) data = JSON.parse(fs.readFileSync(cache));
  else {
    const core = createReleasedSharedSourceCore({ userAgent: 'Deal Storylines research bengoodchild@gmail.com' });
    const transactionInput = { target_identity: cik, transaction_anchor: { issuer_cik: cik,
      accession_number: accession, document_role: role }, announced_transaction_ordinal: 0 };
    const transactionId = await core.registerTransaction(transactionInput);
    const url = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replaceAll('-', '')}/${name}`;
    const admissionSetId = await core.admitDealSources({ transaction_id: transactionId,
      sources: [{ sec_url: url, source_role: role }] });
    const admission = await core.getAdmissionSet(admissionSetId);
    const document = admission.documents[0];
    const packageDocument = [...core.store.documents.values()].find(row => row.document_id === document.document_id);
    data = { transactionInput, transactionId, admissionSetId, document, packageDocument };
    fs.writeFileSync(cache, JSON.stringify(data), { flag: 'wx', mode: 0o600 });
  }
  const canonical = Buffer.from(data.packageDocument.canonical_utf8_base64, 'base64');
  if (start === undefined || end === undefined) {
    let offset = 0;
    for (const line of canonical.toString('utf8').split('\n')) {
      if (/background|recommendation|reasons for|opinion of/i.test(line) && line.length < 300) console.log(offset, JSON.stringify(line));
      offset += Buffer.byteLength(line) + 1;
    }
    return;
  }
  const projector = createStructuralRangeProjector({ document: data.document, canonicalBytes: canonical,
    rawBytes: Buffer.from(data.packageDocument.exact_response_bytes_base64, 'base64') });
  const projected = projector.projectExactRangeWithStructuralGroups({ startByte: start, endByte: end, allowProseStart: true });
  const section = { section_id: `background-section:${hash(Buffer.from(`${data.document.document_id}:${start}:${end}`))}`,
    document_id: data.document.document_id, start_byte: start, end_byte: end,
    source_unit_ids: projected.sourceUnits.map(unit => unit.source_unit_id),
    unit_provenance: projected.sourceUnits.map(unit => ({ source_unit_id: unit.source_unit_id, paragraph_ref: unit.paragraph_ref })),
    structural_segments: projected.structuralSegments,
    structural_provenance: { locator_version: 'background-section-structure/1.6.0',
      start_heading: projector.boundaryProvenance(projected.startLine),
      end_heading: projector.boundaryProvenance(projected.endLine) } };
  const bundle = createLocalSourceBundle({ transactionId: data.transactionId, admissionSetId: data.admissionSetId,
    packageDocument: data.packageDocument, sourceUnits: projected.sourceUnits, orderedSection: section, sourceGaps: [] });
  const output = path.resolve(`.extract-runs/bms-${key}-source-20261110`);
  saveLocalSourceBundle({ directory: output, bundle });
  const layout = { source_bundle_id: bundle.bundle_id, keep_together: [], window_group_size: 8 };
  fs.writeFileSync(path.resolve(`.extract-runs/bms-${key}-source-layout-20261110.json`), JSON.stringify(layout, null, 2), { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ key, output, transaction_id: data.transactionId, source_units: projected.sourceUnits.length,
    start: canonical.subarray(start, start + 150).toString(), end: canonical.subarray(end, end + 150).toString() }));
}
if (require.main === module) prepare(process.argv[2], process.argv[3] ? Number(process.argv[3]) : undefined,
  process.argv[4] ? Number(process.argv[4]) : undefined).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { prepare, SOURCES };
