'use strict';

const { contentId } = require('./phase0-analysis');
const { projectDocument } = require('./released-shared-source-core');
const { METSERA_PROCESS_STRUCTURAL_RANGE_PROFILE, SECUREWORKS_PROCESS_STRUCTURAL_RANGE_PROFILE }
  = require('./process-structural-range-profiles');

const templates = [
  { profile: METSERA_PROCESS_STRUCTURAL_RANGE_PROFILE,
    issuer_cik: '0002040807', accession_number: '0001193125-25-242494',
    document_name: 'd53787ddefm14a.htm', source_role: 'MERGER_PROXY_DEFINITIVE',
    validated_final_url: 'https://www.sec.gov/Archives/edgar/data/2040807/000119312525242494/d53787ddefm14a.htm',
    raw_sha256: '55c9aff7d3dcedd17f8e2871409d4ef9bc9d9d1da669fe899d2c7c6e370af5a8',
    canonical_sha256: '4bddd84985d9c946a72d1b0f15327a13b9b349c5813652650d2fab2241da81f5',
    source_map_digest: 'feb2c721b772dded60c25d58227838896a78f2f29fe7f470d1cde5199c0ee294',
    source_map_compressed_sha256: '1bd62e112537dc393f459cea1261bb734e782d6c047021b276f2374df9056f50' },
  { profile: SECUREWORKS_PROCESS_STRUCTURAL_RANGE_PROFILE,
    issuer_cik: '0001468666', accession_number: '0001104659-24-121884',
    document_name: 'tm2426822-3_defm14c.htm', source_role: 'MERGER_INFORMATION_STATEMENT_DEFINITIVE',
    validated_final_url: 'https://www.sec.gov/Archives/edgar/data/1468666/000110465924121884/tm2426822-3_defm14c.htm',
    raw_sha256: 'cb2c73ae79ca15ef3574855d570fec774c9782fa5aa6bee2361a118fc364b42c',
    canonical_sha256: '8472bd13fc7f282c81b165282594b0b2d107733e624a230806d576c1dabc7726',
    source_map_digest: '151bfb6de11905d518ea1dc13699465b060113d4086949b32b202c331e03d31c',
    source_map_compressed_sha256: 'ec6c5477dce4e7fb15e5a9593bd4aaccbd7e275dd62ef7cf11a0575575f8551f' }
];

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

function resolveOrdinarySourceStructuralProfile(packageDocument) {
  projectDocument(packageDocument);
  if (typeof packageDocument.document_id !== 'string'
    || !/^[a-f0-9]{64}$/.test(packageDocument.document_id)) {
    throw new Error('STRUCTURAL_RANGE_PROFILE_NOT_AVAILABLE');
  }
  const selected = templates.find(template =>
    ['issuer_cik', 'accession_number', 'document_name', 'source_role'].every(field =>
      packageDocument.sec_identity?.[field] === template[field])
    && ['issuer_cik', 'accession_number', 'document_name'].every(field =>
      packageDocument.sec_locator?.[field] === template[field])
    && ['validated_final_url', 'raw_sha256', 'canonical_sha256', 'source_map_digest',
      'source_map_compressed_sha256'].every(field => packageDocument[field] === template[field]));
  if (!selected) throw new Error('STRUCTURAL_RANGE_PROFILE_NOT_AVAILABLE');
  if (packageDocument.document_id === selected.profile.document_id) return selected.profile;
  const { profile_digest: omitted, ...template } = selected.profile;
  const body = { ...structuredClone(template),
    profile_id: contentId('recapture-structural-range-profile', {
      template_profile_digest: selected.profile.profile_digest,
      document_id: packageDocument.document_id
    }),
    document_id: packageDocument.document_id };
  return freeze({ ...body, profile_digest: contentId('structural-range-selection-profile', body) });
}

module.exports = { resolveOrdinarySourceStructuralProfile };
