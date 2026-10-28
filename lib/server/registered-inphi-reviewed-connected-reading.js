'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  schema:'storylines-registered-combined-reading/1.0.0',selection_kind:'COMBINED_READING',registration_key:'inphi-reviewed-connected-20261027',
  transaction_id:'abfdb4f5c776c89e00b5d2e2c669bada6951aaaec7d50aad0f3880da3d1e25df',
  analysis_run_id:'analysis-run:d8f9bc055c655503d5018f1a485db9c5b94d96d85df20be3701c73d9de6e7ac7',
  analysis_snapshot_id:'analysis-snapshot:c5580ffdd48b151df97ecf5bb45184f55bbe609daa29366401b9039c66636365',
  source_bundle_id:'local-source-bundle:b48c935aa83430cebe08470031414b32b1f2ed0384fe37a62adc497684f024b2',
  reading_revision:'f968922dd8625da134a5ed1d63e3b8473e917777a5b7fa0d272e9c0120f0098b',
  preview_id:'combined-lawyer-reading-preview:18753555596ae16c13665a290e84cadde03a2976eca8cb6f15dce5d83f0b1ca4',
  source_account_id:'ordinary-chronological-account:f7d8129dad6328b4483e42a2b6d9e5e99b68ba76d21a33d6a062b82ca700b869',
  fact_account_id:'combined-fact-account:4c56b92c73550372a251511243220396429d192e91b60536719fcc5e5ca044c3',
  event_account_id:'combined-event-account:e09d710e2509c34871aeb1511f5b129c2e4a53a574064699cfe0ac0505c4d66f',
  source_index_id:'combined-lawyer-reading-source-index:aa2821117012e277c4df1bbfcaeaa5536983a31750bdb288afa15dad4b7844f1',
  layout_id:'combined-lawyer-reading-layout:d2d179003351701075b04dc41b4cd2449d45dc57e4f96011255154fcb1ee4fff'});
const artifact={sourceDirectory:'.extract-runs/inphi-ordinary214-audit27-20261020-v2/registry/intake/7d2f750640528fa469ea536d709002bf53dfa84f1fe5050c8990f5bce0f003f0/source',
  previewDirectory:'.extract-runs/inphi-reviewed-connected-private-20261028-v1',dealName:'Inphi / Marvell',searchAvailable:true};
module.exports={registration,artifact};
