'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),Module=require('node:module');

const repository=path.resolve(__dirname,'..');
const finalSource=path.join(repository,'.extract-runs/inphi-reviewed-connected-reading-final-20261027-v1');
const sourceDirectory=path.join(repository,'.extract-runs/inphi-ordinary214-audit27-20261020-v2/registry/intake/7d2f750640528fa469ea536d709002bf53dfa84f1fe5050c8990f5bce0f003f0/source');
const input='.extract-runs/inphi-reviewed-connected-reading-final-20261027-v1';
const output='.extract-runs/inphi-reviewed-connected-private-20261028-v1';
const revision='f968922dd8625da134a5ed1d63e3b8473e917777a5b7fa0d272e9c0120f0098b';
const preparationId='combined-search-preparation:ad1d5544dc246eb8bb26f4f1cd31e63ae7cde5d12f30210c6bca82d6234de22e';

function writable(directory){if(!fs.existsSync(directory))return;for(const entry of fs.readdirSync(directory,{withFileTypes:true}))if(entry.isDirectory())writable(path.join(directory,entry.name));fs.chmodSync(directory,0o700);}
function sealDirectories(directory){for(const entry of fs.readdirSync(directory,{withFileTypes:true}))if(entry.isDirectory())sealDirectories(path.join(directory,entry.name));fs.chmodSync(directory,0o500);}
function clean(root){writable(root);fs.rmSync(root,{recursive:true,force:true});}
function fixture(){const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-private-install-')));fs.mkdirSync(path.join(root,'.extract-runs'),{recursive:true});fs.cpSync(finalSource,path.join(root,input),{recursive:true});return root;}
function installer(root){
  const filename=path.join(repository,'scripts/experiments/install-inphi-reviewed-connected-private.cjs');
  let source=fs.readFileSync(filename,'utf8');
  source=source.replace("const root=fs.realpathSync(path.resolve(__dirname,'../..'))",`const root=${JSON.stringify(root)}`)
    .replace("require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:path.join(root,SOURCE)})","{bundle:{bundle_id:SOURCE_BUNDLE_ID}}");
  const value=new Module(filename,module);value.filename=filename;value.paths=Module._nodeModulePaths(path.dirname(filename));value._compile(source,filename);return value.exports;
}
function fixedRuntimes(root){
  const original=fs.realpathSync,filename=require.resolve('../lib/server/inphi-reviewed-connected-private-runtime'),verifier=require.resolve('../lib/server/inphi-reviewed-connected-private-package');
  fs.realpathSync=function(value,...rest){return path.resolve(value)===repository?root:original.call(this,value,...rest);};
  delete require.cache[filename];delete require.cache[verifier];
  try{return require(filename).inphiReviewedConnectedPrivateRuntimes();}finally{fs.realpathSync=original;delete require.cache[filename];delete require.cache[verifier];}
}
function response(){return{headers:{},statusCode:200,setHeader(key,value){this.headers[key]=value;},status(code){this.statusCode=code;return this;},json(value){this.value=value;return this;}};}

test('fixed installer publishes one immutable private package and safely reuses it',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/inphi-reviewed-connected-reading-final-20261027-v1')) return;
  const root=fixture();try{
    const api=installer(root);assert.deepEqual(Object.keys(api),['installFixedInphiPrivateReading']);assert.throws(()=>api.installFixedInphiPrivateReading('override'),/ARGUMENTS_INVALID/);
    const first=api.installFixedInphiPrivateReading();assert.equal(first.reused,false);assert.equal(first.receipt.provider_calls,0);assert.equal(first.receipt.production_enabled,false);assert.equal(first.receipt.registration_performed,false);
    assert.equal(first.receipt.latest_changed,false);assert.equal(first.receipt.defaults_changed,false);assert.equal(first.receipt.current_private_readings_changed,false);
    const directory=path.join(root,output),version=preparationId.split(':')[1];assert.deepEqual(fs.readdirSync(directory).sort(),[revision+'.basis.json',revision+'.json','install-receipt.json',version].sort());
    assert.deepEqual(fs.readdirSync(path.join(directory,version)).sort(),['preparation.json','search-index.json','semantic-review.json']);
    const preview=JSON.parse(fs.readFileSync(path.join(directory,revision+'.json'))),basis=JSON.parse(fs.readFileSync(path.join(directory,revision+'.basis.json')));
    assert.equal(preview.draft.events.length,106);assert.equal(preview.sourceUnits.length,76);assert.equal(preview.draft.events.filter(row=>row.timeline_visibility==='DETAIL_ONLY').length,15);
    assert.deepEqual(['process','documents','advisers'].map(key=>basis.layout.views[key].length),[1,6,2]);
    const prepared=require('../scripts/experiments/prepare-metsera-combined-search.cjs').loadSavedPreparation({directory,preparation_id:preparationId});assert.equal(prepared.index.events.length,106);assert.equal(prepared.index.background_passages.length,76);
    assert.equal(api.installFixedInphiPrivateReading().reused,true);assert(!fs.existsSync(path.join(directory,'latest.json')));assert(!fs.existsSync(path.join(directory,'default.json')));
  }finally{clean(root);}
});

test('fixed installer refuses changed input, partial output, symlinks, re-encoding, and writable saved content',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/inphi-reviewed-connected-reading-final-20261027-v1')) return;
  for(const mode of ['receipt','input-symlink','partial','output-symlink','receipt-reencoded','writable-file','writable-directory']){const root=fixture();try{
    const directory=path.join(root,output),foreign=path.join(root,'foreign');
    if(mode==='receipt'){fs.chmodSync(path.join(root,input),0o700);fs.chmodSync(path.join(root,input,'save-receipt.json'),0o600);fs.writeFileSync(path.join(root,input,'save-receipt.json'),'{}');}
    if(mode==='input-symlink'){fs.chmodSync(path.join(root,input),0o700);const file=path.join(root,input,'basis.json'),target=path.join(root,'target.json');fs.renameSync(file,target);fs.symlinkSync(target,file);}
    if(mode==='partial'){fs.mkdirSync(directory);fs.writeFileSync(path.join(directory,'foreign'),'preserve');}
    if(mode==='output-symlink'){fs.mkdirSync(foreign);fs.writeFileSync(path.join(foreign,'foreign'),'preserve');fs.symlinkSync(foreign,directory);}
    if(mode.startsWith('receipt-')||mode.startsWith('writable-')){installer(root).installFixedInphiPrivateReading();writable(directory);}
    if(mode==='receipt-reencoded'){const file=path.join(directory,'install-receipt.json'),value=JSON.parse(fs.readFileSync(file));fs.chmodSync(file,0o600);fs.writeFileSync(file,JSON.stringify(value,null,2));fs.chmodSync(file,0o400);sealDirectories(directory);}
    if(mode==='writable-file'){fs.chmodSync(path.join(directory,revision+'.json'),0o600);sealDirectories(directory);}
    if(mode==='writable-directory')fs.chmodSync(directory,0o700);
    assert.throws(()=>installer(root).installFixedInphiPrivateReading());
    if(mode==='partial')assert.equal(fs.readFileSync(path.join(directory,'foreign'),'utf8'),'preserve');
    if(mode==='output-symlink')assert.equal(fs.readFileSync(path.join(foreign,'foreign'),'utf8'),'preserve');
  }finally{clean(root);}}
});

test('installer cleanup never changes or removes a post-acquisition foreign replacement',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/inphi-reviewed-connected-reading-final-20261027-v1')) return;
  const root=fixture(),directory=path.join(root,output),owned=path.join(root,'owned-replaced-output'),original=fs.writeFileSync;let calls=0;
  try{
    fs.writeFileSync=function(target,...rest){calls++;const result=original.call(this,target,...rest);if(calls===7){fs.renameSync(directory,owned);fs.mkdirSync(directory,{mode:0o711});original.call(fs,path.join(directory,'foreign'),'preserve');}return result;};
    assert.throws(()=>installer(root).installFixedInphiPrivateReading(),/OUTPUT_REPLACED/);
    assert.equal(fs.readFileSync(path.join(directory,'foreign'),'utf8'),'preserve');assert.equal(fs.lstatSync(directory).mode&0o777,0o711);
  }finally{fs.writeFileSync=original;clean(root);}
});

test('explicit Inphi reading serves events, sources, connected views, search, and local authenticated page only',async(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/inphi-reviewed-connected-reading-final-20261027-v1')) return;
  const root=fixture();try{
    installer(root).installFixedInphiPrivateReading();
    const saved=require('../lib/server/registered-inphi-reviewed-connected-reading'),R=require('../lib/server/registered-combined-reading-runtime');
    const tempSource=path.join(root,path.relative(repository,sourceDirectory));fs.mkdirSync(tempSource,{recursive:true});fs.copyFileSync(path.join(sourceDirectory,'local-source-bundle.json'),path.join(tempSource,'local-source-bundle.json'));
    const actualBundle=require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:tempSource}),{reading:runtime,search}=fixedRuntimes(root),binding=require('../server-data/inphi-reviewed-connected-search-binding.json');
    const removedSource=path.join(root,'verified-source-removed-after-construction');fs.renameSync(tempSource,removedSource);fs.mkdirSync(tempSource);fs.writeFileSync(path.join(tempSource,'foreign'),'replacement');fs.rmSync(removedSource,{recursive:true,force:true});
    const installed=path.join(root,output),replaced=path.join(root,'verified-install-replaced-after-construction');writable(installed);fs.renameSync(installed,replaced);fs.mkdirSync(installed,{mode:0o500});
    const selection=R.selectionOf(saved.registration),page=await runtime.readPage(selection),query={revision,preview_id:saved.registration.preview_id};
    assert.equal(page.preview.draft.events.length,106);assert.equal(page.preview.draft.events.filter(row=>row.timeline_visibility==='DETAIL_ONLY').length,15);
    for(const view of ['process','documents','advisers'])assert((await runtime.demand(selection,{...query,mode:'view',view})).event_ids.length>0);
    const eventId=page.preview.draft.events[0].id;assert.equal((await runtime.demand(selection,{...query,mode:'events',event_id:eventId})).events[0].id,eventId);
    assert.equal((await runtime.demand(selection,{...query,mode:'sources',index:'0'})).source_units[0].text,actualBundle.bundle.source_units[0].text);
    await assert.rejects(runtime.demand(selection,{...query,revision:'0'.repeat(64),mode:'events',event_id:eventId}));
    await assert.rejects(runtime.demand(selection,{...query,mode:'sources',index:'76'}));
    const metadata=await search.metadata(selection);assert.equal(metadata.passageCount,76);assert.equal(metadata.indexId,binding.index_id);
    const results=await search.search(selection,{index:metadata.indexId,q:'Marvell'});assert(results.results.length>0);assert(results.results.some(row=>row.preview_link?.includes('registration_key='+selection.registration_key)));
    await assert.rejects(search.search(selection,{index:'combined-search-index:'+'0'.repeat(64),q:'Marvell'}));
    const {resolveRegisteredCombinedReadingPage}=require('../lib/server/registered-combined-reading-page'),{transaction_id,...selectors}=selection,route={dealId:transaction_id,...selectors,view:'timeline'};
    let res=response(),resolved=await resolveRegisteredCombinedReadingPage({req:{},res,params:{dealId:transaction_id},query:route,env:{NODE_ENV:'development'}},{authenticate:()=>true,runtimeProvider:()=>runtime,searchRuntimeProvider:()=>search});assert.equal(resolved.props.registeredCombinedReading.revision,revision);
    res=response();await resolveRegisteredCombinedReadingPage({req:{},res,params:{dealId:transaction_id},query:route,env:{NODE_ENV:'development'}},{authenticate:()=>{throw Error('no');},runtimeProvider:()=>runtime});assert.equal(res.statusCode,401);
    assert.deepEqual(await resolveRegisteredCombinedReadingPage({req:{},res:response(),params:{dealId:transaction_id},query:route,env:{NODE_ENV:'production',VERCEL_ENV:'production'}},{authenticate:()=>true,runtimeProvider:()=>runtime}),{notFound:true});
    assert.deepEqual(await resolveRegisteredCombinedReadingPage({req:{},res:response(),params:{dealId:transaction_id},query:{...route,reading_revision:'0'.repeat(64)},env:{NODE_ENV:'development'}},{authenticate:()=>true,runtimeProvider:()=>runtime}),{notFound:true});
    assert.equal(require('../lib/server/current-private-readings').CURRENT_PRIVATE_READINGS.some(row=>row.registration.registration_id===saved.registration.registration_id),false);
  }finally{clean(root);}
});

test('installer removes only its just-created inode when replacement occurs between check and open',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/inphi-reviewed-connected-reading-final-20261027-v1')) return;
  const root=fixture(),directory=path.join(root,output),owned=path.join(root,'owned-check-open-output'),version=preparationId.split(':')[1],original=fs.openSync;let replaced=false;
  try{
    fs.openSync=function(file,...rest){
      if(!replaced&&typeof file==='string'&&file.startsWith(directory+path.sep)){
        replaced=true;fs.renameSync(directory,owned);fs.mkdirSync(directory,{mode:0o711});fs.mkdirSync(path.join(directory,version),{mode:0o711});fs.writeFileSync(path.join(directory,'foreign'),'preserve');
      }
      return original.call(this,file,...rest);
    };
    assert.throws(()=>installer(root).installFixedInphiPrivateReading(),/OUTPUT_REPLACED/);assert.equal(replaced,true);
    assert.equal(fs.readFileSync(path.join(directory,'foreign'),'utf8'),'preserve');
    assert.deepEqual(fs.readdirSync(directory).sort(),['foreign',version].sort());assert.deepEqual(fs.readdirSync(path.join(directory,version)),[]);
    assert.equal(fs.lstatSync(directory).mode&0o777,0o711);
  }finally{fs.openSync=original;clean(root);}
});

test('descriptor-bound chmod never changes a foreign directory replacement',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/inphi-reviewed-connected-reading-final-20261027-v1')) return;
  for(const target of ['version','root']){const root=fixture(),directory=path.join(root,output),version=preparationId.split(':')[1],finalVersion=path.join(directory,version),old=path.join(root,'owned-before-'+target+'-chmod'),original=fs.openSync;let replaced=false;
    try{
      fs.openSync=function(file,flags,...rest){
        const chosen=target==='version'?finalVersion:directory;
        if(!replaced&&file===chosen&&(flags&fs.constants.O_DIRECTORY)){
          replaced=true;fs.renameSync(chosen,old);
          if(target==='version'){fs.mkdirSync(finalVersion,{mode:0o711});fs.writeFileSync(path.join(finalVersion,'foreign'),'preserve');}
          else{fs.mkdirSync(directory,{mode:0o711});fs.mkdirSync(finalVersion,{mode:0o711});fs.writeFileSync(path.join(directory,'foreign'),'preserve');}
        }
        return original.call(this,file,flags,...rest);
      };
      assert.throws(()=>installer(root).installFixedInphiPrivateReading(),/OUTPUT_REPLACED/);assert.equal(replaced,true);
      const foreign=target==='version'?finalVersion:directory;assert.equal(fs.lstatSync(foreign).mode&0o777,0o711);
      assert.equal(fs.readFileSync(path.join(foreign,'foreign'),'utf8'),'preserve');
      if(target==='root')assert.equal(fs.lstatSync(finalVersion).mode&0o777,0o711);
    }finally{fs.openSync=original;clean(root);}
  }
});

test('Inphi remains explicit and does not enter default discovery or current private readings',()=>{
  const saved=require('../lib/server/registered-inphi-reviewed-connected-reading'),R=require('../lib/server/registered-combined-reading-runtime'),bindings=require('../lib/server/registered-combined-reading-search').DEFAULT_SEARCH_BINDINGS;
  assert.equal(R.registeredReadingForRevision(saved.registration.reading_revision),null);assert.equal(bindings.some(row=>row.registration_id===saved.registration.registration_id),false);
  assert.equal(require('../lib/server/current-private-readings').CURRENT_PRIVATE_READINGS.some(row=>row.registration.registration_id===saved.registration.registration_id),false);
  assert.deepEqual(Object.keys(require('../lib/server/inphi-reviewed-connected-private-runtime')),['inphiReviewedConnectedPrivateRuntimes']);
});

test('fixed runtime refuses absent, partial, changed, re-encoded, writable, rebound, and extra-directory packages before exposing reading or search',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/inphi-reviewed-connected-reading-final-20261027-v1')) return;
  for(const mode of ['absent','partial','changed','reencoded','writable-file','writable-directory','symlink','extra-top','extra-nested']){const root=fixture();try{
    const directory=path.join(root,output);if(mode!=='absent'){installer(root).installFixedInphiPrivateReading();writable(directory);}
    if(mode==='partial'){fs.unlinkSync(path.join(directory,'install-receipt.json'));fs.chmodSync(directory,0o500);}
    if(mode==='changed'){const receipt=path.join(directory,'install-receipt.json');fs.chmodSync(receipt,0o600);fs.writeFileSync(receipt,'{}');fs.chmodSync(receipt,0o400);fs.chmodSync(directory,0o500);}
    if(mode==='reencoded'){const receipt=path.join(directory,'install-receipt.json'),value=JSON.parse(fs.readFileSync(receipt));fs.chmodSync(receipt,0o600);fs.writeFileSync(receipt,JSON.stringify(value,null,2));fs.chmodSync(receipt,0o400);sealDirectories(directory);}
    if(mode==='writable-file'){fs.chmodSync(path.join(directory,revision+'.basis.json'),0o600);sealDirectories(directory);}
    if(mode==='writable-directory')fs.chmodSync(directory,0o700);
    if(mode==='symlink'){const file=path.join(directory,revision+'.json'),target=path.join(root,'foreign-preview.json');fs.renameSync(file,target);fs.symlinkSync(target,file);sealDirectories(directory);}
    if(mode==='extra-top'){fs.mkdirSync(path.join(directory,'empty-extra'),{mode:0o500});sealDirectories(directory);}
    if(mode==='extra-nested'){fs.mkdirSync(path.join(directory,preparationId.split(':')[1],'empty-extra'),{mode:0o500});sealDirectories(directory);}
    assert.throws(()=>fixedRuntimes(root),/INPHI_PRIVATE_PACKAGE_/);
  }finally{clean(root);}}
});

test('fixed runtime search uses its verified snapshot after nested search replacement',async(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/inphi-reviewed-connected-reading-final-20261027-v1')) return;
  const root=fixture();try{
    installer(root).installFixedInphiPrivateReading();const tempSource=path.join(root,path.relative(repository,sourceDirectory));fs.mkdirSync(tempSource,{recursive:true});fs.copyFileSync(path.join(sourceDirectory,'local-source-bundle.json'),path.join(tempSource,'local-source-bundle.json'));
    const runtimes=fixedRuntimes(root),version=preparationId.split(':')[1],nested=path.join(root,output,version),old=path.join(root,'verified-search-replaced-after-construction');
    fs.chmodSync(path.join(root,output),0o700);fs.chmodSync(nested,0o700);fs.renameSync(nested,old);fs.mkdirSync(nested,{mode:0o500});fs.chmodSync(path.join(root,output),0o500);
    const metadata=await runtimes.search.metadata(runtimes.selection);assert.equal(metadata.indexId,'combined-search-index:052a2caf032dab1bcba4311675023a21d096fd4d554e692eb2cc228b5a2fb231');
    const result=await runtimes.search.search(runtimes.selection,{index:metadata.indexId,q:'Marvell'});assert(result.results.length>0);
  }finally{clean(root);}
});
