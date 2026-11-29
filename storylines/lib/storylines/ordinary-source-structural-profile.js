'use strict';

const { contentId } = require('./phase0-analysis');
const { projectDocument } = require('./released-shared-source-core');
const { METSERA_PROCESS_STRUCTURAL_RANGE_PROFILE,
  METSERA_POST_SIGNING_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE,
  QTS_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE,
  MIRATI_BACKGROUND_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE,
  SECUREWORKS_PROCESS_STRUCTURAL_RANGE_PROFILE,
  getProcessStructuralRangeProfile } = require('./process-structural-range-profiles');

const templates = [
  { profile: MIRATI_BACKGROUND_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE,
    issuer_cik: '0001576263', accession_number: '0001140361-23-055790',
    document_name: 'ny20014758x2_defa14a.htm', source_role: 'PROXY_SUPPLEMENT',
    validated_final_url: 'https://www.sec.gov/Archives/edgar/data/1576263/000114036123055790/ny20014758x2_defa14a.htm',
    raw_sha256: '3bee24188c10f7039c53bed415d5112b9234239a16ac15a08d0363879a5fba67',
    canonical_sha256: 'c45749c267b286e3116807af7b3cd34ee81708e17798e35eac724358b8a13769',
    source_map_digest: '898760503b30b54b8cdbe8b0bab8b6cf85699a3d2cc5a8fb5fa172aeb3461479',
    source_map_compressed_sha256: '3a51db4970703e24b1c92832461440c89599a94f654e9576e33a0742acd0cc27' },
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
    source_map_compressed_sha256: 'ec6c5477dce4e7fb15e5a9593bd4aaccbd7e275dd62ef7cf11a0575575f8551f' },
  { profile: METSERA_POST_SIGNING_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE,
    issuer_cik: '0002040807', accession_number: '0001193125-25-273435',
    document_name: 'd94128ddefa14a.htm', source_role: 'PROXY_SUPPLEMENT',
    validated_final_url: 'https://www.sec.gov/Archives/edgar/data/2040807/000119312525273435/d94128ddefa14a.htm',
    raw_sha256: 'ee76aa1de5bbc1519ed266249a0a90f151e531312bcec28ed60911503bdbd91d',
    canonical_sha256: '672581879d357c5f3b4f2af830673d6158da165877d8239451fdbb01fd76a53b',
    source_map_digest: '6268cb661a4975be8396199317d544d672d0c30a24b86b4b05988a7f704e30bf',
    source_map_compressed_sha256: '3c365699ca5dc761b18189e4bd99598a8615fe9f70c1b3f51de05c8368f2e063' },
  { profile: QTS_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE,
    issuer_cik: '0001577368', accession_number: '0001104659-21-107336',
    document_name: 'tm2125390d1_defa14a.htm', source_role: 'PROXY_SUPPLEMENT',
    validated_final_url: 'https://www.sec.gov/Archives/edgar/data/1577368/000110465921107336/tm2125390d1_defa14a.htm',
    raw_sha256: '865317dfc28f25f44d1733cffe8593493d5bb5e4fb776a66cdb79a5a367d49c5',
    canonical_sha256: '96bba0cf23495a5d3117748da16ddca4efede0d3d26efed20049e698ada655fc',
    source_map_digest: '0e78ed4cf99994ec21518f464ccf2a860942a940e29269a077055bcec7bd5687',
    source_map_compressed_sha256: '62d2acc3e35fbd7c46b4cd33c66122078010231daae26b3ff13cf41f974babf2' }
];

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

function exactBinding(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === ['profile_digest', 'profile_id', 'version'].join('\0')
    && typeof value.profile_id === 'string' && value.profile_id
    && typeof value.version === 'string' && value.version
    && typeof value.profile_digest === 'string'
    && /^structural-range-selection-profile:[a-f0-9]{64}$/.test(value.profile_digest);
}

function resolveValidatedOrdinarySourceStructuralProfileVersion(packageDocument, version) {
  if (typeof packageDocument.document_id !== 'string'
    || !/^[a-f0-9]{64}$/.test(packageDocument.document_id)) {
    throw new Error('STRUCTURAL_RANGE_PROFILE_NOT_AVAILABLE');
  }
  const selected = templates.find(template =>
    ['issuer_cik', 'accession_number', 'document_name', 'source_role'].every(field =>
      packageDocument.sec_identity?.[field] === template[field])
    && ['issuer_cik', 'accession_number', 'document_name'].every(field =>
      packageDocument.sec_locator?.[field] === template[field])
    && packageDocument.validated_final_url === template.validated_final_url);
  if (!selected) throw new Error('STRUCTURAL_RANGE_PROFILE_NOT_AVAILABLE');
  // Verified map content binds ranges; runtime-specific compression does not.
  if (!['raw_sha256', 'canonical_sha256', 'source_map_digest']
    .every(field => packageDocument[field] === selected[field])) {
    throw new Error('STRUCTURAL_RANGE_PROFILE_SOURCE_VERIFICATION_FAILED');
  }
  let selectedProfile;
  try { selectedProfile = getProcessStructuralRangeProfile(selected.profile.document_id, version); }
  catch { throw new Error('STRUCTURAL_RANGE_PROFILE_VERSION_NOT_AVAILABLE'); }
  if (packageDocument.document_id === selectedProfile.document_id) return selectedProfile;
  const { profile_digest: omitted, ...template } = selectedProfile;
  const body = { ...structuredClone(template),
    profile_id: contentId('recapture-structural-range-profile', {
      template_profile_digest: selectedProfile.profile_digest,
      document_id: packageDocument.document_id
    }),
    document_id: packageDocument.document_id };
  return freeze({ ...body,
    profile_digest: contentId('structural-range-selection-profile', body) });
}

function resolveValidatedOrdinarySourceStructuralProfile(packageDocument, binding) {
  if (binding !== undefined && !exactBinding(binding)) {
    throw new Error('STRUCTURAL_RANGE_PROFILE_NOT_AVAILABLE');
  }
  const version = binding?.version || '1.1.0';
  let resolved;
  try { resolved = resolveValidatedOrdinarySourceStructuralProfileVersion(packageDocument, version); }
  catch (error) {
    if (['STRUCTURAL_RANGE_PROFILE_VERSION_NOT_AVAILABLE',
      'STRUCTURAL_RANGE_PROFILE_SOURCE_VERIFICATION_FAILED'].includes(error?.message)) {
      throw new Error('STRUCTURAL_RANGE_PROFILE_NOT_AVAILABLE');
    }
    throw error;
  }
  if (binding !== undefined && (binding.profile_id !== resolved.profile_id
    || binding.profile_digest !== resolved.profile_digest)) {
    throw new Error('STRUCTURAL_RANGE_PROFILE_NOT_AVAILABLE');
  }
  return resolved;
}

function structuralDocumentBinding(packageDocument) {
  const identityFields = ['issuer_cik', 'accession_number', 'document_name', 'source_role'];
  const locatorFields = ['issuer_cik', 'accession_number', 'document_name'];
  return freeze({
    document_id: packageDocument.document_id,
    sec_identity: Object.fromEntries(identityFields.map(field =>
      [field, packageDocument.sec_identity?.[field]])),
    sec_locator: Object.fromEntries(locatorFields.map(field =>
      [field, packageDocument.sec_locator?.[field]])),
    validated_final_url: packageDocument.validated_final_url,
    raw_sha256: packageDocument.raw_sha256,
    canonical_sha256: packageDocument.canonical_sha256,
    source_map_digest: packageDocument.source_map_digest,
    source_map_compressed_sha256: packageDocument.source_map_compressed_sha256
  });
}

function openOrdinarySourceStructuralDocument(packageDocument) {
  const document = freeze(projectDocument(packageDocument));
  const binding = structuralDocumentBinding(packageDocument);
  return Object.freeze({ document,
    resolve: profileBinding => resolveValidatedOrdinarySourceStructuralProfile(binding, profileBinding),
    resolveVersion: version => resolveValidatedOrdinarySourceStructuralProfileVersion(
      binding, version) });
}

function resolveOrdinarySourceStructuralProfileVersion(packageDocument, version) {
  return openOrdinarySourceStructuralDocument(packageDocument).resolveVersion(version);
}

function resolveOrdinarySourceStructuralProfile(packageDocument, binding) {
  if (binding !== undefined && !exactBinding(binding)) {
    throw new Error('STRUCTURAL_RANGE_PROFILE_NOT_AVAILABLE');
  }
  return openOrdinarySourceStructuralDocument(packageDocument).resolve(binding);
}

module.exports = { openOrdinarySourceStructuralDocument, resolveOrdinarySourceStructuralProfile,
  resolveOrdinarySourceStructuralProfileVersion };
