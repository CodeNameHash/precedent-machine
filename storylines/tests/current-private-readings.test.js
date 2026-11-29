'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {loadCurrentPrivateReadings,privateReadingEntryRedirect,CURRENT_PRIVATE_READINGS}=require('../lib/server/current-private-readings');
const {resolveDealsPage}=require('../lib/admin/deals-page');
const R=require('../lib/server/registered-combined-reading-runtime');
const env={VERCEL_ENV:'preview',STORYLINES_SAVED_PREVIEW_ENABLED:'1',
  STORYLINES_REVIEWER_CREDENTIALS_JSON:JSON.stringify([{login:'reader',reviewer_id:'test-reader',secret:'test-only-private-reading-secret'}])};
const req={headers:{authorization:'Basic '+Buffer.from('reader:test-only-private-reading-secret').toString('base64')}};
function response(){return {headers:{},setHeader(key,value){this.headers[key]=value;}};}
test('current private entries use exact chosen registrations, not array order, and retain reviewer authentication',()=>{
  const res=response(),allowed=loadCurrentPrivateReadings({req,res,env});
  assert.equal(allowed.authenticationRequired,false);assert.equal(allowed.currentReadings.length,2);
  assert.deepEqual(CURRENT_PRIVATE_READINGS.map(row=>row.registration),[R.METSERA_BOARD_VALUATIONS_20261018,R.SECUREWORKS_PRIOR_BIDS_20261018]);
  for(const [i,row]of allowed.currentReadings.entries()){
    const selected=R.selectionOf(CURRENT_PRIVATE_READINGS[i].registration),url=new URL(row.href,'http://test');
    assert.equal(url.pathname,'/storylines/deals/'+selected.transaction_id);
    for(const key of ['selection_kind','registration_key','reading_revision'])assert.equal(url.searchParams.get(key),selected[key]);
    assert.equal(url.searchParams.has('job_id'),false);
  }
  assert.match(res.headers['Cache-Control'],/no-store/);
  const deniedResponse=response(),denied=loadCurrentPrivateReadings({req:{headers:{}},res:deniedResponse,env});
  assert.deepEqual(denied,{authenticationRequired:true,currentReadings:null});assert.equal(deniedResponse.statusCode,401);
  assert.equal(deniedResponse.headers['Cache-Control'],'private, no-store, max-age=0');
  assert.equal(deniedResponse.headers.Pragma,'no-cache');
  assert.equal(deniedResponse.headers.Vary,'Authorization');
});
test('current reading index is public for GET requests in preview only',()=>{
  const publicResponse=response();
  const value=loadCurrentPrivateReadings({req:{method:'GET',headers:{}},res:publicResponse,env});
  assert.equal(value.authenticationRequired,false);assert.equal(value.currentReadings.length,2);
  assert.equal(publicResponse.statusCode,200);assert.equal(publicResponse.headers['WWW-Authenticate'],undefined);
  const deniedResponse=response();
  const denied=loadCurrentPrivateReadings({req:{method:'POST',headers:{}},res:deniedResponse,env});
  assert.equal(denied.authenticationRequired,true);assert.equal(deniedResponse.statusCode,401);
});
test('flag off and production never expose current private entries or redirect; explicit queries are preserved',()=>{
  for(const disabled of [{...env,STORYLINES_SAVED_PREVIEW_ENABLED:undefined},
    {...env,VERCEL_ENV:'production',NODE_ENV:'development'}, {...env,VERCEL_ENV:undefined,NODE_ENV:'production'}]){
    assert.equal(loadCurrentPrivateReadings({req,res:response(),env:disabled}),null);
    assert.equal(privateReadingEntryRedirect({env:disabled}),null);
  }
  assert.deepEqual(privateReadingEntryRedirect({env}),{redirect:{destination:'/storylines/deals',permanent:false}});
  for(const query of [{q:'saved'},{nl:'question'},{view:'timeline'},{reading_revision:R.METSERA_BOARD_CLARITY_20261018.reading_revision}])
    assert.equal(privateReadingEntryRedirect({env,query}),null);
  assert(privateReadingEntryRedirect({env:{...env,VERCEL_ENV:undefined,NODE_ENV:'development'}}));
});
test('current private Deals never loads the earlier catalogue; its explicit link preserves earlier results and failures',async()=>{
  const context={req,res:response()},old={schema:'catalogue',scopes:[{scope_key:'old',result_locator:{ordinary_analysis_job_id:'original'}}]};
  const loaded=await resolveDealsPage({context,env,searchLoader:()=>assert.fail('Default must not load earlier analyses'),libraryLoader:()=>assert.fail()});
  assert.equal(loaded.props.currentReadings.length,2);assert.equal(loaded.props.savedCatalogue,undefined);
  for(const saved of [['1'],['1','1'],'other']){
    const ignored=await resolveDealsPage({context:{...context,query:{saved}},env,
      searchLoader:()=>assert.fail('Only the exact scalar saved=1 may load earlier analyses'),libraryLoader:()=>assert.fail()});
    assert.deepEqual(ignored.props.currentReadings,loaded.props.currentReadings);
  }
  const earlierContext={...context,query:{saved:'1'}};
  const earlier=await resolveDealsPage({context:earlierContext,env,searchLoader:async()=>({props:{initialCatalogue:old}}),libraryLoader:()=>assert.fail()});
  assert.deepEqual(earlier.props.savedCatalogue,old);assert.equal(earlier.props.currentReadings,undefined);
  const failed=await resolveDealsPage({context:earlierContext,env,searchLoader:async()=>{throw Error('unavailable');},libraryLoader:()=>assert.fail()});
  assert.equal(failed.props.catalogueUnavailable,true);
  const denied=await resolveDealsPage({context:{req:{headers:{}},res:response()},env,
    searchLoader:()=>assert.fail(),libraryLoader:()=>assert.fail()});
  assert.equal(denied.props.authenticationRequired,true);assert.equal(denied.props.currentReadings,null);
});
test('private Deals renders both current links and a non-prefetched explicit earlier-catalogue link',()=>{
  const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),React=require('react');
  const filename=path.resolve(__dirname,'../../pages/storylines/deals/index.js');
  const {code}=require('next/dist/build/swc').transformSync(fs.readFileSync(filename,'utf8'),{
    filename,jsc:{parser:{syntax:'ecmascript',jsx:true},transform:{react:{runtime:'automatic'}},target:'es2020'},module:{type:'commonjs'}});
  const loaded=new Module(filename,module);loaded.filename=filename;loaded.paths=Module._nodeModulePaths(path.dirname(filename));
  const nativeRequire=loaded.require.bind(loaded),empty=()=>null;
  loaded.require=request=>{
    if(request==='next/link')return ({href,children,prefetch,...props})=>React.createElement('a',{...props,href,'data-prefetch':String(prefetch)},children);
    if(request==='next/head')return empty;
    if(request.startsWith('../../../storylines/components/'))return Object.assign(empty,{savedDealHref:()=>'/old-explicit'});
    if(request==='../../../storylines/lib/server/library-data')return {};
    return nativeRequire(request);
  };
  loaded._compile(code,filename);
  const current=loadCurrentPrivateReadings({req,res:response(),env});
  const html=require('react-dom/server').renderToStaticMarkup(React.createElement(loaded.exports.default,{
    ...current,catalogueUnavailable:true}));
  const $=require('cheerio').load(html);
  assert.deepEqual($('article a').map((_i,node)=>$(node).attr('href')).get(),current.currentReadings.map(row=>row.href));
  assert.equal($('a[href="/storylines/deals?saved=1"]').text(),'Earlier saved analyses');
  assert.equal($('a[href="/storylines/deals?saved=1"]').attr('data-prefetch'),'false');
  assert.equal($('article').length,2);
});
