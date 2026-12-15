'use strict';
const assert = require('node:assert/strict'), { createHash } = require('node:crypto');
const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const APPROVED = [
  {
    "request_id": "combined-reading-generation-request:1a0111fcaee9b496cf0739470364cb0af1bb361c861d0229009ffec17f295d8f",
    "generation_id": "3a53c647-2c43-4a63-808e-399b715f0b7b",
    "event_id": "occurrence:4ff671b3ddf37ea96e61dea580753838c031ca0dffc765076f648c5ee50df83b",
    "summary_index": 0,
    "parent_output_sha256": "c7b014edeb5d1e78829a01c58f7ccd1dfb10921d8878fa88f16918237424e9e9",
    "successor_output_sha256": "4819d882367a43919bf2006de9e634e6e35930c573d525489bafe5f1022678df",
    "before_text": "Mr. Shah called Mr. O’Connor first to communicate Johnson & Johnson’s January 3 Offer.",
    "after_text": "Shah first called O’Connor with the offer."
  },
  {
    "request_id": "combined-reading-generation-request:881e5f12b72d25e6eb177e03741677f8dffb2de457d62f59105f171303b6da6b",
    "generation_id": "8387acab-48a3-4c6b-a769-c0387ef97305",
    "event_id": "occurrence:43fda9a6e793bc2c7da89dc7ab58f6d96c9fd06831589752d6155804ae9f227f",
    "summary_index": 0,
    "parent_output_sha256": "cfcc4e9cc8e606bb22236d6131bc7a2c871ba3a20a9b04da5f9935072ec86a7a",
    "successor_output_sha256": "cb1420354bfbf332fc590bc98a60ce8db7f4d08fbb47fb10e8c4a715f5187b9b",
    "before_text": "Janssen raised an acquisition instead of an ARX517 partnership; Johnson & Johnson described only a possible non-binding offer, subject to further data review and continued diligence, while Ambrx deferred responses to its Board.",
    "after_text": "Janssen raised acquisition rather than an ARX517 partnership; Johnson & Johnson described a possible non-binding offer, subject to further diligence; Ambrx deferred responses to its Board."
  },
  {
    "request_id": "combined-reading-generation-request:14798c8fb9aa702cd748e8e4ebeb6dc8272e89fcee844e3081a1dd3347cab516",
    "generation_id": "6c387a59-ee77-488c-997f-da4f674daaf7",
    "event_id": "occurrence:0d79bba1d78115571c9d67a099fd5908c5197c148a2722e0e5aadfc549d24ea4",
    "summary_index": 0,
    "parent_output_sha256": "2fdc3f818465395f848366e8c38f94cfe911faa75e08842d8cd53928e55da6a8",
    "successor_output_sha256": "2bee10f6623e719cc8b364fd6cfcce78428ee48eb291feae9de3d9e76a105773",
    "before_text": "O’Connor and Aromando followed up with Party A shortly afterwards.",
    "after_text": "O’Connor and Aromando followed up with Party A afterwards."
  },
  {
    "request_id": "combined-reading-generation-request:a74339c294f2260f1eba37f4cc1b51be1fafd8f62a9944bfd8053a962d4bce18",
    "generation_id": "99b6fcab-4bcc-4345-84cc-31a61340cf80",
    "event_id": "occurrence:71344df985f6721bd35bd17095cb2d1fd2bb78f62569f92dde0ec0cda7695c77",
    "summary_index": 0,
    "parent_output_sha256": "0d196915f6f8dfb7c042ae9e610823f8a9519a64eb92f5891b9f8cbbe5b7fda8",
    "successor_output_sha256": "ec005b4b0b3bc0c780d701155a0c4ef29503a02f346baac1c824687eb08b3c81",
    "before_text": "The agreement contained no description of transaction structure or potential economic terms.",
    "after_text": "No transaction structure or potential economic terms."
  },
  {
    "request_id": "combined-reading-generation-request:e94edee0fe9411c71a474b124465fc88fd3eedda9bc08c3f83f6f9bee879ec94",
    "generation_id": "9e229f1e-8e1e-4468-86aa-7f0925eb1d7c",
    "event_id": "occurrence:fae3a0e3a9e7aca246694fe4cb76e0fbdef15657750d892f879575e31414e719",
    "summary_index": 0,
    "parent_output_sha256": "58a26ff499c2b7f8a2971a47971e1e695c58ab5c4d61e0526ca902cb9dd8ef67",
    "successor_output_sha256": "3bf9e3f6d4a24e4a2c068b9e3b0c260a0b80c01f1557c03a91ac67183be023b0",
    "before_text": "Cougar management joined the sessions.",
    "after_text": "Cougar management attended."
  },
  {
    "request_id": "combined-reading-generation-request:05f63d6d0b7437779b40e8a3b1e7147c525ab318cb959d617fc520a4a9b39d96",
    "generation_id": "f3e1701e-c297-4a8f-9f70-f7c8d2781b3a",
    "event_id": "occurrence:a77caf0f497ace100804787a072b509876bcd39838fde69a6caf94178a3d0dc0",
    "summary_index": 0,
    "parent_output_sha256": "1154aca374d1a835150d4569b38a9a2b1e2edb63d57cec759fe0796cfe8de27f",
    "successor_output_sha256": "a3e05fefc53dd77b01a8829b62b12913bacae9216eea9bf116037a7100501f1d",
    "before_text": "Merrill Lynch was instructed to tell Bidder B it was moving forward while requesting a higher proposed purchase price.",
    "after_text": "Merrill Lynch was instructed to confirm Bidder B’s progress and seek a higher price."
  },
  {
    "request_id": "combined-reading-generation-request:a11523d3c0d89eb5770bed29103ed6b0b551f8adc6973a46327b036777571876",
    "generation_id": "1af419d6-cab0-49c0-b57a-4f7a78d7f368",
    "event_id": "occurrence:85e83e2cace2a0e93709487d89eb94040029b2dd712c46f9b7e66b806eed339f",
    "summary_index": 0,
    "parent_output_sha256": "9c8a64788a01a424f11b4020bae9b853b84c1623ad2f5a75c84bed81b93db2d6",
    "successor_output_sha256": "d1324a19f46f466c6b82a50d4a7adf39356759292d90c4ed2525dffdf81bf000",
    "before_text": "Centerview and Jefferies presented financial analyses; Davis Polk reviewed terms and issue resolution.",
    "after_text": "Centerview and Jefferies presented financial analyses; Davis Polk reviewed issue resolution."
  },
  {
    "request_id": "combined-reading-generation-request:7470eb0bc59e7043e9bfd8bc5b3da17842fba45a1a2383a6bf89e0304f2b8276",
    "generation_id": "61b481fa-d484-4fea-95be-0cd2e3d0b3e7",
    "event_id": "occurrence:81506aa0f0a9d20317753abdeac1db891231e18c0b86698c0b772699d4bfe3f1",
    "summary_index": 0,
    "parent_output_sha256": "84e1f2ba00886afa19b0fe369eae2541eba39491d90a4d2bde6d58531bf59261",
    "successor_output_sha256": "9f0d6e8ee2ad4e7e872af1270f58ee6108c504740419e8b2360f9458fdf53384",
    "before_text": "The Company gave Parent’s representatives virtual-data-room access to certain high-priority materials about the Company and its product candidates.",
    "after_text": "Company gave Parent’s representatives virtual-data-room access to certain high-priority materials about the Company and its product candidates."
  },
  {
    "request_id": "combined-reading-generation-request:f742f6f866c0af4526b3a42ea9868103363ea238ab7a805423ffaee91d2aa689",
    "generation_id": "66c62468-2175-4ccc-b1a3-c5f302340550",
    "event_id": "occurrence:45751c851a48c6c9379a095494c529d8492000e7cf4305fa42f0a1b767968144",
    "summary_index": 0,
    "parent_output_sha256": "5b2d6a72ebc467f939d7a27a4292af676053c5f26d3dd986925e35a9f70ea4e8",
    "successor_output_sha256": "8c87f70aea26417136c29f21b7daada1fb9c1727122dc118b555a3bb77b150bb",
    "before_text": "Board and senior management participated from time to time.",
    "after_text": "Board and senior management participated at times."
  },
  {
    "request_id": "combined-reading-generation-request:070d8cc25704e6c2339cbc9fd54bccc1c68998d875728ddf336f488e60fb5989",
    "generation_id": "28ce7b87-0df5-402f-a693-70751dbc1949",
    "event_id": "occurrence:0b96cff950c1e403de9f82f5f537c6b5b7dd669a89bb6d9109d9ad5db22d5279",
    "summary_index": 0,
    "parent_output_sha256": "4534a9248edca2d14f146f7e2acb7432b95cc2fe66d38650a3838e17746ed6c8",
    "successor_output_sha256": "0d4389a53e46271e07caae55a911c2c9793a5dbaf0966256fb408840768dab68",
    "before_text": "Mr. Meury and Dr. Boerner discussed diligence and transaction timing.",
    "after_text": "Meury and Boerner discussed diligence and transaction timing."
  }
];
function verifyApprovedSummaryRecovery(raw, output, request, receipt = null) {
  const cases = APPROVED.filter(row => row.request_id === request.request_id);
  assert.equal(cases.length, 1, 'UNAPPROVED_SUMMARY_RECOVERY_REQUEST');
  const approved = cases[0];
  assert.equal(raw.request_id, approved.request_id);
  assert.equal(sha(raw), approved.parent_output_sha256, 'SUMMARY_RECOVERY_PARENT_CHANGED');
  assert.equal(sha(output), approved.successor_output_sha256, 'SUMMARY_RECOVERY_UNAPPROVED_TEXT');
  const expected = structuredClone(raw), events = expected.proposed_claims.filter(row => row.event_id === approved.event_id);
  assert.equal(events.length, 1);
  const claim = events[0].summary[approved.summary_index];
  assert.equal(claim.text, approved.before_text); claim.text = approved.after_text;
  assert.deepEqual(output, expected, 'SUMMARY_RECOVERY_SOURCE_OR_PLACEMENT_CHANGED');
  if (receipt) {
    for (const key of ['request_id', 'generation_id', 'event_id', 'summary_index', 'parent_output_sha256', 'successor_output_sha256'])
      assert.equal(receipt[key], approved[key], 'SUMMARY_RECOVERY_RECEIPT_CHANGED');
    assert.equal(receipt.before.text, approved.before_text);
    assert.equal(receipt.after.text, approved.after_text);
  }
  return structuredClone(approved);
}
module.exports = { verifyApprovedSummaryRecovery };
