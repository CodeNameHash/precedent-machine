'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const {isDeepStrictEqual}=require('node:util');
const {inspectSharedPreview,inspectSharedPreviewSelection,SHARED_PREVIEW_VERSIONS_RELATIVE_PATH,
  SHARED_PREVIEW_LATEST_RELATIVE_PATH,SHARED_PREVIEW_SELECTION_SCHEMA}=require('./lawyer-reading-preview');
function serialised(value,compact=false) {
  return JSON.stringify(value,null,compact?undefined:2)+'\n';
}
function regularBytes(filename,bytes) {
  const stat=fs.lstatSync(filename);
  return stat.isFile()&&!stat.isSymbolicLink()&&fs.readFileSync(filename,'utf8')===bytes;
}
function publishImmutablePair(folder,revision,basis,basisCompact,preview) {
  const basisFile=path.join(folder,revision+'.basis.json'),previewFile=path.join(folder,revision+'.json');
  const basisBytes=serialised(basis,basisCompact),previewBytes=serialised(preview);
  const basisExists=fs.existsSync(basisFile),previewExists=fs.existsSync(previewFile);
  if(basisExists||previewExists) {
    if(!basisExists||!previewExists||!regularBytes(basisFile,basisBytes)||!regularBytes(previewFile,previewBytes)) {
      throw Error('SHARED_PREVIEW_SAVED_VERSION_CHANGED');
    }
    return;
  }
  const stage=fs.mkdtempSync(path.join(folder,`.${revision}.tmp-`));
  const stagedBasis=path.join(stage,'basis.json'),stagedPreview=path.join(stage,'preview.json');
  let basisPublished=false;
  try {
    fs.writeFileSync(stagedBasis,basisBytes,{flag:'wx',mode:0o600});
    fs.writeFileSync(stagedPreview,previewBytes,{flag:'wx',mode:0o600});
    if(fs.readFileSync(stagedBasis,'utf8')!==basisBytes||fs.readFileSync(stagedPreview,'utf8')!==previewBytes) {
      throw Error('SHARED_PREVIEW_STAGING_CHANGED');
    }
    fs.linkSync(stagedBasis,basisFile);basisPublished=true;
    fs.linkSync(stagedPreview,previewFile);
  } catch(error) {
    if(basisPublished&&fs.existsSync(basisFile)){
      const published=fs.lstatSync(basisFile),staged=fs.lstatSync(stagedBasis);
      if(published.dev===staged.dev&&published.ino===staged.ino)fs.unlinkSync(basisFile);
    }
    throw error;
  } finally {
    fs.rmSync(stage,{recursive:true,force:true});
  }
}
function saveSharedReadingPreview({directory,preview,basis,basis_serialisation='PRETTY_JSON',versionDirectory=null}) {
  if(!['PRETTY_JSON','COMPACT_JSON'].includes(basis_serialisation))throw Error('SHARED_PREVIEW_SERIALISATION_INVALID');
  if(!path.isAbsolute(directory)||inspectSharedPreview(preview).length||!basis
    ||basis.fact_account?.account_id!==preview.fact_account_id
    ||basis.event_account?.event_account_id!==preview.event_account_id
    ||basis.layout?.layout_id!==preview.layout_id)throw Error('SHARED_PREVIEW_SAVE_INVALID');
  if(preview.preview_status&&basis.event_account.events?.length!==preview.preview_status.total_event_count)throw Error('SHARED_PREVIEW_COVERAGE_INVALID');
  if(preview.draft.events.some(event=>Object.hasOwn(event,'card_support'))) {
    const reading=require('./combined-lawyer-reading-draft').createCombinedLawyerReadingDraft(basis);
    if(basis.detail_consolidation_review?.schema!=='reviewed-event-detail-consolidation/2'
      ||reading.revision!==preview.revision||!isDeepStrictEqual(reading.draft,preview.draft))throw Error('SHARED_PREVIEW_CARD_SUPPORT_INVALID');
  }
  const folder=path.resolve(directory,versionDirectory||SHARED_PREVIEW_VERSIONS_RELATIVE_PATH);
  if(!folder.startsWith(path.join(path.resolve(directory),'.extract-runs')+path.sep))throw Error('SHARED_PREVIEW_DIRECTORY_INVALID');
  fs.mkdirSync(folder,{recursive:true});
  const folderStat=fs.lstatSync(folder);
  const expectedReal=path.resolve(fs.realpathSync(path.resolve(directory)),path.relative(path.resolve(directory),folder));
  if(!folderStat.isDirectory()||folderStat.isSymbolicLink()||fs.realpathSync(folder)!==expectedReal)throw Error('SHARED_PREVIEW_DIRECTORY_INVALID');
  publishImmutablePair(folder,preview.revision,basis,basis_serialisation==='COMPACT_JSON',preview);
  return {revision:preview.revision,preview_id:preview.preview_id};
}
function selectSharedReadingPreview({directory,revision,expected_selection_id=null}) {
  if(!path.isAbsolute(directory)||!/^[a-f0-9]{64}$/.test(revision))throw Error('SHARED_PREVIEW_SELECTION_INVALID');
  const folder=path.join(directory,SHARED_PREVIEW_VERSIONS_RELATIVE_PATH),latest=path.join(directory,SHARED_PREVIEW_LATEST_RELATIVE_PATH);
  const lock=path.join(folder,'selection.lock');
  const fd=fs.openSync(lock,'wx');
  let temporary;
  try {
    let previous=null;
    try {previous=JSON.parse(fs.readFileSync(latest,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
    if(previous&&inspectSharedPreviewSelection(previous).length)throw Error('SHARED_PREVIEW_PREVIOUS_SELECTION_INVALID');
    if((previous?.selection_id||null)!==expected_selection_id)throw Error('SHARED_PREVIEW_SELECTION_CHANGED');
    const preview=JSON.parse(fs.readFileSync(path.join(folder,revision+'.json'),'utf8'));
    if(preview.revision!==revision||inspectSharedPreview(preview).length)throw Error('SHARED_PREVIEW_SELECTION_TARGET_INVALID');
    const body={schema:SHARED_PREVIEW_SELECTION_SCHEMA,revision,preview_id:preview.preview_id};
    const selection={...body,selection_id:contentId('combined-lawyer-reading-preview-selection',body)};
    temporary=path.join(folder,`selection-${randomUUID()}.tmp`);
    fs.writeFileSync(temporary,JSON.stringify(selection,null,2)+'\n',{flag:'wx'});
    fs.renameSync(temporary,latest);temporary=null;
    return selection;
  } finally {
    fs.closeSync(fd);fs.unlinkSync(lock);
    if(temporary)fs.unlinkSync(temporary);
  }
}
module.exports={saveSharedReadingPreview,selectSharedReadingPreview};
