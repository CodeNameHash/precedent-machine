'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  schema:'storylines-registered-combined-reading/1.0.0',selection_kind:'COMBINED_READING',
  registration_key:'kcs-source33-activities-draft-20261019',
  transaction_id:'56ca9940ad439c0da7ea6aafbd9d6a354bc091bafdbd904e72bee849d8cdf17b',
  analysis_run_id:'analysis-run:4208eaec5b8a68f1da6f86896fca086842c4c2354c30ef31384815084356477e',
  analysis_snapshot_id:'analysis-snapshot:d1371ae0b77e3fe3b102a3078358c4cc202babb77bd2ee7f74a6a1beea6a0294',
  source_bundle_id:'local-source-bundle:dd87e4df886bb542d21f5b3bb86d6c35351fae50bce814e5eb8e7d89f51de9ac',
  reading_revision:'0d8e214c37209f18423b68801b2afc832f08539aee4b407e3009a6b21c2e5ebf',
  preview_id:'combined-lawyer-reading-preview:5adeabb966837e4778e5fbe5b12546a7db896e19427c92838bbec3b9148a2375',
  source_account_id:'ordinary-chronological-account:f76895483fb3c0b3c291169142df2e97834843ea8dc4944390effcb562394adc',
  fact_account_id:'combined-fact-account:86bf6ae5d9036f5fb094d95fc0c8299a341ce3c81bd382aabbf486b3516bf38e',
  event_account_id:'combined-event-account:f92d81970d54eb81511da27b09429189703c2fdb6d2faf8448820324e56833ea',
  source_index_id:'combined-lawyer-reading-source-index:5d16eb8a2f32488e2cb4fa9c1299622174274a7183e1fe3072014ce6a59850ae',
  layout_id:'combined-lawyer-reading-layout:b289bb2723a03cb5c7b15c81b777f4636d71558d819a64a730fcfa1dd7c4ab31'
});
const artifact={sourceDirectory:'.extract-runs/kcs-selected-audit-source-package-20261019',
  previewDirectory:'.extract-runs/kcs-source33-preview-20261019-v2',dealName:'Kansas City Southern / Canadian Pacific',searchAvailable:true,
  compiled:{path:'.extract-runs/kcs-source33-compiled-20261019/compiled.json',sha256:'e00b1a95e8ec9b16d41bb77b63927e86f539c5d0fc0f8fe7698cde958044b4d8'},
  boardTopicReview:require('../../server-data/kcs-source33-board-topic-review.json')};
module.exports={registration,artifact};
