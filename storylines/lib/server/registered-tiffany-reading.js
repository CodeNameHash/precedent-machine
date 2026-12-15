'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  schema:'storylines-registered-combined-reading/1.0.0',
  selection_kind:'COMBINED_READING',
  registration_key:'tiffany-reviewed-background-20261019',
  transaction_id:'bb45e1fbb3160dfd941cd0ddb898d30909e65d5e2ea54a4245791ae836e707aa',
  analysis_run_id:'analysis-run:bdc7f6f3c53b2a67e44ddc1abeb3fdbf6fe225c1d50dbda199da055d7ed9ecdc',
  analysis_snapshot_id:'analysis-snapshot:d47ab3209aac662dc5fc7b20a5811d96dfbfbadfe7555b37e6c066437579b575',
  source_bundle_id:'local-source-bundle:510c564b63b72bb5d34331bf4490cb472147e6c07e24ac88e6682d4d01c68c38',
  reading_revision:'29b5373d805121bbb7fe0706aabd944d2b53521f5c65e52ad68c02053b14c95c',
  preview_id:'combined-lawyer-reading-preview:cbd7cd47b1fdcafe66a97f0343e6674c5628d4b6d1e27ad25e522d23b2cde088',
  source_account_id:'ordinary-chronological-account:780a63753cf3e8c3da7524bd91bda6d1c6d9dd3f343ee102a5eafbe0bf740089',
  fact_account_id:'combined-fact-account:f2cc3ffb0501f173101b60c228a9dc61533a4e49e95d112409e5955b7cc51d8c',
  event_account_id:'combined-event-account:0239cc7a9a4a38059951895706de554604c0eaf97fd24a76624f2b906c4a3a72',
  source_index_id:'combined-lawyer-reading-source-index:114867b0467edcffd8b843d6b1fc8693700fd28dea4ffd1d9fafebd298355be6',
  layout_id:'combined-lawyer-reading-layout:2fe0210ade7bea8a4289337371487fd97d5f027aa54fcddc6b12746a6b05603f'
});
const artifact={
  sourceDirectory:'.extract-runs/tiffany-selected-audit-source-package-20261019',
  previewDirectory:'.extract-runs/tiffany-approval-preview-20261019',
  dealName:'Tiffany / LVMH',searchAvailable:false,
  compiled:{path:'.extract-runs/tiffany-approval-compiled-20261019/compiled.json',
    sha256:'1b8a46f1ef73690364509f9cecbe0657c30b268541fd5cc2d59a388ec7ac5368'}
};
module.exports={registration,artifact};
