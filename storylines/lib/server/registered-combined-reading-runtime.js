'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { constants } = require('node:fs');

const { createSharedReadingInitialPayload, parseDemandQuery, runLawyerReadingDemand,
  MAX_RESPONSE_BYTES } = require('./lawyer-reading-demand');
const {READING_DEMAND_EVENT_BATCH_SIZE,READING_DEMAND_PROCESS_SUMMARY_SCOPE,chunks}=require('../storylines/lawyer-reading-demand-contract');
const {sourceBoundMergerDraft}=require('../storylines/document-draft-identity');
const {processViewSummary}=require('./lawyer-process-view-summary');
const { createRegisteredCombinedReadingRegistration,
  createRegisteredCombinedReadingResolver }
  = require('./registered-combined-reading-binding');

const SOURCE_DIRECTORY = '.extract-runs/combined-product-metsera-20260913';
const PREVIEW_DIRECTORY = `${SOURCE_DIRECTORY}/lawyer-reading-previews`;
const { MAX_BASIS_BYTES } = require('./lawyer-reading-prepared-detail');

const METSERA_COMBINED_READING_V4 = createRegisteredCombinedReadingRegistration({
  schema: 'storylines-registered-combined-reading/1.0.0',
  selection_kind: 'COMBINED_READING',
  registration_key: 'metsera-combined-reading-v4',
  transaction_id: '1cf52f329e480f8186f696e36c3f569ac4716c725bb3d45d830f03a9089d6d7a',
  analysis_run_id: 'analysis-run:4d4781f8d39f1911b2693ae114291208d1bfaf0c206cc098c55364e217a645a2',
  analysis_snapshot_id: 'analysis-snapshot:c766310f8ccb4f801d31cb229fff4f778f0f9ca26030c5b41f64dd668e3581cb',
  source_bundle_id: 'local-source-bundle:f4fc47c666b0666eb76b2b9122edb7c71b3f82059bf0b37f9ad2c723fb6c0aba',
  reading_revision: '0537747565db1d0ebec03fb0e71ce7e96aad02d0a7ebdcf1564305a48fc9473f',
  preview_id: 'combined-lawyer-reading-preview:f66904c573099725169b493efff5f5db4f2a5df3680b1c64ea4d392e282dc91e',
  source_account_id: 'ordinary-chronological-account:f38bc1809617ecc07b5433d8f4174b3cd3c988aea049d11feb55e5313caec3a0',
  fact_account_id: 'combined-fact-account:dc59448450393c94a699b51b7108572b5d25e1705f11c66f68c4ecf64c98d15d',
  event_account_id: 'combined-event-account:56c2e000204aa16c86707b823bf5181fe29a9ab2acd02b2dbfbb94584d58e01c',
  source_index_id: 'combined-lawyer-reading-source-index:910c67338f360e877787932dea95c2b8a3dfd905cb9bb16a1e34c9c5c311a6f3',
  layout_id: 'combined-lawyer-reading-layout:15a181ef605316768294a595ba50de39933f52a110f2edbc0fb12ce47e7637c6'
});
const METSERA_COMBINED_READING_FINAL_20260914 = createRegisteredCombinedReadingRegistration({
  schema:'storylines-registered-combined-reading/1.0.0',selection_kind:'COMBINED_READING',
  registration_key:'metsera-combined-reading-final-20260914',
  transaction_id:'1cf52f329e480f8186f696e36c3f569ac4716c725bb3d45d830f03a9089d6d7a',
  analysis_run_id:'analysis-run:4d4781f8d39f1911b2693ae114291208d1bfaf0c206cc098c55364e217a645a2',
  analysis_snapshot_id:'analysis-snapshot:28276d3eddfe36a236e1816a3b1ed56ca771d2ad2c4381e2d21745a3f73fdb1d',
  source_bundle_id:'local-source-bundle:f4fc47c666b0666eb76b2b9122edb7c71b3f82059bf0b37f9ad2c723fb6c0aba',
  reading_revision:'5d25b8d9accf133656257968a9f475d0ed4919c12accd10132af637da11261fd',
  preview_id:'combined-lawyer-reading-preview:765f6ee39e5fade305738230d92cefd7e30933e44e8ff0b7d064e3026cb50cb5',
  source_account_id:'ordinary-chronological-account:adf19eba2d8b16a4ff6d5609e9cac2d10550d1346ad58ff8543da4736f16dc1e',
  fact_account_id:'combined-fact-account:2ad3b474a3b057d3282caa03faddc1360dfe4fbe621e96f87abfbd1ef214b574',
  event_account_id:'combined-event-account:2ce16b52492bec33d94a50292e7575508f372f260b3a12afa47401f3e173fcd5',
  source_index_id:'combined-lawyer-reading-source-index:eba712f6298b26be58f211780ca32cda34c72d43ed60c41df3ba3dcd96287b63',
  layout_id:'combined-lawyer-reading-layout:142b1fea9603389ae89687426127b7673713413d5821a8f2eb172f9383da65cc'
});

const METSERA_COMBINED_READING_PRIVATE_20260914 = createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "metsera-combined-reading-private-20260914",
  "transaction_id": "1cf52f329e480f8186f696e36c3f569ac4716c725bb3d45d830f03a9089d6d7a",
  "analysis_run_id": "analysis-run:4d4781f8d39f1911b2693ae114291208d1bfaf0c206cc098c55364e217a645a2",
  "analysis_snapshot_id": "analysis-snapshot:28276d3eddfe36a236e1816a3b1ed56ca771d2ad2c4381e2d21745a3f73fdb1d",
  "source_bundle_id": "local-source-bundle:f4fc47c666b0666eb76b2b9122edb7c71b3f82059bf0b37f9ad2c723fb6c0aba",
  "reading_revision": "86279ff10eaccaa57d9062510a41d48878052768814b66eb5d6d67850a8e582a",
  "preview_id": "combined-lawyer-reading-preview:6334327cc1f5d24258201fa47fd2100edab2cf6e21bc2f53ad5558f0db0c900b",
  "source_account_id": "ordinary-chronological-account:adf19eba2d8b16a4ff6d5609e9cac2d10550d1346ad58ff8543da4736f16dc1e",
  "fact_account_id": "combined-fact-account:2ad3b474a3b057d3282caa03faddc1360dfe4fbe621e96f87abfbd1ef214b574",
  "event_account_id": "combined-event-account:87333f7cf66a893fa408594088a47553a09c05115be31afdbe849a7ea12c6927",
  "source_index_id": "combined-lawyer-reading-source-index:eba712f6298b26be58f211780ca32cda34c72d43ed60c41df3ba3dcd96287b63",
  "layout_id": "combined-lawyer-reading-layout:f895ee06b0fbc970fcd48bb6a8a8753a5b9d2e9b7894ce50bb465206b0de29a6"
});

const METSERA_COMBINED_READING_CONTEXT_PRODUCT_20260914 = createRegisteredCombinedReadingRegistration({
  schema:'storylines-registered-combined-reading/1.0.0',selection_kind:'COMBINED_READING',
  registration_key:'metsera-combined-reading-context-product-20260914',
  transaction_id:'1cf52f329e480f8186f696e36c3f569ac4716c725bb3d45d830f03a9089d6d7a',
  analysis_run_id:'analysis-run:4d4781f8d39f1911b2693ae114291208d1bfaf0c206cc098c55364e217a645a2',
  analysis_snapshot_id:'analysis-snapshot:28276d3eddfe36a236e1816a3b1ed56ca771d2ad2c4381e2d21745a3f73fdb1d',
  source_bundle_id:'local-source-bundle:f4fc47c666b0666eb76b2b9122edb7c71b3f82059bf0b37f9ad2c723fb6c0aba',
  reading_revision:'800d9921ff80de4a01a472febede514d560896d7025355f56d687c4592e139d0',
  preview_id:'combined-lawyer-reading-preview:51dd1ba3d8c219ee3cc260a4737fc158f2e0ad9461c4586c39f4204ee7225893',
  source_account_id:'ordinary-chronological-account:adf19eba2d8b16a4ff6d5609e9cac2d10550d1346ad58ff8543da4736f16dc1e',
  fact_account_id:'combined-fact-account:2ad3b474a3b057d3282caa03faddc1360dfe4fbe621e96f87abfbd1ef214b574',
  event_account_id:'combined-event-account:0d5d9592d024bcd19257da801f299538f21ee23f16b500bdab9b7160e098ef34',
  source_index_id:'combined-lawyer-reading-source-index:eba712f6298b26be58f211780ca32cda34c72d43ed60c41df3ba3dcd96287b63',
  layout_id:'combined-lawyer-reading-layout:e07f89b3284f5b3d799e4916f3685fa3a7960ffa82643ea655ad272d38a5162a'
});

const METSERA_COMBINED_READING_TOPICS_20261017 = createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "metsera-combined-reading-board-topics-20261017",
  "transaction_id": "1cf52f329e480f8186f696e36c3f569ac4716c725bb3d45d830f03a9089d6d7a",
  "analysis_run_id": "analysis-run:4d4781f8d39f1911b2693ae114291208d1bfaf0c206cc098c55364e217a645a2",
  "analysis_snapshot_id": "analysis-snapshot:28276d3eddfe36a236e1816a3b1ed56ca771d2ad2c4381e2d21745a3f73fdb1d",
  "source_bundle_id": "local-source-bundle:f4fc47c666b0666eb76b2b9122edb7c71b3f82059bf0b37f9ad2c723fb6c0aba",
  "reading_revision": "20b7de5b91f8f6b55af6bf70df6182d896d6223a644f2c24adb6650c9f06ab82",
  "preview_id": "combined-lawyer-reading-preview:6fc44c8183ae43f0cabd139d8de500e259dfdd32acd95b2a0cd0d3f07a69791e",
  "source_account_id": "ordinary-chronological-account:adf19eba2d8b16a4ff6d5609e9cac2d10550d1346ad58ff8543da4736f16dc1e",
  "fact_account_id": "combined-fact-account:2ad3b474a3b057d3282caa03faddc1360dfe4fbe621e96f87abfbd1ef214b574",
  "event_account_id": "combined-event-account:0d5d9592d024bcd19257da801f299538f21ee23f16b500bdab9b7160e098ef34",
  "source_index_id": "combined-lawyer-reading-source-index:eba712f6298b26be58f211780ca32cda34c72d43ed60c41df3ba3dcd96287b63",
  "layout_id": "combined-lawyer-reading-layout:456655a57b8703895905ea73a720479ed896f07217d82afbf9574b4f92e6dfff"
});

const METSERA_COMBINED_READING_PROCESS_20261017 = createRegisteredCombinedReadingRegistration({
  ...Object.fromEntries(Object.entries(METSERA_COMBINED_READING_TOPICS_20261017).filter(([key])=>key!=='registration_id')),
  registration_key:'metsera-combined-reading-process-participants-20261017',
  reading_revision:'27980727a2a5eb6389c610b6afcbef61d54525d65942ed2fbb72418fd2d402f5',
  preview_id:'combined-lawyer-reading-preview:792c914dd09157e1e8482fd42107f78f9c391b08867f39c21a9dda32f3312c00',
  layout_id:'combined-lawyer-reading-layout:2c05e9695519c63435d19e3a1314de26b49a099d32ae7d0bc394b19a34331889'
});

const METSERA_COMBINED_READING_DOCUMENTS_20261017 = createRegisteredCombinedReadingRegistration({
  ...Object.fromEntries(Object.entries(METSERA_COMBINED_READING_PROCESS_20261017).filter(([key])=>key!=='registration_id')),
  registration_key:'metsera-combined-reading-documents-20261017',
  reading_revision:'5da709e4e4675dd48b80faea828eeb3836526c16cd25a71463a52d53dd101b29',
  preview_id:'combined-lawyer-reading-preview:fb6534f19acd2b7423cc0d1c61e931f3fea1997e1c866df795f35b169f661be2',
  layout_id:'combined-lawyer-reading-layout:da7f97c2c26580c1d5b872b0c7e91635a097960898f6fcc76938d0d2b5d0ea38'
});

const METSERA_BOARD_CLARITY_20261018=createRegisteredCombinedReadingRegistration({
  ...Object.fromEntries(Object.entries(METSERA_COMBINED_READING_DOCUMENTS_20261017).filter(([key])=>key!=='registration_id')),
  registration_key:'metsera-board-clarity-20261018',
  reading_revision:'559898e11d1edd93dd4f004841e0ac1d8744e700d649e76e6f0effaf1024e1b0',
  preview_id:'combined-lawyer-reading-preview:ad53acbacd4379798bde458b0947ff5f84a66d3f51dc03d1a2c1fe33cda4aedc',
  event_account_id:'combined-event-account:be3616a541f51764881d2ccdb7204398125c53fce18b3de580ed4d6856b42f26',
  layout_id:'combined-lawyer-reading-layout:f5b5b5dc443f294db56179163060950d2c0ccd25e354113cac474d0952847498'
});

const METSERA_BOARD_PREMIUMS_20261018=createRegisteredCombinedReadingRegistration({
  ...Object.fromEntries(Object.entries(METSERA_BOARD_CLARITY_20261018).filter(([key])=>key!=='registration_id')),
  registration_key:'metsera-board-premiums-20261018',
  reading_revision:'54e55a3cf8f3c1e9cfd42dbb9e1fc07e3104ac89957399783f5539aa52aea653',
  preview_id:'combined-lawyer-reading-preview:a9dea06abedde2ab660ab9ae9b07dc87c9309e418f75f8f30722c2c7b07c84b1',
  layout_id:'combined-lawyer-reading-layout:6e9fe1c9689a6dce618780946b04d68cfd25620a79ccadb54ebcc5febe28b3dc'
});

const METSERA_BOARD_VALUATIONS_20261018=createRegisteredCombinedReadingRegistration({
  ...Object.fromEntries(Object.entries(METSERA_BOARD_PREMIUMS_20261018).filter(([key])=>key!=='registration_id')),
  registration_key:'metsera-board-valuations-20261018',
  reading_revision:'46663538a72a49ab6cea28d4b8754ea9b3a99fd380616b79a25673bccd5d5845',
  preview_id:'combined-lawyer-reading-preview:aa7032a72807fd198fe120c66f4f948b61a26704c2bca11808bbaeff7669093a',
  layout_id:'combined-lawyer-reading-layout:3d262cf79664da8433518fe9844885ffb4becac89446f0612c2fb8a81e53b763'
});

const SECUREWORKS_COMBINED_READING_20261018=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "secureworks-combined-reading-20261018",
  "transaction_id": "ff042ff69423e017686ef6fa9503e72dcf17c32a03fd93ce01dd9e1d8a9ac14c",
  "analysis_run_id": "analysis-run:5921733fa3b472fc5c8a7673d31603c757b7eebeb798c26a34162b6249c6ecd2",
  "analysis_snapshot_id": "analysis-snapshot:b78c2a64b53d7c0cff7611159d641bb07d11823c3a0071f3f909aca8031bc98c",
  "source_bundle_id": "local-source-bundle:b61c5fe8c48f0068422a61c594e720b683283a00768b8824272194e60f31f695",
  "reading_revision": "fdb731aa0e6cff8d8c9934d9fcef06cf196eb740bae8d704c322cbdec653c4b3",
  "preview_id": "combined-lawyer-reading-preview:6cb1797b31b4b883aeeaef1eee71bc5fbc2f19e2cefcdc16dbaa8f47cd6592da",
  "source_account_id": "ordinary-chronological-account:af52a00b884dff4426cba55c47d84d9ea44020ab2a6ddb29f825ca902d44df0c",
  "fact_account_id": "combined-fact-account:7f8de50db30d48fc73318896680bd544b27553a4deb60dd72795a667910df1ca",
  "event_account_id": "combined-event-account:701534420557db1023cbb6f1f8fcaa36acddd0fa17dd13c570a962c033f3f873",
  "source_index_id": "combined-lawyer-reading-source-index:9e31eb8b388a26983068dfc9cdd025bd24ec13c16d7e85551292c30faace7903",
  "layout_id": "combined-lawyer-reading-layout:2779f424456783ad57b5528e20b7d8dfa175e050f44c86b96a9ebd65c715e375"
});

const SECUREWORKS_COMBINED_CHART_20261018=createRegisteredCombinedReadingRegistration({
  ...Object.fromEntries(Object.entries(SECUREWORKS_COMBINED_READING_20261018).filter(([key])=>key!=='registration_id')),
  registration_key:'secureworks-combined-chart-20261018',
  reading_revision:'685e610148a2331e1318d27e67ce5f5f2f87cd1e6b1c4be20779c7a779ca89cc',
  preview_id:'combined-lawyer-reading-preview:70285474c41136881885fe69527fd3a70af3bedc9245965473c56e1f4fb21099',
  layout_id:'combined-lawyer-reading-layout:c3047316f38f0c29cbaa9ecc5bc97fe8ade0097ee49657f596e723a4346a95d0'
});
const SECUREWORKS_DOCUMENT_HISTORY_20261018=createRegisteredCombinedReadingRegistration({
  ...Object.fromEntries(Object.entries(SECUREWORKS_COMBINED_CHART_20261018).filter(([key])=>key!=='registration_id')),
  registration_key:'secureworks-document-history-20261018',
  reading_revision:'2050a7dee97bf318ded0d4f19160884dca23727b09c5dde750abab7188829b0d',
  preview_id:'combined-lawyer-reading-preview:033e285f0af010e8ef2c2e604e85a75258fac1674fb7dca8c069976e3cb9925d',
  layout_id:'combined-lawyer-reading-layout:007028b4f0e5d902d22de75fbea68d9d178654b82f6c41b18cd7334acfb647e6'
});
const SECUREWORKS_READING_NOTES_20261018=createRegisteredCombinedReadingRegistration({
  ...Object.fromEntries(Object.entries(SECUREWORKS_DOCUMENT_HISTORY_20261018).filter(([key])=>key!=='registration_id')),
  registration_key:'secureworks-reading-notes-20261018',
  reading_revision:'0b5748e95e81a4298fd55cb53e20695da964c9a888372a37f4aa27750415c190',
  preview_id:'combined-lawyer-reading-preview:ecb6abf9553a922f5743c046d6498c2fc6c58988909ff107c000aad82c77fe3a',
  layout_id:'combined-lawyer-reading-layout:2753f62003556277c29c0c1bd47bea59056f4c6c05418730dc63c0911efb8d64'
});
const SECUREWORKS_PRIOR_BIDS_20261018=createRegisteredCombinedReadingRegistration({
  ...Object.fromEntries(Object.entries(SECUREWORKS_READING_NOTES_20261018).filter(([key])=>key!=='registration_id')),
  registration_key:'secureworks-prior-bid-reading-20261018',
  analysis_snapshot_id:'analysis-snapshot:a0cb18c224e11889520a897358f8f9907a07bba883b6f9094ea9cf3f2249281b',
  reading_revision:'d40ef1111a5079ae5645931a9227f594a5a9f265bcb1cb44165c82c1baffcd22',
  preview_id:'combined-lawyer-reading-preview:d2992a927e2a7178e94094960b030f9ecf685b9b79141ba7f6517636594d1d65',
  source_account_id:'ordinary-chronological-account:d2600412acb9255d7808a4d14981cb604ec7b88a3a08dacd84a4dcd6c88f6c8d',
  fact_account_id:'combined-fact-account:bb6bd868d162e9b34bae042e9da4df0f013f38b03421a4cdb9ecd9092d6b4b1f',
  event_account_id:'combined-event-account:6ed04972e80b149973d5c06d630e3803502334518a55a742d6e14cb5a8a2d3eb',
  source_index_id:'combined-lawyer-reading-source-index:763f77a0340b86b6179caee69077862a158252226dc22bc54fa3a08e9d891f01',
  layout_id:'combined-lawyer-reading-layout:1ca3c7bfd45e9bc5a4f8c78111502071cf55e298fbcb620c616a9ce8286aaebf'
});
const {registration:TALEO_REVIEWED_READING_20261019,artifact:taleoArtifact}=require('./registered-taleo-reading');
const {registration:INPHI_REVIEWED_READING_20261019,artifact:inphiArtifact}=require('./registered-inphi-reading');
const {registration:INPHI_ATTENDANCE_READING_20261019,artifact:inphiAttendanceArtifact}=require('./registered-inphi-attendance-reading');
const {registration:INPHI_BID_ATTACHED_READING_20261019,artifact:inphiBidAttachedArtifact}=require('./registered-inphi-bid-attached-reading');
const {registration:KCS_REVIEWED_READING_20261019,artifact:kcsArtifact}=require('./registered-kcs-reading');
const {registration:KCS_MAY8_READING_20261019,artifact:kcsMay8Artifact}=require('./registered-kcs-may8-reading');
const {registration:QTS_REVIEWED_READING_20261019,artifact:qtsArtifact}=require('./registered-qts-reading');
const {registration:TIFFANY_REVIEWED_READING_20261019,artifact:tiffanyArtifact}=require('./registered-tiffany-reading');
const {registration:TIFFANY_REPAIRED_READING_20261019,artifact:tiffanyRepairedArtifact}=require('./registered-tiffany-repaired-reading');
const {registration:TIFFANY_DISCUSSION_READING_20261019,artifact:tiffanyDiscussionArtifact}=require('./registered-tiffany-meeting-discussion-reading');
const DEFAULT_REGISTRATIONS=[KCS_MAY8_READING_20261019,INPHI_BID_ATTACHED_READING_20261019,TIFFANY_REPAIRED_READING_20261019,TIFFANY_REVIEWED_READING_20261019,QTS_REVIEWED_READING_20261019,KCS_REVIEWED_READING_20261019,INPHI_ATTENDANCE_READING_20261019,INPHI_REVIEWED_READING_20261019,TALEO_REVIEWED_READING_20261019,METSERA_BOARD_CLARITY_20261018,SECUREWORKS_PRIOR_BIDS_20261018,METSERA_COMBINED_READING_V4,METSERA_COMBINED_READING_FINAL_20260914,
  METSERA_COMBINED_READING_PRIVATE_20260914,METSERA_COMBINED_READING_CONTEXT_PRODUCT_20260914,
  METSERA_COMBINED_READING_TOPICS_20261017,METSERA_COMBINED_READING_PROCESS_20261017,METSERA_COMBINED_READING_DOCUMENTS_20261017,
  SECUREWORKS_COMBINED_READING_20261018,SECUREWORKS_COMBINED_CHART_20261018,SECUREWORKS_DOCUMENT_HISTORY_20261018,SECUREWORKS_READING_NOTES_20261018,
  METSERA_BOARD_PREMIUMS_20261018,METSERA_BOARD_VALUATIONS_20261018];
DEFAULT_REGISTRATIONS.unshift(TIFFANY_DISCUSSION_READING_20261019);
const {registration:METSERA_DETAIL_CONSOLIDATED_LOCAL_20261027,artifact:metseraDetailConsolidatedArtifact}=require('./registered-metsera-detail-consolidated-reading');
DEFAULT_REGISTRATIONS.push(METSERA_DETAIL_CONSOLIDATED_LOCAL_20261027);
const {registration:METSERA_BOARD_DETAIL_CONSOLIDATED_LOCAL_20261027,artifact:metseraBoardDetailConsolidatedArtifact}=require('./registered-metsera-board-detail-consolidated-reading');
DEFAULT_REGISTRATIONS.push(METSERA_BOARD_DETAIL_CONSOLIDATED_LOCAL_20261027);
const {registration:INPHI_SOURCE_QUALIFICATIONS_20261019,artifact:inphiSourceQualificationsArtifact}=require('./registered-inphi-source-qualifications-reading');
DEFAULT_REGISTRATIONS.unshift(INPHI_SOURCE_QUALIFICATIONS_20261019);
const {registration:TALEO_ADVICE_READING_20261019,artifact:taleoAdviceArtifact}=require('./registered-taleo-advice-reading');
DEFAULT_REGISTRATIONS.unshift(TALEO_ADVICE_READING_20261019);
const {registration:TALEO_ADVICE_REVIEWED_READING_20261019,artifact:taleoAdviceReviewedArtifact}=require('./registered-taleo-advice-reviewed-reading');
DEFAULT_REGISTRATIONS.unshift(TALEO_ADVICE_REVIEWED_READING_20261019);
const {registration:KCS_NEXT_READING_20261019,artifact:kcsNextArtifact}=require('./registered-kcs-next-reading');
DEFAULT_REGISTRATIONS.unshift(KCS_NEXT_READING_20261019);
const {registration:KCS_SEPT2_READING_20261019,artifact:kcsSept2Artifact}=require('./registered-kcs-sept2-reading');
DEFAULT_REGISTRATIONS.unshift(KCS_SEPT2_READING_20261019);
const {registration:KCS_ACTIVITY_READING_20261019,artifact:kcsActivityArtifact}=require('./registered-kcs-activity-reading');
DEFAULT_REGISTRATIONS.unshift(KCS_ACTIVITY_READING_20261019);
const {registration:KCS_MAY21_READING_20261019,artifact:kcsMay21Artifact}=require('./registered-kcs-may21-reading');
DEFAULT_REGISTRATIONS.unshift(KCS_MAY21_READING_20261019);
const {registration:KCS_MARCH3_READING_20261019,artifact:kcsMarch3Artifact}=require('./registered-kcs-march3-reading');
DEFAULT_REGISTRATIONS.unshift(KCS_MARCH3_READING_20261019);
const {registration:KCS_FINAL_WINDOW_READING_20261019,artifact:kcsFinalWindowArtifact}=require('./registered-kcs-final-window-reading');
DEFAULT_REGISTRATIONS.unshift(KCS_FINAL_WINDOW_READING_20261019);
const {registration:KCS_MARCH16_READING_20261019,artifact:kcsMarch16Artifact}=require('./registered-kcs-march16-reading');
DEFAULT_REGISTRATIONS.unshift(KCS_MARCH16_READING_20261019);
const {registration:TIFFANY_OCT28_READING_20261019,artifact:tiffanyOct28Artifact}=require('./registered-tiffany-oct28-detail-reading');
DEFAULT_REGISTRATIONS.unshift(TIFFANY_OCT28_READING_20261019);
const {registration:TIFFANY_NEGOTIATION_READING_20261019,artifact:tiffanyNegotiationArtifact}=require('./registered-tiffany-negotiation-reading');
DEFAULT_REGISTRATIONS.unshift(TIFFANY_NEGOTIATION_READING_20261019);
const {registration:TIFFANY_CENTERVIEW_READING_20261019,artifact:tiffanyCenterviewArtifact}=require('./registered-tiffany-centerview-reading');
DEFAULT_REGISTRATIONS.unshift(TIFFANY_CENTERVIEW_READING_20261019);
const {registration:TIFFANY_NOV3_READING_20261019,artifact:tiffanyNov3Artifact}=require('./registered-tiffany-nov3-reading');
DEFAULT_REGISTRATIONS.unshift(TIFFANY_NOV3_READING_20261019);
const {registration:TIFFANY_NOV21_READING_20261019,artifact:tiffanyNov21Artifact}=require('./registered-tiffany-nov21-reading');
DEFAULT_REGISTRATIONS.unshift(TIFFANY_NOV21_READING_20261019);
const {registration:TIFFANY_NEGOTIATION_ACTIVITY_READING_20261019,artifact:tiffanyNegotiationActivityArtifact}=require('./registered-tiffany-negotiation-activity-reading');
DEFAULT_REGISTRATIONS.unshift(TIFFANY_NEGOTIATION_ACTIVITY_READING_20261019);
const {registration:TIFFANY_DRAFTING_DOCUMENT_READING_20261019,artifact:tiffanyDraftingDocumentArtifact}=require('./registered-tiffany-drafting-document-reading');
DEFAULT_REGISTRATIONS.unshift(TIFFANY_DRAFTING_DOCUMENT_READING_20261019);
const {registration:TIFFANY_ACTIVITY_PERIODS_READING_20261019,artifact:tiffanyActivityPeriodsArtifact}=require('./registered-tiffany-activity-periods-reading');
DEFAULT_REGISTRATIONS.unshift(TIFFANY_ACTIVITY_PERIODS_READING_20261019);
const {registration:TALEO_REPORTED_QUOTATION_20261019,artifact:taleoReportedQuotationArtifact}=require('./registered-taleo-reported-quotation-reading');
DEFAULT_REGISTRATIONS.unshift(TALEO_REPORTED_QUOTATION_20261019);
const {registration:QTS_MAY14_READING_20261019,artifact:qtsMay14Artifact}=require('./registered-qts-may14-reading');
DEFAULT_REGISTRATIONS.unshift(QTS_MAY14_READING_20261019);
const {registration:QTS_JUNE6_READING_20261019,artifact:qtsJune6Artifact}=require('./registered-qts-june6-reading');
DEFAULT_REGISTRATIONS.unshift(QTS_JUNE6_READING_20261019);
const {registration:INPHI_OCT23_READING_20261019,artifact:inphiOct23Artifact}=require('./registered-inphi-oct23-reading');
DEFAULT_REGISTRATIONS.unshift(INPHI_OCT23_READING_20261019);
const {registration:INPHI_OCT7_READING_20261019,artifact:inphiOct7Artifact}=require('./registered-inphi-oct7-reading');
DEFAULT_REGISTRATIONS.unshift(INPHI_OCT7_READING_20261019);
const {registration:INPHI_OCT7_CONTACTS_READING_20261019,artifact:inphiOct7ContactsArtifact}=require('./registered-inphi-oct7-contacts-reading');
DEFAULT_REGISTRATIONS.unshift(INPHI_OCT7_CONTACTS_READING_20261019);
const DEFAULT_ARTIFACTS=Object.fromEntries(DEFAULT_REGISTRATIONS.map(row=>[row.registration_id,
  {sourceDirectory:SOURCE_DIRECTORY,previewDirectory:PREVIEW_DIRECTORY,dealName:'Metsera / Pfizer',searchAvailable:true}]));
DEFAULT_ARTIFACTS[TALEO_REVIEWED_READING_20261019.registration_id]=taleoArtifact;
DEFAULT_ARTIFACTS[TALEO_ADVICE_READING_20261019.registration_id]=taleoAdviceArtifact;
DEFAULT_ARTIFACTS[TALEO_ADVICE_REVIEWED_READING_20261019.registration_id]=taleoAdviceReviewedArtifact;
DEFAULT_ARTIFACTS[TALEO_REPORTED_QUOTATION_20261019.registration_id]=taleoReportedQuotationArtifact;
DEFAULT_ARTIFACTS[KCS_NEXT_READING_20261019.registration_id]=kcsNextArtifact;
DEFAULT_ARTIFACTS[KCS_SEPT2_READING_20261019.registration_id]=kcsSept2Artifact;
DEFAULT_ARTIFACTS[KCS_ACTIVITY_READING_20261019.registration_id]=kcsActivityArtifact;
DEFAULT_ARTIFACTS[KCS_MAY21_READING_20261019.registration_id]=kcsMay21Artifact;
DEFAULT_ARTIFACTS[KCS_MARCH3_READING_20261019.registration_id]=kcsMarch3Artifact;
DEFAULT_ARTIFACTS[KCS_FINAL_WINDOW_READING_20261019.registration_id]=kcsFinalWindowArtifact;
DEFAULT_ARTIFACTS[KCS_MARCH16_READING_20261019.registration_id]=kcsMarch16Artifact;
const {registration:KCS_SOURCE33_READING_20261019,artifact:kcsSource33Artifact}=require('./registered-kcs-source33-reading');
DEFAULT_REGISTRATIONS.push(KCS_SOURCE33_READING_20261019);
DEFAULT_ARTIFACTS[KCS_SOURCE33_READING_20261019.registration_id]=kcsSource33Artifact;
const {registration:KCS_THREE_DETAILS_READING_20261019,artifact:kcsThreeDetailsArtifact}=require('./registered-kcs-three-details-reading');
DEFAULT_REGISTRATIONS.push(KCS_THREE_DETAILS_READING_20261019);
DEFAULT_ARTIFACTS[KCS_THREE_DETAILS_READING_20261019.registration_id]=kcsThreeDetailsArtifact;
const {registration:KCS_FOUR_SOURCE_READING_20261019,artifact:kcsFourSourceArtifact}=require('./registered-kcs-four-source-reading');
DEFAULT_REGISTRATIONS.push(KCS_FOUR_SOURCE_READING_20261019);
DEFAULT_ARTIFACTS[KCS_FOUR_SOURCE_READING_20261019.registration_id]=kcsFourSourceArtifact;
const {registration:KCS_SOURCE10_READING_20261019,artifact:kcsSource10Artifact}=require('./registered-kcs-source10-reviewed-contact-reading');
DEFAULT_REGISTRATIONS.push(KCS_SOURCE10_READING_20261019);
DEFAULT_ARTIFACTS[KCS_SOURCE10_READING_20261019.registration_id]=kcsSource10Artifact;
DEFAULT_ARTIFACTS[INPHI_REVIEWED_READING_20261019.registration_id]=inphiArtifact;
DEFAULT_ARTIFACTS[INPHI_ATTENDANCE_READING_20261019.registration_id]=inphiAttendanceArtifact;
DEFAULT_ARTIFACTS[INPHI_BID_ATTACHED_READING_20261019.registration_id]=inphiBidAttachedArtifact;
DEFAULT_ARTIFACTS[KCS_REVIEWED_READING_20261019.registration_id]=kcsArtifact;
DEFAULT_ARTIFACTS[KCS_MAY8_READING_20261019.registration_id]=kcsMay8Artifact;
DEFAULT_ARTIFACTS[QTS_REVIEWED_READING_20261019.registration_id]=qtsArtifact;
DEFAULT_ARTIFACTS[QTS_MAY14_READING_20261019.registration_id]=qtsMay14Artifact;
DEFAULT_ARTIFACTS[QTS_JUNE6_READING_20261019.registration_id]=qtsJune6Artifact;
DEFAULT_ARTIFACTS[INPHI_OCT23_READING_20261019.registration_id]=inphiOct23Artifact;
DEFAULT_ARTIFACTS[INPHI_OCT7_READING_20261019.registration_id]=inphiOct7Artifact;
DEFAULT_ARTIFACTS[INPHI_OCT7_CONTACTS_READING_20261019.registration_id]=inphiOct7ContactsArtifact;
const {registration:INPHI_TWO_AGGREGATE_READING_20261019,artifact:inphiTwoAggregateArtifact}=require('./registered-inphi-two-aggregate-reading');
DEFAULT_REGISTRATIONS.push(INPHI_TWO_AGGREGATE_READING_20261019);
DEFAULT_ARTIFACTS[INPHI_TWO_AGGREGATE_READING_20261019.registration_id]=inphiTwoAggregateArtifact;
DEFAULT_ARTIFACTS[TIFFANY_REVIEWED_READING_20261019.registration_id]=tiffanyArtifact;
DEFAULT_ARTIFACTS[TIFFANY_REPAIRED_READING_20261019.registration_id]=tiffanyRepairedArtifact;
DEFAULT_ARTIFACTS[TIFFANY_DISCUSSION_READING_20261019.registration_id]=tiffanyDiscussionArtifact;
DEFAULT_ARTIFACTS[TIFFANY_OCT28_READING_20261019.registration_id]=tiffanyOct28Artifact;
DEFAULT_ARTIFACTS[TIFFANY_NEGOTIATION_READING_20261019.registration_id]=tiffanyNegotiationArtifact;
DEFAULT_ARTIFACTS[TIFFANY_CENTERVIEW_READING_20261019.registration_id]=tiffanyCenterviewArtifact;
DEFAULT_ARTIFACTS[TIFFANY_NOV3_READING_20261019.registration_id]=tiffanyNov3Artifact;
DEFAULT_ARTIFACTS[TIFFANY_NOV21_READING_20261019.registration_id]=tiffanyNov21Artifact;
DEFAULT_ARTIFACTS[TIFFANY_NEGOTIATION_ACTIVITY_READING_20261019.registration_id]=tiffanyNegotiationActivityArtifact;
DEFAULT_ARTIFACTS[TIFFANY_DRAFTING_DOCUMENT_READING_20261019.registration_id]=tiffanyDraftingDocumentArtifact;
DEFAULT_ARTIFACTS[TIFFANY_ACTIVITY_PERIODS_READING_20261019.registration_id]=tiffanyActivityPeriodsArtifact;
const {registration:TIFFANY_OCT18_ACTIVITY_READING_20261019,artifact:tiffanyOct18ActivityArtifact}=require('./registered-tiffany-oct18-activity-reading');
DEFAULT_REGISTRATIONS.push(TIFFANY_OCT18_ACTIVITY_READING_20261019);
DEFAULT_ARTIFACTS[TIFFANY_OCT18_ACTIVITY_READING_20261019.registration_id]=tiffanyOct18ActivityArtifact;
const {registration:TIFFANY_COMMUNICATED_POSITION_READING_20261019,artifact:tiffanyCommunicatedPositionArtifact}=require('./registered-tiffany-communicated-position-reading');
DEFAULT_REGISTRATIONS.push(TIFFANY_COMMUNICATED_POSITION_READING_20261019);
DEFAULT_ARTIFACTS[TIFFANY_COMMUNICATED_POSITION_READING_20261019.registration_id]=tiffanyCommunicatedPositionArtifact;
DEFAULT_ARTIFACTS[INPHI_SOURCE_QUALIFICATIONS_20261019.registration_id]=inphiSourceQualificationsArtifact;
DEFAULT_ARTIFACTS[SECUREWORKS_COMBINED_READING_20261018.registration_id]={
  sourceDirectory:'.extract-runs/combined-product-secureworks-20261017',
  previewDirectory:'.extract-runs/secureworks-product-preview-20261018',dealName:'SecureWorks / Sophos',searchAvailable:false};
DEFAULT_ARTIFACTS[SECUREWORKS_COMBINED_CHART_20261018.registration_id]={
  ...DEFAULT_ARTIFACTS[SECUREWORKS_COMBINED_READING_20261018.registration_id],
  previewDirectory:'.extract-runs/secureworks-product-chart-20261018',searchAvailable:true};
DEFAULT_ARTIFACTS[SECUREWORKS_DOCUMENT_HISTORY_20261018.registration_id]={
  ...DEFAULT_ARTIFACTS[SECUREWORKS_COMBINED_CHART_20261018.registration_id],
  previewDirectory:'.extract-runs/secureworks-document-history-20261018'};
DEFAULT_ARTIFACTS[SECUREWORKS_READING_NOTES_20261018.registration_id]={
  ...DEFAULT_ARTIFACTS[SECUREWORKS_DOCUMENT_HISTORY_20261018.registration_id],
  previewDirectory:'.extract-runs/secureworks-reading-notes-20261018'};
DEFAULT_ARTIFACTS[SECUREWORKS_PRIOR_BIDS_20261018.registration_id]={
  ...DEFAULT_ARTIFACTS[SECUREWORKS_READING_NOTES_20261018.registration_id],
  previewDirectory:'.extract-runs/secureworks-prior-bid-reading-20261018',
  referenceCorrectionParent:{file:'.extract-runs/secureworks-reading-notes-20261018/basis.json',
    receipt_id:'combined-prior-bid-reading-rebind:8fef1d248f993a82bc8635b6ad77a015f4db140b2acbc51c54944d6298d4bfb1',
    sha256:'2277752b282c47e0519df96f72853165bdec2c22f872d595f3e59e894dfbcd37',
    revision:SECUREWORKS_READING_NOTES_20261018.reading_revision}};
DEFAULT_ARTIFACTS[METSERA_COMBINED_READING_DOCUMENTS_20261017.registration_id].compiled = {
  path: '.extract-runs/compiled-private-readers-20261018/metsera.json',
  sha256: '84431ef8ee90922cfc517237a37f43a8d609f2fcda3f95577ade95c5d60ccbbc'
};
DEFAULT_ARTIFACTS[METSERA_BOARD_CLARITY_20261018.registration_id]={
  sourceDirectory:SOURCE_DIRECTORY,
  previewDirectory:'.extract-runs/metsera-board-clarity-final-20261018/previews',
  dealName:'Metsera / Pfizer',searchAvailable:true,
  compiled:{path:'.extract-runs/compiled-private-readers-20261018/metsera-board.json',
    sha256:'4c1f49e8d10df383c88763f397f23cbce33ad73556e5dc96abfb715af2d7ce89'}
};
DEFAULT_ARTIFACTS[SECUREWORKS_PRIOR_BIDS_20261018.registration_id].compiled = {
  path: '.extract-runs/compiled-private-readers-20261018/secureworks.json',
  sha256: 'f8b65b394c3cf0acdfa93b05ffd05487e3fa0820b50f90b08872887764510988'
};
DEFAULT_ARTIFACTS[SECUREWORKS_PRIOR_BIDS_20261018.registration_id].compiledDirectory
  = 'server-data/secureworks-hosted';
DEFAULT_ARTIFACTS[METSERA_BOARD_PREMIUMS_20261018.registration_id]={
  proposalHistoryReview:require('../../server-data/metsera-proposal-history-review.json'),
  sourceDirectory:SOURCE_DIRECTORY,previewDirectory:'.extract-runs/metsera-board-premiums-20261018/previews',
  dealName:'Metsera / Pfizer',searchAvailable:true,
  compiled:{path:'.extract-runs/compiled-private-readers-20261018/metsera-board-premiums.json',
    sha256:'4fb40edb1b1624565991a85022c6a1a5da247bb8bbdad14b1cb13e48fcffc900'}
};
DEFAULT_ARTIFACTS[METSERA_BOARD_VALUATIONS_20261018.registration_id]={
  proposalHistoryReview:require('../../server-data/metsera-board-valuations-proposal-history-review.json'),
  proposalRecipientReview:require('../../server-data/metsera-board-valuations-proposal-recipient-review.json'),
  boardTopicReview:require('../../server-data/metsera-board-valuations-board-topic-review.json'),
  boardTimingReview:require('../../server-data/metsera-board-valuations-board-timing-review.json'),
  supplementaryBoardTopicsReview:require('../../server-data/metsera-board-valuations-supplementary-topics-review.json'),
  sourceDirectory:SOURCE_DIRECTORY,previewDirectory:'.extract-runs/metsera-board-valuations-20261018/previews',
  dealName:'Metsera / Pfizer',searchAvailable:true,
  compiled:{path:'.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json',
    sha256:'8fc6ba1bf01550ccaa8241b46d0f5a4f677f145b722b61be9279a950c1aedeb8'}
};

DEFAULT_ARTIFACTS[METSERA_DETAIL_CONSOLIDATED_LOCAL_20261027.registration_id]=metseraDetailConsolidatedArtifact;
DEFAULT_ARTIFACTS[METSERA_BOARD_DETAIL_CONSOLIDATED_LOCAL_20261027.registration_id]=metseraBoardDetailConsolidatedArtifact;

async function readBasis(root, revision, previewDirectory=PREVIEW_DIRECTORY) {
  const filename = path.resolve(root, previewDirectory, `${revision}.basis.json`);
  return JSON.parse(await readBasisText(filename));
}

async function readBasisText(filename) {
  const stat = await fs.lstat(filename);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0
    || stat.size > MAX_BASIS_BYTES) throw new Error('REGISTERED_COMBINED_READING_BASIS_INVALID');
  const handle = await fs.open(filename,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.ino !== stat.ino || opened.dev !== stat.dev
      || opened.size !== stat.size) throw new Error('REGISTERED_COMBINED_READING_BASIS_INVALID');
    const text = await handle.readFile('utf8');
    const completed = await handle.stat();
    if (completed.ino !== opened.ino || completed.dev !== opened.dev
      || completed.size !== opened.size || Buffer.byteLength(text) !== opened.size) {
      throw new Error('REGISTERED_COMBINED_READING_BASIS_INVALID');
    }
    return text;
  } finally { await handle.close(); }
}

function bounded(value) {
  if (Buffer.byteLength(JSON.stringify(value)) > MAX_RESPONSE_BYTES) {
    throw new Error('READING_DEMAND_RESPONSE_TOO_LARGE');
  }
  return value;
}

function selectionOf(registration) {
  return Object.freeze({ selection_kind: registration.selection_kind,
    registration_key: registration.registration_key,
    transaction_id: registration.transaction_id,
    reading_revision: registration.reading_revision });
}

function registeredReadingForRevision(revision, registrationId=null){
  if(typeof revision!=='string'||!/^[a-f0-9]{64}$/.test(revision))throw Error('REGISTERED_READING_VERSION_INVALID');
  const entries=DEFAULT_REGISTRATIONS.filter(row=>row.reading_revision===revision
    &&(registrationId===null||row.registration_id===registrationId));
  if(entries.length>1)throw Error('REGISTERED_READING_VERSION_AMBIGUOUS');
  return entries.length===1?structuredClone(entries[0]):null;
}

function registeredReferenceCorrectionParent(revision){
  const entries=DEFAULT_REGISTRATIONS.filter(row=>row.reading_revision===revision);
  if(entries.length!==1)throw Error('REGISTERED_REFERENCE_CORRECTION_HISTORY_UNAVAILABLE');
  const parent=DEFAULT_ARTIFACTS[entries[0].registration_id]?.referenceCorrectionParent;
  if(!parent)throw Error('REGISTERED_REFERENCE_CORRECTION_HISTORY_UNAVAILABLE');
  return structuredClone(parent);
}

function createRegisteredCombinedReadingRuntime({ directory = require('../root').storylinesRoot(),
  registrations = DEFAULT_REGISTRATIONS, artifacts = DEFAULT_ARTIFACTS, loadPreview, loadBasis,
  loadSourceBundle, bindDetails, loadReportedOccurrenceAnalysis, useCompiled = true,
  resolver: suppliedResolver, initialPage: suppliedInitialPage } = {}) {
  const root = path.resolve(directory);
  const locations=structuredClone(artifacts);
  const location=input=>{
    const value=locations[input.registration_id];
    if(!value||!registrations.some(row=>row.registration_id===input.registration_id))throw new Error('REGISTERED_COMBINED_READING_LOCATION_MISSING');
    for(const key of ['sourceDirectory','previewDirectory']){
      if(typeof value[key]!=='string'||!path.resolve(root,value[key]).startsWith(path.join(root,'.extract-runs')+path.sep))
        throw new Error('REGISTERED_COMBINED_READING_LOCATION_INVALID');
    }
    return value;
  };
  const previewLoader = loadPreview || (input =>
    require('./lawyer-reading-preview').loadLawyerReadingPreview({ ...input,
      directory: root,versionDirectory:location(input).previewDirectory }));
  const basisLoader = async input => {
    const artifact=loadBasis&&!locations[input.registration_id]?{}:location(input);
    const basis=await (loadBasis?loadBasis(input):readBasis(root,input.reading_revision,artifact.previewDirectory));
    const trustedParent=artifact.referenceCorrectionParent;
    let parentBytes;
    if(trustedParent){
      const filename=path.resolve(root,trustedParent.file);
      if(!filename.startsWith(path.join(root,'.extract-runs')+path.sep))throw Error('REGISTERED_COMBINED_READING_LOCATION_INVALID');
      parentBytes=await readBasisText(filename);
    }
    require('./combined-reference-correction-history').verifyReferenceCorrectionHistory({
      basis,parentBytes,trustedParent,revision:input.reading_revision});
    return basis;
  };
  const sourceLoader = loadSourceBundle || (input => {
    const artifact=location(input),load=sourceDirectory=>require('../storylines/local-source-bundle').loadLocalSourceBundle({
      directory:path.resolve(root,sourceDirectory)});
    if(!artifact.sourceDirectories)return load(artifact.sourceDirectory);
    if(!Array.isArray(artifact.sourceDirectories)||artifact.sourceDirectories.length!==2
      ||artifact.sourceDirectories[0]!==artifact.sourceDirectory
      ||artifact.sourceDirectories.some(value=>typeof value!=='string'||!path.resolve(root,value).startsWith(path.join(root,'.extract-runs')+path.sep)))
      throw Error('REGISTERED_COMBINED_READING_LOCATION_INVALID');
    const sources=artifact.sourceDirectories.map(load);return {...sources[0],sources};
  });
  const dynamicResolver = createRegisteredCombinedReadingResolver({ registrations,
    loadPreview: previewLoader, loadBasis: basisLoader,
    loadSourceBundle: sourceLoader, ...(bindDetails ? { bindDetails } : {}),
    ...(loadReportedOccurrenceAnalysis===undefined?{}:{loadReportedOccurrenceAnalysis}) });
  const compiledResolvers = new Map();
  const resolver = suppliedResolver || Object.fromEntries(Object.keys(dynamicResolver).map(method => [method,
    async input => {
      const registration = registrations.find(row => row.registration_key === input?.registration_key);
      const compiled = registration && locations[registration.registration_id]?.compiled;
      if (!useCompiled || !compiled || loadPreview || loadBasis || loadSourceBundle || bindDetails || loadReportedOccurrenceAnalysis) {
        return dynamicResolver[method](input);
      }
      const selectionKeys=['selection_kind','registration_key','transaction_id','reading_revision'];
      const eventMethod=['resolveEvent','resolveCommentTarget','resolveEventDetail'].includes(method);
      const sourceMethod=['resolveSource','resolveSourceParagraph'].includes(method);
      const keys=[...selectionKeys,...(eventMethod?['event_id']:[]),...(sourceMethod?['source_index']:[])];
      const descriptors=input&&typeof input==='object'?Object.getOwnPropertyDescriptors(input):{};
      const plain=input&&!Array.isArray(input)&&[Object.prototype,null].includes(Object.getPrototypeOf(input))
        &&Reflect.ownKeys(descriptors).length===keys.length&&keys.every(key=>descriptors[key]?.enumerable
          &&Object.hasOwn(descriptors[key],'value'));
      const eventPattern=method==='resolveCommentTarget'?/^(?:occurrence|combined-timeline-group):[a-f0-9]{64}$/:/^occurrence:[a-f0-9]{64}$/;
      if(!plain||selectionKeys.some(key=>input[key]!==registration[key])
        ||(eventMethod&&(typeof input.event_id!=='string'||!eventPattern.test(input.event_id)))
        ||(sourceMethod&&(!Number.isSafeInteger(input.source_index)||input.source_index<0))) {
        return dynamicResolver[method](input);
      }
      let pending = compiledResolvers.get(registration.registration_id);
      if (!pending) {
        const compiledDirectory=locations[registration.registration_id]?.compiledDirectory;
        if(compiledDirectory!==undefined&&compiledDirectory!=='server-data/secureworks-hosted'){
          throw new Error('REGISTERED_COMBINED_READING_COMPILED_LOCATION_INVALID');
        }
        pending = Promise.resolve().then(() => require('./compiled-registered-reading')
          .loadCompiledRegisteredReadingResolver({
            directory:compiledDirectory?path.resolve(root,compiledDirectory):root,
            registration,
            compiled
          }));
        compiledResolvers.set(registration.registration_id, pending);
        pending.catch(() => {
          if (compiledResolvers.get(registration.registration_id) === pending) {
            compiledResolvers.delete(registration.registration_id);
          }
        });
      }
      return (await pending)[method](input);
    }]));

  const presentationsByBinding=new WeakMap();
  function freezePresentation(value){
    if(value&&typeof value==='object'&&!Object.isFrozen(value)){
      Object.values(value).forEach(freezePresentation);Object.freeze(value);
    }
    return value;
  }
  function cachedPresentation(resolved,key,build){
    let cache=presentationsByBinding.get(resolved.binding);
    if(!cache){cache=new Map();presentationsByBinding.set(resolved.binding,cache);}
    if(cache.has(key))return cache.get(key);
    const pending=Promise.resolve().then(build).then(freezePresentation);
    cache.set(key,pending);
    pending.catch(()=>{if(cache.get(key)===pending)cache.delete(key);});
    return pending;
  }

  function boardPresentation(event,detail) {
    if(event.card.kind!=='board')return null;
    const subjects=new Map();
    for(const subject of detail.event.subjects||[]) {
      if(subject.status!=='STATED'||typeof subject.value!=='string'||!subject.value.trim())continue;
      const indices=(subject.references||[]).flatMap(reference=>reference.source_indices||[]);
      if(!indices.length||indices.some(index=>!Number.isSafeInteger(index)||index<0))continue;
      const text=subject.value.trim(),sources=subjects.get(text)||new Set();
      indices.forEach(index=>sources.add(index));subjects.set(text,sources);
    }
    return {board_subjects:[...subjects].map(([text,sources])=>({text,source_units:[...sources].sort((a,b)=>a-b)})),
      ...(detail.event.concept_id==='governance.decision'?{board_is_meeting:false}
        :detail.event.concept_id==='meeting.occurrence'?{board_is_meeting:true}:{})};
  }

  async function proposalHistory(selection,resolved) {
    return cachedPresentation(resolved,'proposalHistory',async()=>{
    const review=locations[resolved.binding.registration_id]?.proposalHistoryReview;
    const owned=locations[resolved.binding.registration_id]?.ownedProposalHistory;
    const considerationBadgeReview=locations[resolved.binding.registration_id]?.considerationBadgeReview;
    if(considerationBadgeReview!==undefined&&!review)throw Error('PROPOSAL_HISTORY_PRESENTATION_REVIEW_INVALID');
    if(!review&&!owned)return null;
    const ids=new Set([...resolved.preview.draft.events.filter(event=>event.card.kind==='proposal').map(event=>event.id),
      ...(review?.entries||[]).map(row=>row.event_id),...(owned?.entries||[]).map(row=>row.event_id)]);
    const details=await Promise.all([...ids].map(async event_id=>(await resolver.resolveEventDetail({...selection,event_id})).event_detail));
    const recipientReview=locations[resolved.binding.registration_id]?.proposalRecipientReview;
    const indices=new Set([...(review?.entries||[]),...(recipientReview?.relations||[])].map(row=>row.source.index));
    const sources=await Promise.all([...indices].map(async source_index=>(await resolver.resolveSource({...selection,source_index})).source));
    const history=review?require('./combined-proposal-history-presentation').prepareProposalHistoryPresentation({preview:resolved.preview,details,review,sources,considerationBadgeReview}):null;
    const combined=owned?require('./owned-proposal-history-presentation').ownedProposalHistory({preview:resolved.preview,details,selection:owned,history}):history;
    return require('./combined-proposal-recipient-presentation').applyProposalRecipientPresentation({history:combined,details,sources,review:recipientReview});
    });
  }

  async function boardTopics(selection,resolved,details) {
    return cachedPresentation(resolved,'boardTopics',async()=>{
    const review=locations[resolved.binding.registration_id]?.boardTopicReview;
    const timingReview=locations[resolved.binding.registration_id]?.boardTimingReview;
    const supplementaryReview=locations[resolved.binding.registration_id]?.supplementaryBoardTopicsReview;
    if(!review&&!timingReview&&!supplementaryReview)return {};
    const checked=details||await Promise.all(resolved.preview.draft.events.filter(event=>event.card.kind==='board')
      .map(async event=>(await resolver.resolveEventDetail({...selection,event_id:event.id})).event_detail));
    const indices=[...new Set([...(review?.entries||[]).flatMap(row=>row.evidence.map(e=>e.source.index)),
      ...(timingReview?.entries||[]).map(row=>row.source.index),...(supplementaryReview?.entries||[]).map(row=>row.source.index)])];
    const sources=await Promise.all(indices.map(async source_index=>(await resolver.resolveSource({...selection,source_index})).source));
    const topics=review?require('./combined-board-topic-presentation').prepareBoardTopicPresentation({
      preview:resolved.preview,details:checked,sources,review}):{};
    const timings=timingReview?require('./combined-board-timing-presentation').prepareBoardTimingPresentation({
      preview:resolved.preview,details:checked,sources,review:timingReview}):{};
    const supplementary=supplementaryReview?require('./combined-board-supplementary-topics').prepareSupplementaryBoardTopics({
      preview:resolved.preview,details:checked,sources,review:supplementaryReview}):{};
    return Object.fromEntries([...new Set([...Object.keys(topics),...Object.keys(timings),...Object.keys(supplementary)])]
      .map(id=>[id,{...topics[id],...timings[id],...supplementary[id]}]));
    });
  }

  async function detailReviews(selection,resolved,eventId=null) {
    return cachedPresentation(resolved,'detailReviews:'+eventId,async()=>{
    const artifact=locations[resolved.binding.registration_id]||{},result={};
    for(const key of ['contingentScheduleReview','adviceListReview','proposalTermCollapseReview']){
      if(!Object.hasOwn(artifact,key))continue;
      const review=artifact[key],event=resolved.preview.draft.events.find(row=>row.id===review?.event_id);
      if(!event||review.reading_revision!==resolved.preview.revision)throw Error('EXPLICIT_DETAIL_PRESENTATION_REVIEW_INVALID');
      if(eventId!==null&&event.id!==eventId)continue;
      const {event_detail:detail}=await resolver.resolveEventDetail({...selection,event_id:event.id});
      require('../storylines/reviewed-detail-presentation').reviewedDetailPresentation({detail,event,reviews:{[key]:review}});
      (result[event.id]||={})[key]=review;
    }
    return result;
    });
  }

  async function readPage(selection) {
    const resolved = await resolver.resolvePreview(selection);
    if(suppliedInitialPage)return suppliedInitialPage(selection);
    return cachedPresentation(resolved,'page',async()=>{
    await detailReviews(selection,resolved);
    const history=await proposalHistory(selection,resolved);
    const boardDetails=[];
    const presentations=await Promise.all(resolved.preview.draft.events.filter(event=>event.card.kind==='board'
      ||(event.card.kind==='event'&&event.date?.precision==='UNKNOWN')).map(async event=>{
      const {event_detail}=await resolver.resolveEventDetail({...selection,event_id:event.id});
      if(event.card.kind==='board')boardDetails.push(event_detail);
      return [event.id,boardPresentation(event,event_detail)
        ||require('./combined-adviser-background-presentation').adviserBackgroundPresentation(event_detail)];
    }));
    const topics=await boardTopics(selection,resolved,boardDetails);
    const meetingReview=locations[resolved.binding.registration_id]?.meetingDisplayJoinReview;
    let meetingJoins=null;
    if(meetingReview!==undefined){
      if(!Array.isArray(meetingReview?.entries))throw Error('MEETING_DISPLAY_JOIN_REVIEW_INVALID');
      const indices=[...new Set(meetingReview.entries.flatMap(row=>[row.primary.source.index,row.repeated.source.index]))];
      const sources=await Promise.all(indices.map(async source_index=>(await resolver.resolveSource({...selection,source_index})).source));
      meetingJoins=require('./combined-meeting-display-joins').prepareMeetingDisplayJoins({
        preview:resolved.preview,details:boardDetails,sources,review:meetingReview});
    }
    await reviewedTopicHistory(selection,resolved);
    await proposalValueHistories(selection,resolved);
    return { binding: resolved.binding,
      preview: {...createSharedReadingInitialPayload(resolved.preview),presentation:{events:Object.fromEntries(presentations.map(([id,value])=>[id,topics[id]?{...value,...topics[id]}:value])),
        ...(history?{proposal_history:history}:{}),...(meetingJoins?{meeting_display_joins:meetingJoins}:{})}},
      dealName:locations[resolved.binding.registration_id]?.dealName||'Deal storyline',
      searchAvailable:locations[resolved.binding.registration_id]?.searchAvailable===true };
    });
  }

  async function reviewedTopicHistory(selection,resolved) {
    return cachedPresentation(resolved,'topicHistory',async()=>{
    const explicit=locations[resolved.binding.registration_id]?.topicHistoryReview;
    const review=explicit===undefined?require('../../server-data/metsera-party2-cvr-efforts-history-review.json'):explicit;
    if(explicit===undefined&&resolved.preview.revision!==review.reading_revision)return null;
    if(!review||review.reading_revision!==resolved.preview.revision)throw Error('REVIEWED_TOPIC_HISTORY_INVALID');
    const ids=[...new Set(review.rows.map(row=>row.event_id))];
    const details=await Promise.all(ids.map(async event_id=>(await resolver.resolveEventDetail({...selection,event_id})).event_detail));
    const indices=[...new Set(review.rows.flatMap(row=>row.evidence.map(e=>e.evidence.source_index)))];
    const sources=await Promise.all(indices.map(async source_index=>(await resolver.resolveSource({...selection,source_index})).source));
    return require('./reviewed-topic-history').prepareReviewedTopicHistory({preview:resolved.preview,details,sources,review});
    });
  }

  async function proposalValueHistories(selection,resolved) {
    return cachedPresentation(resolved,'proposalValues',async()=>{
    const details=await Promise.all(resolved.preview.draft.events.filter(event=>event.card.kind==='proposal')
      .map(async event=>(await resolver.resolveEventDetail({...selection,event_id:event.id})).event_detail));
    return require('./explicit-proposal-value-history').prepareProposalValueHistories({details,revision:resolved.preview.revision});
    });
  }

  async function demand(selection, input) {
    const query = parseDemandQuery(input);
    const resolved = await resolver.resolvePreview(selection);
    if (query.revision !== resolved.binding.reading_revision
      || query.preview_id !== resolved.binding.preview_id) {
      throw new Error('READING_DEMAND_REVISION_CHANGED');
    }
    let result = await runLawyerReadingDemand(input, { loadPreview: async options => {
      if (options.source !== 'shared' || options.revision !== resolved.binding.reading_revision) {
        throw new Error('READING_DEMAND_REVISION_CHANGED');
      }
      return resolved.preview;
    }, loadPreparedDetail: async () => {
      if(query.mode==='background'){
        const {paragraph}=await resolver.resolveSourceParagraph({...selection,source_index:query.index});
        return {reading_revision:resolved.binding.reading_revision,getSourceParagraph:()=>paragraph};
      }
      const eventIds=query.mode==='view'&&query.view==='process'
        ?resolved.preview.draft.events.map(event=>event.id):query.event_ids;
      const details = await Promise.all(eventIds.map(event_id =>
        resolver.resolveEventDetail({ ...selection, event_id })));
      const byId = new Map(details.map(row => [row.event_detail.event.event_id,
        row.event_detail]));
      return { reading_revision: resolved.binding.reading_revision,
        getEventDetail: eventId => byId.get(eventId) };
    } });
    if(query.mode==='events'){
      const topics=result.events.some(event=>event.card.kind==='board')?await boardTopics(selection,resolved):{};
      const reviews=Object.assign({},...await Promise.all(result.events.map(event=>detailReviews(selection,resolved,event.id))));
      const values=result.events.some(event=>event.card.kind==='proposal')?await proposalValueHistories(selection,resolved):{};
      const history=await reviewedTopicHistory(selection,resolved);
      result={...result,events:result.events.map(event=>{
      const board=boardPresentation(event,event.preparedDetail);
      const presentation=board?{...board,...topics[event.id]}
        :require('./combined-adviser-background-presentation').adviserBackgroundPresentation(event.preparedDetail);
      return {...event,presentation:{...presentation,
        ...(reviews[event.id]?{detail_reviews:reviews[event.id]}:{}),
        proposal_value_history:values[event.id]||null,
        topic_history:history?.event_id===event.id?history:null}};
    })};}
    if(query.mode==='search'&&query.view==='proposals'){
      const history=await proposalHistory(selection,resolved);
      if(history){const ids=new Set(history.entries.map(row=>row.event_id));
        const matches=require('../storylines/lawyer-reading-views').selectEvents(
          resolved.preview.draft.events.filter(event=>event.card.kind!=='proposal'&&ids.has(event.id)),
          {view:'timeline',kind:'all',query:query.q});
        const matched=new Set([...result.event_ids,...matches.map(event=>event.id)]);
        result={...result,event_ids:resolved.preview.draft.events.filter(event=>matched.has(event.id)).map(event=>event.id)};
      }
    }
    if(query.mode==='view'&&query.view==='documents'){
      const explicitDraft=event=>event.card?.kind==='event'
        &&/\bdrafts?\b.*\bmerger agreement\b|\bmerger agreement\b.*\bdrafts?\b/i.test(event.card.title||'')
        &&event.card_sources?.title?.length&&event.card_sources.title.every(index=>event.source_units?.includes(index));
      const candidates=resolved.preview.draft.events.filter(event=>explicitDraft(event)||event.card?.kind==='proposal'
        &&/\bdraft\b/i.test(event.card.title||'')
        &&(event.card.terms||[]).some(term=>term.record_ids?.length&&term.source_units?.length
          &&term.source_units.every(index=>event.source_units?.includes(index))));
      const verified=await Promise.all(candidates.map(async event=>{
        const detail=(await resolver.resolveEventDetail({...selection,event_id:event.id})).event_detail;
        return sourceBoundMergerDraft({...event,preparedDetail:detail})
          ||explicitDraft(event)&&detail?.event?.event_id===event.id?event.id:null;
      }));
      result={...result,event_ids:[...new Set([...result.event_ids,...verified.filter(Boolean)])]};
    }
    if (query.mode === 'sources') {
      const sources = await Promise.all(query.indices.map(source_index =>
        resolver.resolveSource({ ...selection, source_index })));
      result = { ...result, source_units: sources.map(row => ({
        index: row.source.index, text: row.source.text })) };
    }
    if(query.mode==='view'){
      const events=await cachedPresentation(resolved,'viewEvents:'+query.view,async()=>{
        const rows=[];
        for(const ids of chunks(result.event_ids,READING_DEMAND_EVENT_BATCH_SIZE)){
          let batch;
          try{batch=await demand(selection,{mode:'events',revision:query.revision,preview_id:query.preview_id,event_id:ids});}
          catch(error){if(error.message==='READING_DEMAND_RESPONSE_TOO_LARGE')return null;throw error;}
          rows.push(...(query.view==='process'?batch.events.map(processViewSummary):batch.events));
          if(Buffer.byteLength(JSON.stringify({...result,events:rows}))>MAX_RESPONSE_BYTES-1000)return null;
        }
        return rows;
      });
      if(events)result={...result,events,...(query.view==='process'?{detail_scope:READING_DEMAND_PROCESS_SUMMARY_SCOPE}:{})};
    }
    return bounded({ ...result, registration_id: resolved.binding.registration_id,
      binding_id: resolved.binding.binding_id });
  }

  function resolveCommentTarget(selection, eventId) {
    return resolver.resolveCommentTarget({ ...selection, event_id: eventId });
  }

  return Object.freeze({ readPage, demand, resolveCommentTarget });
}

let defaultRuntime;
function registeredCombinedReadingRuntime() {
  if (!defaultRuntime) defaultRuntime = createRegisteredCombinedReadingRuntime();
  return defaultRuntime;
}

module.exports = { SOURCE_DIRECTORY, PREVIEW_DIRECTORY, MAX_BASIS_BYTES,
  METSERA_BOARD_VALUATIONS_20261018,
  METSERA_BOARD_PREMIUMS_20261018,
  METSERA_BOARD_CLARITY_20261018,
  registeredReadingForRevision,registeredReferenceCorrectionParent,TALEO_REVIEWED_READING_20261019,
  SECUREWORKS_PRIOR_BIDS_20261018,
  SECUREWORKS_COMBINED_READING_20261018,
  SECUREWORKS_COMBINED_CHART_20261018,
  SECUREWORKS_DOCUMENT_HISTORY_20261018,
  SECUREWORKS_READING_NOTES_20261018,
  METSERA_COMBINED_READING_PROCESS_20261017,
  METSERA_COMBINED_READING_DOCUMENTS_20261017,
  METSERA_COMBINED_READING_TOPICS_20261017,
  METSERA_COMBINED_READING_V4, METSERA_COMBINED_READING_FINAL_20260914, METSERA_COMBINED_READING_PRIVATE_20260914, METSERA_COMBINED_READING_CONTEXT_PRODUCT_20260914, selectionOf, createRegisteredCombinedReadingRuntime,
  registeredCombinedReadingRuntime };
