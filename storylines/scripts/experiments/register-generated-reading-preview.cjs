'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createGeneratedSamplePreview}=require('../../lib/server/generated-reading-preview');
const {saveSharedReadingPreview}=require('../../lib/server/save-shared-reading-preview');
const {loadLawyerReadingPreview,SHARED_PREVIEW_LATEST_RELATIVE_PATH}=require('../../lib/server/lawyer-reading-preview');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const ROOT=path.resolve(__dirname,'../..');
const SOURCE='.extract-runs/combined-generated-preview-opening-20260913';
const ORIGINAL_BASIS='.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews/e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12.basis.json';
const HASHES={'generated-reading.json':'0b97e4ff3b8362e8c92d68f263e0aa5afada52816a2ec4001da6e463990d0ed7',
  'basis.json':'5ce4a25d16b24d6b2ff7d4e892e85892b6cdf8999dc5f60b02246e21d211782b',
  'source-units.json':'af122875ec77f5a4b7c6c488b6e7ac5e2b837faea8cf6fd5ed31a0dcf00b8613'};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function register({save=false}={}) {
  const inputs=Object.fromEntries(Object.entries(HASHES).map(([file,expected])=>{
    const bytes=fs.readFileSync(path.join(ROOT,SOURCE,file));if(hash(bytes)!==expected)throw Error('GENERATED_PREVIEW_INPUT_CHANGED');
    return [file,JSON.parse(bytes)];
  }));
  const oldBytes=fs.readFileSync(path.join(ROOT,ORIGINAL_BASIS));
  if(hash(oldBytes)!=='c3e749c262fcac7ccd10f908acf2bdcd6ab408ec0af66c1a993091a02723f39c')throw Error('GENERATED_PREVIEW_FACT_BASIS_CHANGED');
  const old=JSON.parse(oldBytes),reading=inputs['generated-reading.json'],sourceUnits=inputs['source-units.json'],generationBasis=inputs['basis.json'];
  const {account_id,...factBody}=old.fact_account;
  if(account_id!==reading.fact_account_id||account_id!==contentId('combined-fact-account',factBody))throw Error('GENERATED_PREVIEW_FACT_BASIS_CHANGED');
  const canonical=loadLocalSourceBundle({directory:path.join(ROOT,'.extract-runs/combined-product-metsera-20260913')}).readCanonicalBytes();
  if(hash(canonical)!==old.fact_account.source_binding.canonical_sha256)throw Error('GENERATED_PREVIEW_SOURCE_CHANGED');
  for(const [index,unit]of sourceUnits.entries())if(unit.index!==index
    ||!Buffer.from(unit.text).equals(canonical.subarray(unit.start_byte,unit.end_byte)))throw Error('GENERATED_PREVIEW_SOURCE_CHANGED');
  const preview=createGeneratedSamplePreview({reading,source_units:sourceUnits,held_events:generationBasis.held_events});
  const basis={fact_account:old.fact_account,source_account:old.source_account,event_account:reading.event_account,
    source_index:reading.source_index,layout:reading.layout,generated_preview_inputs:HASHES,generation_basis:generationBasis,
    generated_preview_status:preview.preview_status,original_generated_revision:reading.revision,
    registration:'IMMUTABLE_ALTERNATE_ONLY_NO_SELECTION',source_semantics:'NOT_CHECKED',human_review_state:'NOT_REVIEWED',fact_acceptance:false};
  const selectionBefore=fs.readFileSync(path.join(ROOT,SHARED_PREVIEW_LATEST_RELATIVE_PATH));
  if(save)saveSharedReadingPreview({directory:ROOT,preview,basis});
  if(!fs.readFileSync(path.join(ROOT,SHARED_PREVIEW_LATEST_RELATIVE_PATH)).equals(selectionBefore))throw Error('SELECTED_PREVIEW_CHANGED_DURING_REGISTRATION');
  if(save) {
    const loaded=await loadLawyerReadingPreview({directory:ROOT,source:'shared',revision:preview.revision});
    if(loaded.revision!==preview.revision||loaded.draft?.events.length!==16)throw Error('GENERATED_PREVIEW_LOAD_FAILED');
  }
  return {saved:save,revision:preview.revision,preview_id:preview.preview_id,coverage:preview.preview_status,
    href:`/storylines/admin/prototype/lawyer-timeline?source=shared&revision=${preview.revision}`,selection_sha256:hash(selectionBefore),
    preview_sha256:hash(JSON.stringify(preview,null,2)+'\n'),basis_sha256:hash(JSON.stringify(basis,null,2)+'\n')};
}
if(require.main===module)register({save:process.argv.includes('--save')}).then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error);process.exitCode=1;});
module.exports={register};
