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
const METSERA_SUPPLEMENT_PROSE_SIGNATURE = '{"align":"","class_name":"","style":"font-family:times new roman;font-size:10pt;margin-bottom:0pt;margin-top:12pt","tag_name":"p"}';
const QTS_SUPPLEMENT_UPDATE_SIGNATURE = '{"align":"","class_name":"","style":"font:10pt times new roman, times, serif;margin:0pt 0;text-align:justify","tag_name":"p"}';
const QTS_SUPPLEMENT_PAGE_SIGNATURE = '{"align":"","class_name":"","style":"font-size:10pt;margin-bottom:0pt;margin-top:0pt;text-align:center","tag_name":"p"}';
const METSERA_SUPPLEMENT_SIGNING_CONTEXT = 'On or about October 24, 2025, we mailed to you a definitive proxy statement (which we refer to as the “definitive proxy statement” and together with this proxy supplement, the “proxy statement”) relating to a special meeting (including any adjournments or postponements thereof, which we refer to as the “Special Meeting”) of stockholders of Metsera, Inc., a Delaware corporation (which we refer to as “Metsera”, the “Company”, “we”, “us” and “our”), to be held virtually via live webcast on November 13, 2025, beginning at 9:00 a.m. Eastern Time, to consider and vote on (a) a proposal to adopt the Agreement and Plan of Merger, dated as of September 21, 2025 (which we refer to as the “Original Merger Agreement”), by and among Pfizer Inc., a Delaware corporation (which we refer to as “Parent” or “Pfizer”), Mayfair Merger Sub, Inc., a Delaware corporation and a wholly-owned subsidiary of Parent (which we refer to as “Merger Sub”), and Metsera, including the form of contingent value rights agreement (which we refer to as the “CVR Agreement”) to be entered into at or immediately prior to the Effective Time (which we define below), by Parent and a rights agent determined in accordance with the Original Merger Agreement (which we refer to as the “Merger Agreement Proposal”) and (b) a proposal to adjourn the Special Meeting, if necessary or appropriate, to solicit additional proxies if there are insufficient votes to adopt the Original Merger Agreement at the time of the Special Meeting (which we refer to as the “Adjournment Proposal”). Pursuant to the terms of the Original Merger Agreement, subject to the terms and conditions set forth therein, Merger Sub will merge with and into Metsera (which we refer to as the “Merger”), with Metsera continuing as the surviving corporation in the Merger and as a wholly-owned subsidiary of Parent.';
const METSERA_SUPPLEMENT_EXCLUSION_OPENING = 'On November 7, 2025, Metsera, Pfizer and Merger Sub entered into that certain Amendment No.1 to Agreement and Plan of Merger (which we refer to as the “Amendment”, and the Original Merger Agreement so amended and as it may be further amended from time to time, the “Merger Agreement”). The Amendment has the effect of, among other things, increasing the merger consideration to be paid to the Metsera stockholders to $65.60 per share in cash without interest and less any applicable withholding taxes (which we refer to as the “Closing Amount”) from $47.50 per share and replaced the form of CVR Agreement that had been included in the Original Merger Agreement. The Amendment provides significant additional financial value to the Metsera stockholders. The Merger Agreement provides that, subject to certain exceptions, each share of common stock, par value $0.00001 per share, of Metsera (which we refer to as “Metsera common stock”) issued and outstanding immediately prior to the effective time of the Merger (which we refer to as the “Effective Time”) will, at the Effective Time, automatically be converted into the right to receive (i) $65.60 in cash without interest and less any applicable withholding taxes and (ii) one contractual contingent value right (which we refer to as a “CVR”), which shall represent the right to receive contingent payments in cash, without interest and less any applicable withholding taxes, upon the achievement of certain Milestones (which we define in the section of this proxy statement entitled “Form of Contingent Value Rights Agreement”), and subject to the terms and conditions set forth in the CVR Agreement (we refer to the consideration contemplated by (i) and (ii), together, as the “Merger Consideration”).';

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

const METSERA_POST_SIGNING_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE = profile({
  schema: STRUCTURAL_RANGE_SELECTION_PROFILE_VERSION,
  profile_id: 'metsera-post-signing-supplement-ranges',
  version: '1.0.0',
  document_id: '62b58e4a1b3dc883447bd9a78aa8f4eb4a358a8104c5fe935edb6b565cb7727e',
  ranges: [
    { range_key: 'SUPPLEMENT_SIGNING_CONTEXT', scope_role: 'SUPPLEMENT_SIGNING_CONTEXT',
      start_byte: 997, end_byte: 2914,
      text_sha256: '8632e7dc8abda14620c795c974bf199b12b574e3c6411b34d1bc18c58d26313e',
      start_boundary: boundary('PROSE_BLOCK', METSERA_SUPPLEMENT_SIGNING_CONTEXT,
        997, 2913, 8733, 10898, 'p', METSERA_SUPPLEMENT_PROSE_SIGNATURE),
      end_boundary: boundary('PROSE_BLOCK', METSERA_SUPPLEMENT_EXCLUSION_OPENING,
        2914, 4702, 10899, 12869, 'p', METSERA_SUPPLEMENT_PROSE_SIGNATURE) },
    { range_key: 'SUPPLEMENT_UPDATE', scope_role: 'SUPPLEMENT_UPDATE',
      start_byte: 59704, end_byte: 88855,
      text_sha256: '7a2dd7e7b1169994a8e386943e7cfe26072adab19ded16eac82e32380acfc84f',
      start_boundary: boundary('HEADING', 'Update to Background of the Merger',
        59704, 59738, 123420, 123582, 'p',
        '{"align":"","class_name":"","style":"font-family:times new roman;font-size:10pt;margin-bottom:0pt;margin-top:18pt","tag_name":"p"}',
        'toc94128_6'),
      end_boundary: boundary('HEADING', 'Update to Reasons for the Merger',
        88855, 88887, 162312, 162473, 'p',
        '{"align":"","class_name":"","style":"font-family:times new roman;font-size:10pt;margin-bottom:0pt;margin-top:18pt","tag_name":"p"}',
        'toc94128_6a') }
  ],
  exclusions: [{ start_byte: 2914, end_byte: 59704,
    text_sha256: '8c3b39b38fd130e2124185ddb6f5d41b34c2b01313a97df4afceff7b2ff454e5',
    opening_heading: METSERA_SUPPLEMENT_EXCLUSION_OPENING }]
});

const QTS_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE = profile({
  schema: STRUCTURAL_RANGE_SELECTION_PROFILE_VERSION,
  profile_id: 'qts-background-supplement-ranges',
  version: '1.2.0',
  document_id: '9b1213aa2eb2374e3a425107da5e792d58f0c4bf64222785f1d81328be92ea46',
  ranges: [{
    range_key: 'BACKGROUND_AMENDMENT',
    scope_role: 'SUPPLEMENT_UPDATE',
    start_byte: 6526,
    end_byte: 7166,
    text_sha256: '069de62e77de2d27db0f3f4fb6e339d3ae66da5d217b9506a769b1ecc06fbc6e',
    start_boundary: boundary('PROSE_BLOCK',
      'The disclosure in the section entitled “The Mergers—Background of the Mergers” beginning on page 34 is hereby amended by:',
      6526, 6653, 20703, 20946, 'p', QTS_SUPPLEMENT_UPDATE_SIGNATURE),
    end_boundary: boundary('PROSE_BLOCK', '2', 7166, 7167,
      22191, 22363, 'p', QTS_SUPPLEMENT_PAGE_SIGNATURE)
  }],
  exclusions: []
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

const MIRATI_BACKGROUND_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE = profile({
  schema: STRUCTURAL_RANGE_SELECTION_PROFILE_VERSION,
  profile_id: 'mirati-background-supplement-ranges', version: '1.0.0',
  document_id: '7dfa4eafaa072747f8bea2455105ba66543a870cb76ca68b8594f16338452cfb',
  ranges: [{ range_key: 'BACKGROUND_SUPPLEMENT', scope_role: 'SUPPLEMENT_UPDATE',
    start_byte: 14515, end_byte: 19013,
    text_sha256: '39507caf55f9d87aaa4f8ea291cc5dcf17781a7370d3ba741b83543491329e40',
    start_boundary: boundary('HEADING', 'Background of the Merger', 14515, 14539, 26301, 26381,
      'div', '{"align":"","class_name":"","style":"font-weight:bold;text-align:left","tag_name":"div"}'),
    end_boundary: boundary('HEADING', 'Opinion of Mirati’s Financial Advisor - Centerview Partners LLC',
      19013, 19078, 32701, 32826, 'div',
      '{"align":"","class_name":"","style":"font-weight:bold;text-align:left","tag_name":"div"}') }],
  exclusions: []
});

const profiles = new Map([
  [METSERA_PROCESS_STRUCTURAL_RANGE_PROFILE.document_id, new Map([
    ['1.1.0', METSERA_PROCESS_STRUCTURAL_RANGE_PROFILE],
    ['1.2.0', METSERA_PROCESS_STRUCTURAL_RANGE_PROFILE_V1_2]
  ])],
  [SECUREWORKS_PROCESS_STRUCTURAL_RANGE_PROFILE.document_id, new Map([
    ['1.1.0', SECUREWORKS_PROCESS_STRUCTURAL_RANGE_PROFILE],
    ['1.2.0', SECUREWORKS_PROCESS_STRUCTURAL_RANGE_PROFILE_V1_2]
  ])],
  [METSERA_POST_SIGNING_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE.document_id, new Map([
    ['1.0.0', METSERA_POST_SIGNING_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE]
  ])],
  [QTS_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE.document_id, new Map([
    ['1.2.0', QTS_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE]
  ])],
  [MIRATI_BACKGROUND_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE.document_id, new Map([
    ['1.0.0', MIRATI_BACKGROUND_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE]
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
  METSERA_POST_SIGNING_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE,
  QTS_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE,
  MIRATI_BACKGROUND_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE,
  SECUREWORKS_PROCESS_STRUCTURAL_RANGE_PROFILE,
  SECUREWORKS_PROCESS_STRUCTURAL_RANGE_PROFILE_V1_2,
  STRUCTURAL_RANGE_COLLECTION_VERSION,
  STRUCTURAL_RANGE_COLLECTION_VERSION_V2,
  STRUCTURAL_RANGE_SELECTION_PROFILE_VERSION,
  getProcessStructuralRangeProfile
};
