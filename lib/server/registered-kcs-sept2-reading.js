'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "kcs-sept2-discussion-source-reviewed-draft-20261019",
  "transaction_id": "56ca9940ad439c0da7ea6aafbd9d6a354bc091bafdbd904e72bee849d8cdf17b",
  "analysis_run_id": "analysis-run:4208eaec5b8a68f1da6f86896fca086842c4c2354c30ef31384815084356477e",
  "analysis_snapshot_id": "analysis-snapshot:d1371ae0b77e3fe3b102a3078358c4cc202babb77bd2ee7f74a6a1beea6a0294",
  "source_bundle_id": "local-source-bundle:dd87e4df886bb542d21f5b3bb86d6c35351fae50bce814e5eb8e7d89f51de9ac",
  "reading_revision": "401fdb7813f99cc5e21b1d368b5f91870f8bbb88c015ecebd9ed4ecfd7bc2ff2",
  "preview_id": "combined-lawyer-reading-preview:be37489aa56645e6cb090f8bb09ffc30c3d8714677e708e75a8dcb047c67b912",
  "source_account_id": "ordinary-chronological-account:36139774a3ac9c06a7c9761f19439c94b07aaa557fdac3deec9ecb10446e15f1",
  "fact_account_id": "combined-fact-account:751ca5264cbb0595df129fdde789311fa69b408e45634bc1af71402f5d60bb11",
  "event_account_id": "combined-event-account:d942024006ae97e1238c767422ec45435c8095e64188aad15329ab5df5b6d56d",
  "source_index_id": "combined-lawyer-reading-source-index:bd9e87058ab515e935d0dfd60d322283a549560e6bf077f664eb524b071c3ff1",
  "layout_id": "combined-lawyer-reading-layout:7a57c55274c0164132954ade46ffec2210fd1633dabcc546e918818c7cec41d8"
});
const artifact={...{
  "sourceDirectory": ".extract-runs/kcs-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/kcs-sept2-discussion-preview-20261019-v3",
  "dealName": "Kansas City Southern / Canadian Pacific",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/kcs-sept2-discussion-compiled-20261019/compiled.json",
    "sha256": "1b01ad8f27517eb70e34e3bdca60a27c3d615adc5b6661302ee4545e6cc4f720"
  }
},boardTopicReview:require('../../server-data/kcs-sept2-discussion-board-topic-review.json')};
module.exports={registration,artifact};
