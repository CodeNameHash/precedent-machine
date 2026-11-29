'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {saveSharedReadingPreview}=require('../lib/server/save-shared-reading-preview');
const {createRegisteredCombinedReadingRegistration}=require('../lib/server/registered-combined-reading-binding');
const {createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
const root=path.resolve(__dirname,'..'),baseline=path.join(root,'.extract-runs/secureworks-reading-baseline-20261017');
test('default Taleo registration serves all checked details while keeping recurring background off the timeline',
  {skip:!fs.existsSync(path.join(root,'.extract-runs/taleo-background-descendant-compiled-20261019/compiled.json'))},async()=>{
    const {TALEO_REVIEWED_READING_20261019:registration}=require('../lib/server/registered-combined-reading-runtime');
    const runtime=createRegisteredCombinedReadingRuntime({directory:root}),selection=selectionOf(registration);
    const page=await runtime.readPage(selection),events=page.preview.draft.events;
    assert.equal(page.dealName,'Taleo / Oracle');assert.equal(events.length,61);
    assert.equal(page.searchAvailable,true);
    assert.equal(events.filter(event=>event.timeline_visibility!=='DETAIL_ONLY').length,58);
    const hidden=events.filter(event=>event.timeline_visibility==='DETAIL_ONLY');
    assert.equal(hidden.length,3);assert(hidden.every(event=>event.source_units.length===1&&event.source_units[0]===0));
    const query={revision:registration.reading_revision,preview_id:registration.preview_id};
    for(const event of events){
      const detail=await runtime.demand(selection,{...query,mode:'events',event_id:event.id});
      assert.equal(detail.events[0].id,event.id);
      assert(!JSON.stringify(detail).includes('draft_correction_input'));
    }
    for(const view of ['documents','advisers','process'])await runtime.demand(selection,{...query,mode:'view',view});
    await assert.rejects(runtime.demand(selection,{...query,revision:'0'.repeat(64),mode:'events',event_id:events[0].id}),/REVISION_CHANGED/);
    const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime();
    const metadata=await search.metadata(selection);
    assert.equal(metadata.passageCount,40);assert.equal(metadata.recordCount,153);
    const status=await search.search(selection,{index:metadata.indexId,concept:'process.material_event',from:'2012-01-13',to:'2012-01-13'});
    const advice=await search.search(selection,{index:metadata.indexId,concept:'adviser.advice',from:'2012-01-13',to:'2012-01-13'});
    assert.equal(status.results.length,1);assert.equal(advice.results.length,0);
    assert(status.results[0].preview_link.includes(registration.reading_revision));
    const advisers=await search.search(selection,{index:metadata.indexId,party:'Qatalyst Partners'});
    assert.equal(advisers.coverage.matched_result_count,18);
  });
test('checked Taleo preview preparation retains reviewed document and adviser selections without serialising verification state',
  {skip:!fs.existsSync(path.join(root,'.extract-runs/taleo-reading-61-documents-20261019/reading.json'))},async()=>{
    const parent=fs.mkdtempSync(path.join(root,'.extract-runs/taleo-preparation-test-'));
    try{
      const prior=JSON.parse(fs.readFileSync(path.join(root,'.extract-runs/taleo-reading-61-documents-20261019/reading.json')));
      const output=path.join(parent,'preview');
      const result=await require('../scripts/experiments/prepare-existing-deal-preview.cjs').prepare({
        input_directory:'.extract-runs/taleo-reading-61-documents-20261019',
        source_directory:'.extract-runs/taleo-selected-audit-source-package-20261019',output_directory:output,
        retain_reviewed_views:true,deal_name:'Taleo / Oracle',registration_key:'taleo-preparation-test'});
      assert.equal(result.events,61);assert.equal(result.registration.reading_revision,prior.revision);
      const reading=JSON.parse(fs.readFileSync(path.join(output,'reading.json')));
      assert.deepEqual(reading.viewSelections,prior.viewSelections);
      const basis=JSON.parse(fs.readFileSync(path.join(output,'basis.json')));
      assert(!Object.hasOwn(basis,'draft_correction_input'));
      assert(Object.keys(JSON.parse(fs.readFileSync(path.join(output,'input-hashes.json')))).length>5);
      await assert.rejects(require('../scripts/experiments/prepare-existing-deal-preview.cjs').prepare({
        input_directory:'.extract-runs/taleo-reading-61-documents-20261019',
        source_directory:'.extract-runs/taleo-selected-audit-source-package-20261019',output_directory:path.join(parent,'refused'),
        deal_name:'Taleo / Oracle',registration_key:'taleo-refused-test'}),/EXISTING_SELECTIONS_REQUIRE_REVIEW/);
    }finally{fs.rmSync(parent,{recursive:true,force:true});}
  });
test('corrected Taleo opens all registered details with checked source origins and rejects a missing correction context',
  {skip:!fs.existsSync(path.join(root,'.extract-runs/taleo-reading-61-documents-20261019/reading.json'))},async()=>{
    const folder=fs.mkdtempSync(path.join(root,'.extract-runs/taleo-reader-test-'));
    try{
      const read=file=>JSON.parse(fs.readFileSync(file));
      const input=path.join(root,'.extract-runs/taleo-reading-61-documents-20261019');
      const original=read(path.join(input,'basis.json')),reading=read(path.join(input,'reading.json'));
      const checked=await require('../scripts/experiments/load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(original);
      const sourceDirectory='.extract-runs/taleo-selected-audit-source-package-20261019';
      const bundle=read(path.join(root,sourceDirectory,'local-source-bundle.json'));
      const ids=Object.fromEntries(['source_account_id','fact_account_id','event_account_id','source_index_id','layout_id'].map(key=>[key,reading[key]]));
      const body={schema:'storylines-combined-lawyer-reading-preview/1.0.0',...ids,revision:reading.revision,
        source_origin_id:require('../lib/server/combined-lawyer-reading-draft').createCombinedLawyerReadingDraft(checked.basis).source_origin_id,
        draft:reading.draft,viewSelections:reading.viewSelections,sourceUnits:bundle.source_units.map(({text},index)=>({index,text}))};
      const preview={...body,preview_id:contentId('combined-lawyer-reading-preview',body)};
      const registration=createRegisteredCombinedReadingRegistration({schema:'storylines-registered-combined-reading/1.0.0',
        selection_kind:'COMBINED_READING',registration_key:'taleo-corrected-test',transaction_id:bundle.transaction_id,
        analysis_run_id:original.source_account.read_scope.analysis_run_id,analysis_snapshot_id:original.source_account.analysis_snapshot_id,
        source_bundle_id:bundle.bundle_id,reading_revision:reading.revision,preview_id:preview.preview_id,...ids});
      const metadata={sourceDirectory,previewDirectory:path.relative(root,folder),dealName:'Taleo / Oracle',searchAvailable:false};
      saveSharedReadingPreview({directory:root,preview,basis:original,versionDirectory:metadata.previewDirectory});
      const options={directory:root,registrations:[registration],artifacts:{[registration.registration_id]:metadata}};
      await assert.rejects(createRegisteredCombinedReadingRuntime(options).readPage(selectionOf(registration)),/DETAIL_BINDING_INVALID/);
      const runtime=createRegisteredCombinedReadingRuntime({...options,loadBasis:async()=>checked.basis});
      const selection=selectionOf(registration),page=await runtime.readPage(selection);
      assert.equal(page.preview.draft.events.length,61);
      const query={revision:reading.revision,preview_id:preview.preview_id};
      for(const view of ['documents','advisers','process'])await runtime.demand(selection,{...query,mode:'view',view});
      for(const event of reading.draft.events){
        const detail=await runtime.demand(selection,{...query,mode:'events',event_id:event.id});
        assert.equal(detail.events[0].id,event.id);
        assert(!JSON.stringify(detail).includes('draft_correction_input'));
      }
      checked.verify();
    }finally{fs.rmSync(folder,{recursive:true,force:true});}
  });
test('document-history correction reaches demand and search without reusing the old page version',
  {skip:!fs.existsSync(path.join(root,'.extract-runs/secureworks-document-history-20261018/reading.json'))},async()=>{
    const {SECUREWORKS_DOCUMENT_HISTORY_20261018:registration,SECUREWORKS_COMBINED_CHART_20261018:prior}=require('../lib/server/registered-combined-reading-runtime');
    const runtime=createRegisteredCombinedReadingRuntime({directory:root}),selection=selectionOf(registration),page=await runtime.readPage(selection);
    const documents=page.preview.viewSelections.documents,ids=['e366896c','d73c12bc'].map(prefix=>documents.flatMap(row=>row.record_ids).find(id=>id.startsWith('combined-event-claim:'+prefix)));
    assert(ids.every(Boolean));assert(documents.some(row=>row.record_ids.length===10&&ids.every(id=>row.record_ids.includes(id))));
    const query={revision:registration.reading_revision,preview_id:registration.preview_id};
    const loaded=await runtime.demand(selection,{...query,mode:'view',view:'documents'});
    for(const [event_id,claim_id,indices]of [
      ['occurrence:e3bc114b65c1340a02909e12a460e8d2718f56fe1f247c35dd87b8292e1b50a1',ids[0],[65]],
      ['occurrence:b7ad2af3f9df05014350752694d0728fd36a28d9632e50f26aa7638d45042288',ids[1],[66,69]]]){
      assert(loaded.event_ids.includes(event_id));
      const detail=await runtime.demand(selection,{...query,mode:'events',event_id});
      const claim=Object.values(detail.events[0].detail).flat().find(row=>row.id===claim_id);
      assert.deepEqual(claim.source_units,indices);
      await assert.rejects(runtime.demand(selection,{...query,revision:prior.reading_revision,mode:'events',event_id}),/REVISION_CHANGED/);
    }
    const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime();
    const metadata=await search.metadata(selection),oldMetadata=await search.metadata(selectionOf(prior));
    assert.equal(metadata.indexId,oldMetadata.indexId);
    const results=await search.search(selection,{index:metadata.indexId,concept:'adviser.opinion',party:'Piper Sandler'});
    assert.equal(results.results.length,1);assert(results.results[0].preview_link.includes(registration.reading_revision));
    assert(!results.results[0].preview_link.includes(prior.reading_revision));
  });
test('SecureWorks single-signer correction reaches registered detail and documents without rebinding old versions',
  {skip:!fs.existsSync(path.join(root,'.extract-runs/secureworks-product-chart-20261018/reading.json'))},async()=>{
    const {SECUREWORKS_COMBINED_CHART_20261018:registration}=require('../lib/server/registered-combined-reading-runtime');
    const folder=path.join(root,'.extract-runs/secureworks-product-chart-20261018');
    const bytes=fs.readFileSync(path.join(folder,'basis.json')),basis=JSON.parse(bytes);
    const record=basis.fact_account.records.find(row=>row.record.record_id==='candidate:4377f3000ca33f38a583685922cb95f801666eac598a1a38b16f4bf15928f052').record;
    assert.deepEqual(record.value.parties,['Dell']);
    assert.equal(record.selected_revision_id,'revision:19dabedb6e216bff6102875fbc1ca9fca938c93dfc991ab75df86e5ee739dc0b');
    const runtime=createRegisteredCombinedReadingRuntime({directory:root}),selection=selectionOf(registration);
    const query={revision:registration.reading_revision,preview_id:registration.preview_id};
    const page=await runtime.readPage(selection),before=structuredClone(page.preview.viewSelections);
    const documents=await runtime.demand(selection,{...query,mode:'view',view:'documents'});
    assert(documents.event_ids.includes(record.occurrence_id));
    const response=await runtime.demand(selection,{...query,mode:'events',event_id:record.occurrence_id});
    const event=response.events[0];assert.equal(event.card.kind,'event');assert.deepEqual(event.source_units,[62]);
    const claim=event.detail.terms.find(row=>row.id==='combined-event-claim:fe94f81ba617fd5c0e1bf5b59993cd5fe474a2283e43614fb359f17e51606bad');
    assert.deepEqual(claim.source_units,[62]);assert.match(claim.text,/Dell entered into a joinder/);
    const old=JSON.parse(fs.readFileSync(path.join(root,'.extract-runs/secureworks-product-advisers-20261018/registration.json')));
    for(const changed of [{revision:old.reading_revision},{preview_id:old.preview_id}])
      await assert.rejects(runtime.demand(selection,{...query,...changed,mode:'events',event_id:record.occurrence_id}),/READING_DEMAND_REVISION_CHANGED/);
    assert.deepEqual((await runtime.readPage(selection)).preview.viewSelections,before);
    assert.equal(before.proposal_chart.length,21);
    assert.deepEqual(fs.readFileSync(path.join(folder,'basis.json')),bytes);
  });
test('current SecureWorks registration serves its complete chart and adviser work through normal demand',
  {skip:!fs.existsSync(path.join(root,'.extract-runs/secureworks-product-chart-20261018/reading.json'))},async()=>{
    const {SECUREWORKS_COMBINED_CHART_20261018:registration}=require('../lib/server/registered-combined-reading-runtime');
    const runtime=createRegisteredCombinedReadingRuntime({directory:root}),selection=selectionOf(registration);
    const page=await runtime.readPage(selection),rows=page.preview.viewSelections.proposal_chart;
    assert.equal(page.dealName,'SecureWorks / Sophos');assert.equal(page.preview.draft.events.length,124);
    assert.equal(rows.length,21);assert.equal(new Set(rows.map(row=>row.event_id)).size,14);
    const query={revision:registration.reading_revision,preview_id:registration.preview_id};
    for(const view of ['documents','advisers','process'])await runtime.demand(selection,{...query,mode:'view',view});
    const event=await runtime.demand(selection,{...query,mode:'events',event_id:'occurrence:12d22bfa600f293126d829d491e6dfe3420c393ce171a20c9459ad155ac289e6'});
    assert.match(JSON.stringify(event),/Morgan Stanley gave an oral opinion/);
    assert.match(JSON.stringify(event),/Piper Sandler gave an oral opinion/);
    const units=JSON.parse(fs.readFileSync(path.join(root,'.extract-runs/secureworks-product-chart-20261018/source-units.json')));
    const sources=await runtime.demand(selection,{...query,mode:'sources',index:['20','112','113']});
    assert.deepEqual(sources.source_units,[20,112,113].map(index=>({index,text:units[index].text})));
  });
test('trusted deal directories use real preview, basis and source loaders with no Metsera fallback',
  {skip:!fs.existsSync(path.join(baseline,'reading.json'))},async()=>{
    const directory=fs.mkdtempSync(path.join(os.tmpdir(),'registered-existing-deal-'));
    try{
      const read=file=>JSON.parse(fs.readFileSync(file));
      const reading=read(path.join(baseline,'reading.json')),basis=read(path.join(baseline,'basis.json')),
        units=read(path.join(baseline,'source-units.json'));
      const bundle=read(path.join(root,'.extract-runs/combined-product-secureworks-20261017/local-source-bundle.json'));
      const ids=Object.fromEntries(['source_account_id','fact_account_id','event_account_id','source_index_id','layout_id'].map(key=>[key,reading[key]]));
      const body={schema:'storylines-combined-lawyer-reading-preview/1.0.0',...ids,revision:reading.revision,
        draft:reading.draft,viewSelections:reading.viewSelections,sourceUnits:units.map(({index,text})=>({index,text}))};
      const preview={...body,preview_id:contentId('combined-lawyer-reading-preview',body)};
      const sourceDirectory='.extract-runs/secureworks/source',previewDirectory='.extract-runs/secureworks/previews';
      saveSharedReadingPreview({directory,preview,basis,versionDirectory:previewDirectory,basis_serialisation:'COMPACT_JSON'});
      fs.mkdirSync(path.join(directory,sourceDirectory),{recursive:true});
      fs.writeFileSync(path.join(directory,sourceDirectory,'local-source-bundle.json'),JSON.stringify(bundle));
      const registration=createRegisteredCombinedReadingRegistration({schema:'storylines-registered-combined-reading/1.0.0',
        selection_kind:'COMBINED_READING',registration_key:'secureworks-local-test',transaction_id:bundle.transaction_id,
        analysis_run_id:basis.source_account.read_scope.analysis_run_id,analysis_snapshot_id:basis.source_account.analysis_snapshot_id,
        source_bundle_id:bundle.bundle_id,reading_revision:reading.revision,preview_id:preview.preview_id,...ids});
      const metadata={sourceDirectory,previewDirectory,dealName:'SecureWorks / Sophos',searchAvailable:false};
      const runtime=createRegisteredCombinedReadingRuntime({directory,registrations:[registration],artifacts:{[registration.registration_id]:metadata}});
      const selection=selectionOf(registration),page=await runtime.readPage(selection);
      assert.equal(page.dealName,'SecureWorks / Sophos');assert.equal(page.searchAvailable,false);
      assert.equal(page.preview.draft.events.length,124);
      const result=await runtime.demand(selection,{mode:'sources',revision:reading.revision,preview_id:preview.preview_id,index:['0','120']});
      assert.deepEqual(result.source_units,[0,120].map(index=>({index,text:units[index].text})));
      for(const artifacts of [{},{[registration.registration_id]:{...metadata,previewDirectory:'.extract-runs/wrong/previews'}},
        {[registration.registration_id]:{...metadata,sourceDirectory:'../outside'}}]){
        await assert.rejects(createRegisteredCombinedReadingRuntime({directory,registrations:[registration],artifacts}).readPage(selection));
      }
    }finally{fs.rmSync(directory,{recursive:true,force:true});}
  });
