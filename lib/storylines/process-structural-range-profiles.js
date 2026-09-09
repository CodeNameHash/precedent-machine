const { contentId } = require('./phase0-analysis');

const STRUCTURAL_RANGE_COLLECTION_VERSION = 'storylines-ordered-structural-range-collection/1.0.0';
const STRUCTURAL_RANGE_COLLECTION_VERSION_V2 = 'storylines-ordered-structural-range-collection/2.0.0';
const STRUCTURAL_RANGE_SELECTION_PROFILE_VERSION = 'storylines-structural-range-selection/1.1.0';

function boundary(boundaryKind, label, canonicalStartByte, canonicalEndByte,
  rawStartByte, rawEndByte, tagName, structuralSignature, namedAnchor = null) {
  return {
    boundary_kind: boundaryKind,
    label,
    canonical_start_byte: canonicalStartByte,
    canonical_end_byte: canonicalEndByte,
    raw_start_byte: rawStartByte,
    raw_end_byte: rawEndByte,
    tag_name: tagName,
    structural_signature: structuralSignature,
    named_anchor: namedAnchor
  };
}

const METSERA_HEADING_SIGNATURE = '{"align":"","class_name":"","style":"font-family:times new roman;font-size:10pt;margin-bottom:0pt;margin-left:4%;margin-top:18pt","tag_name":"p"}';
const SECUREWORKS_HEADING_SIGNATURE = '{"align":"","class_name":"","style":"font-weight:bold;line-height:12pt;margin-left:20pt;margin-top:12pt;width:436pt","tag_name":"div"}';
const SECUREWORKS_ITALIC_HEADING_SIGNATURE = '{"align":"","class_name":"","style":"font-style:italic;font-weight:bold;line-height:12pt;margin-left:20pt;margin-top:12pt;width:436pt","tag_name":"div"}';

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

function profile(body) {
  return deepFreeze({
    ...body,
    profile_digest: contentId('structural-range-selection-profile', body)
  });
}

const METSERA_PROCESS_STRUCTURAL_RANGE_PROFILE = profile({
  schema: STRUCTURAL_RANGE_SELECTION_PROFILE_VERSION,
  profile_id: 'metsera-process-structural-ranges',
  version: '1.1.0',
  document_id: '3d7aa015e33327d27d15f8d0c2c2d25d96f28b6e7cd83f4c270f82a35dc96b0b',
  ranges: [
    { range_key: 'BACKGROUND', scope_role: 'BACKGROUND', start_byte: 139265, end_byte: 196515,
      text_sha256: '4e17fea43e716e3416c4d978f7c17ce4b3790eee799d17baef1abcd8e39d9ce9',
      start_boundary: boundary('HEADING', 'Background of the Merger', 139265, 139289,
        307581, 307751, 'p', METSERA_HEADING_SIGNATURE, 'toc53787_28a'),
      end_boundary: boundary('HEADING', 'Recommendation of the Board', 196515, 196542,
        384440, 384593, 'p', METSERA_HEADING_SIGNATURE) },
    { range_key: 'GOLDMAN_SACHS_GENERAL', scope_role: 'ADVISER_GENERAL_DISCLOSURE',
      start_byte: 239794, end_byte: 251837,
      text_sha256: '5c61a5a9b8d46147e01fd245f0d612f1116e12204ef567bdd4acbffa4403e8cd',
      start_boundary: boundary('HEADING', 'General', 239794, 239801,
        486470, 486603, 'p', METSERA_HEADING_SIGNATURE),
      end_boundary: boundary('HEADING', 'Opinion of Guggenheim Securities', 251837, 251869,
        502028, 502205, 'p', METSERA_HEADING_SIGNATURE, 'toc53787_31') },
    { range_key: 'GUGGENHEIM_OTHER_CONSIDERATIONS', scope_role: 'ADVISER_GENERAL_DISCLOSURE',
      start_byte: 275229, end_byte: 279601,
      text_sha256: '3d533e566ad043f19113d63da6bdb8827e4f3346bf7a78abf7b284c7e08990c6',
      start_boundary: boundary('HEADING', 'Other Considerations', 275229, 275249,
        558382, 558528, 'p', METSERA_HEADING_SIGNATURE),
      end_boundary: boundary('HEADING', 'Certain Financial Forecasts', 279601, 279628,
        564003, 564175, 'p', METSERA_HEADING_SIGNATURE, 'toc53787_32') },
    { range_key: 'FORECAST_INTRODUCTION', scope_role: 'PROJECTION_INTRODUCTION',
      start_byte: 279601, end_byte: 283004,
      text_sha256: 'e65a68e07b69e82b8fe088a2437120920a7b183febea9a86deb36ef678f862c1',
      start_boundary: boundary('HEADING', 'Certain Financial Forecasts', 279601, 279628,
        564003, 564175, 'p', METSERA_HEADING_SIGNATURE, 'toc53787_32'),
      end_boundary: boundary('HEADING', 'The Forecasts', 283004, 283017,
        568588, 568720, 'p', METSERA_HEADING_SIGNATURE) },
    { range_key: 'DISCLOSED_INTEREST_INTRODUCTION', scope_role: 'DISCLOSED_INTEREST_INTRODUCTION',
      start_byte: 294669, end_byte: 295152,
      text_sha256: 'b3e865ce445b92cf936c4e11ab386a0ca360b3dbef88694eef9a5c3e01458055',
      start_boundary: boundary('HEADING', 'Interests of Metsera’s Directors and Executive Officers in the Merger',
        294669, 294740, 605576, 605796, 'p', METSERA_HEADING_SIGNATURE, 'toc53787_33'),
      end_boundary: boundary('HEADING', 'Treatment of Metsera Equity Awards', 295152, 295186,
        606303, 606463, 'p', METSERA_HEADING_SIGNATURE) }
  ],
  exclusions: [
    { start_byte: 196515, end_byte: 239794,
      text_sha256: '3c0919a2c702b91176b35daf09359af1fcec87db19937c13848f526594d8a2fd',
      opening_heading: 'Recommendation of the Board' },
    { start_byte: 251837, end_byte: 275229,
      text_sha256: 'cc9c805240d7b02c25c7f57dde5fba76d54657cc64c6c227b730a7127379b864',
      opening_heading: 'Opinion of Guggenheim Securities' },
    { start_byte: 283004, end_byte: 294669,
      text_sha256: 'd0b8496697d89db11d5c24bbfabf960dd6afc4f805fe596141fd7206a8cea961',
      opening_heading: 'The Forecasts' }
  ]
});

const SECUREWORKS_PROCESS_STRUCTURAL_RANGE_PROFILE = profile({
  schema: STRUCTURAL_RANGE_SELECTION_PROFILE_VERSION,
  profile_id: 'secureworks-process-structural-ranges',
  version: '1.1.0',
  document_id: 'a24a8acd78b412cd991fab6a10b68cea45371d9875f3b0bc5aa2a340c37e3ddf',
  ranges: [
    { range_key: 'BACKGROUND', scope_role: 'BACKGROUND', start_byte: 104847, end_byte: 161346,
      text_sha256: '77964e04a2f344792a03d01e73d04b71fbaa60c0c390a92975111fd0e1cb80fe',
      start_boundary: boundary('HEADING', 'Background of the Merger', 104847, 104871,
        345433, 345686, 'div', SECUREWORKS_HEADING_SIGNATURE),
      end_boundary: boundary('HEADING', 'Recommendation of the Board; Reasons for the Merger', 161346, 161397,
        435654, 435934, 'div', SECUREWORKS_HEADING_SIGNATURE) },
    { range_key: 'MORGAN_STANLEY_GENERAL', scope_role: 'ADVISER_GENERAL_DISCLOSURE',
      start_byte: 209665, end_byte: 218209,
      text_sha256: '95cb90c4c8c40af7a9428331c213444a2c409c17a9b8c164f5522d7037ac2d0d',
      start_boundary: boundary('HEADING', 'General', 209665, 209672,
        583922, 584194, 'div', SECUREWORKS_ITALIC_HEADING_SIGNATURE),
      end_boundary: boundary('HEADING', 'Opinion of Piper Sandler', 218209, 218233,
        597310, 597563, 'div', SECUREWORKS_HEADING_SIGNATURE) },
    { range_key: 'PIPER_SANDLER_MISCELLANEOUS', scope_role: 'ADVISER_GENERAL_DISCLOSURE',
      start_byte: 239069, end_byte: 251424,
      text_sha256: '29bdcd50afa39a92359e0bf5ba51f4002f8f5bfc73381fbdf4208fb991b4204f',
      start_boundary: boundary('HEADING', 'Miscellaneous', 239069, 239082,
        696487, 696765, 'div', SECUREWORKS_ITALIC_HEADING_SIGNATURE),
      end_boundary: boundary('HEADING', 'Projections', 251424, 251435,
        714439, 714679, 'div', SECUREWORKS_HEADING_SIGNATURE) },
    { range_key: 'PROJECTION_INTRODUCTION', scope_role: 'PROJECTION_INTRODUCTION',
      start_byte: 251424, end_byte: 261786,
      text_sha256: '6866ae28e1f5ae351b56bf32085677b6612a9282717c62fcc413a3a3ede894ac',
      start_boundary: boundary('HEADING', 'Projections', 251424, 251435,
        714439, 714679, 'div', SECUREWORKS_HEADING_SIGNATURE),
      end_boundary: boundary('PROSE_BLOCK', 'The following is a summary of the Projections:', 261786, 261832,
        730282, 730476, 'div',
        '{"align":"","class_name":"","style":"line-height:12pt;margin-left:20pt;margin-top:8pt;width:436pt","tag_name":"div"}') },
    { range_key: 'DISCLOSED_INTEREST_INTRODUCTION', scope_role: 'DISCLOSED_INTEREST_INTRODUCTION',
      start_byte: 267219, end_byte: 269760,
      text_sha256: '22b09cb0e0b2225795d522ff3dab3423ec09450418e7f89074973b54196f8bb2',
      start_boundary: boundary('HEADING', 'Interests of Our Directors and Executive Officers in the Merger',
        267219, 267282, 763896, 764188, 'div', SECUREWORKS_HEADING_SIGNATURE),
      end_boundary: boundary('HEADING', 'Insurance and Indemnification of Directors and Executive Officers',
        269760, 269825, 770023, 770353, 'div', SECUREWORKS_ITALIC_HEADING_SIGNATURE) }
  ],
  exclusions: [
    { start_byte: 161346, end_byte: 209665,
      text_sha256: 'd314eb4d53a4151634367697899e210a7486b62f006fe172a9e750a55145b945',
      opening_heading: 'Recommendation of the Board; Reasons for the Merger' },
    { start_byte: 218209, end_byte: 239069,
      text_sha256: '5cb673971a7ffa64bad8d94288403afd12cb65cd15e1002ce4295d6604d8df6c',
      opening_heading: 'Opinion of Piper Sandler' },
    { start_byte: 261786, end_byte: 267219,
      text_sha256: 'fdc526647a1009deebdd6aae2e309262752270c1845e1dae1b19b947c671b8f8',
      opening_heading: 'The following is a summary of the Projections:' }
  ]
});

function expandWithBoardRange(base, boardRange, remainingExclusion) {
  const body = {
    ...structuredClone(Object.fromEntries(Object.entries(base)
      .filter(([key]) => key !== 'profile_digest'))),
    version: '1.2.0',
    ranges: [structuredClone(base.ranges[0]), boardRange, ...structuredClone(base.ranges.slice(1))],
    exclusions: [remainingExclusion, ...structuredClone(base.exclusions.slice(1))]
  };
  return profile(body);
}

const METSERA_PROCESS_STRUCTURAL_RANGE_PROFILE_V1_2 = expandWithBoardRange(
  METSERA_PROCESS_STRUCTURAL_RANGE_PROFILE,
  { range_key: 'BOARD_RECOMMENDATION_REASONS', scope_role: 'BOARD_RECOMMENDATION_REASONS',
    start_byte: 196515, end_byte: 223368,
    text_sha256: '4043557c97290515caea831bdd8808be9435bab485dc41775fc85bce47102aed',
    start_boundary: boundary('HEADING', 'Recommendation of the Board', 196515, 196542,
      384440, 384593, 'p', METSERA_HEADING_SIGNATURE),
    end_boundary: boundary('HEADING', 'Opinion of Goldman Sachs', 223368, 223392,
      443790, 443958, 'p',
      '{"align":"","class_name":"","style":"font-family:times new roman;font-size:10pt;margin-bottom:0pt;margin-left:4%;margin-top:0pt","tag_name":"p"}',
      'toc53787_30') },
  { start_byte: 223368, end_byte: 239794,
    text_sha256: 'bf2c9df02afe747a97eef713d0fcf9e37f3db3856031eda46399e0750f670c89',
    opening_heading: 'Opinion of Goldman Sachs' }
);

const SECUREWORKS_PROCESS_STRUCTURAL_RANGE_PROFILE_V1_2 = expandWithBoardRange(
  SECUREWORKS_PROCESS_STRUCTURAL_RANGE_PROFILE,
  { range_key: 'BOARD_RECOMMENDATION_REASONS', scope_role: 'BOARD_RECOMMENDATION_REASONS',
    start_byte: 161346, end_byte: 182329,
    text_sha256: '0e349686c01ff48d94527ca6de4df60838772de81764dc486c7adedf1e285ad9',
    start_boundary: boundary('HEADING', 'Recommendation of the Board; Reasons for the Merger',
      161346, 161397, 435654, 435934, 'div', SECUREWORKS_HEADING_SIGNATURE),
    end_boundary: boundary('HEADING', 'Opinion of Morgan Stanley', 182329, 182354,
      489628, 489882, 'div', SECUREWORKS_HEADING_SIGNATURE) },
  { start_byte: 182329, end_byte: 209665,
    text_sha256: 'cd1d87382c26a22e8bbcb7ed3a8bae122c7efa3c92d9c123e8a68d124e6e0d5a',
    opening_heading: 'Opinion of Morgan Stanley' }
);

const profiles = new Map([
  [METSERA_PROCESS_STRUCTURAL_RANGE_PROFILE.document_id, new Map([
    ['1.1.0', METSERA_PROCESS_STRUCTURAL_RANGE_PROFILE],
    ['1.2.0', METSERA_PROCESS_STRUCTURAL_RANGE_PROFILE_V1_2]
  ])],
  [SECUREWORKS_PROCESS_STRUCTURAL_RANGE_PROFILE.document_id, new Map([
    ['1.1.0', SECUREWORKS_PROCESS_STRUCTURAL_RANGE_PROFILE],
    ['1.2.0', SECUREWORKS_PROCESS_STRUCTURAL_RANGE_PROFILE_V1_2]
  ])]
]);

function getProcessStructuralRangeProfile(documentId, version = '1.1.0') {
  const selected = profiles.get(documentId)?.get(version);
  if (!selected) throw new Error('STRUCTURAL_RANGE_PROFILE_NOT_AVAILABLE');
  return selected;
}

module.exports = {
  METSERA_PROCESS_STRUCTURAL_RANGE_PROFILE,
  METSERA_PROCESS_STRUCTURAL_RANGE_PROFILE_V1_2,
  SECUREWORKS_PROCESS_STRUCTURAL_RANGE_PROFILE,
  SECUREWORKS_PROCESS_STRUCTURAL_RANGE_PROFILE_V1_2,
  STRUCTURAL_RANGE_COLLECTION_VERSION,
  STRUCTURAL_RANGE_COLLECTION_VERSION_V2,
  STRUCTURAL_RANGE_SELECTION_PROFILE_VERSION,
  getProcessStructuralRangeProfile
};
