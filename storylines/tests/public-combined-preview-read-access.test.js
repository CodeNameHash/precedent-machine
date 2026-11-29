'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isPublicCombinedPreviewEnvironment, isPublicCombinedPreviewRead }
  = require('../lib/server/public-combined-preview-read-access');

test('only exact saved GET selections are public in preview', () => {
  const descriptor = require('../lib/server/completed-reading-packages').loadCompletedPackageDescriptors()[0];
  assert(descriptor);
  assert.equal(isPublicCombinedPreviewEnvironment({ method: 'GET' }, { VERCEL_ENV: 'preview' }), true);
  assert.equal(isPublicCombinedPreviewRead({ method: 'GET' }, { VERCEL_ENV: 'preview' }, descriptor.selection), true);
  assert.equal(isPublicCombinedPreviewRead({ method: 'POST' }, { VERCEL_ENV: 'preview' }, descriptor.selection), false);
  assert.equal(isPublicCombinedPreviewRead({ method: 'GET' }, { VERCEL_ENV: 'production' }, descriptor.selection), false);
  assert.equal(isPublicCombinedPreviewRead({ method: 'GET' }, { VERCEL_ENV: 'preview' },
    { ...descriptor.selection, reading_revision: '0'.repeat(64) }), false);
});

test('every catalogue reading has anonymous preview reads but protected notes and changed selections', async () => {
  const {catalogueCandidates}=require('../lib/server/completed-deal-catalogue');
  const {resolveRegisteredCombinedReadingPage}=require('../lib/server/registered-combined-reading-page');
  const {createRegisteredCombinedReadingDemandHandler,createRegisteredCombinedReadingNotesHandler}=require('../lib/server/registered-combined-reading-api');
  const {createRegisteredCombinedReadingSearchHandler}=require('../lib/server/registered-combined-reading-search-api');
  const response=()=>({statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.statusCode=n;return this;},json(body){this.body=body;return this;}});
  const env={VERCEL_ENV:'preview'},authenticate=()=>{throw Error('AUTH_REQUIRED');};
  for(const {selection} of catalogueCandidates()){
    let calls=0;
    const runtimeProvider=()=>({readPage:async()=>({preview:{},binding:{}}),
      demand:async()=>{calls++;return {verified:true};},search:async()=>{calls++;return {results:[]};}});
    const {transaction_id:dealId,...selector}=selection,res=response();
    const page=await resolveRegisteredCombinedReadingPage({req:{method:'GET'},res,params:{dealId},query:{dealId,...selector},env},
      {authenticate,runtimeProvider});
    assert.equal(res.statusCode,200);assert.equal(res.headers['WWW-Authenticate'],undefined);
    assert.equal(page.props.registeredCombinedReading.notes.available,false);
    for(const create of [createRegisteredCombinedReadingDemandHandler,createRegisteredCombinedReadingSearchHandler]){
      const handler=create({environment:()=>env,authenticate,runtimeProvider});
      const ok=response();await handler({method:'GET',query:selection},ok);
      assert.equal(ok.statusCode,200);assert.equal(ok.headers['WWW-Authenticate'],undefined);
      for(const req of [{method:'GET',query:{...selection,reading_revision:'0'.repeat(64)}},{method:'POST',query:selection}]){
        const denied=response();await handler(req,denied);assert.equal(denied.statusCode,401);
      }
    }
    assert.equal(calls,2);
    const notes=createRegisteredCombinedReadingNotesHandler({environment:()=>env,authenticate,
      runtimeProvider(){throw Error('MUST_NOT_READ');},storeProvider(){throw Error('MUST_NOT_WRITE');}});
    for(const method of ['GET','PUT']){
      const denied=response();await notes({method,query:selection,body:selection},denied);assert.equal(denied.statusCode,401);
    }
  }
});

test('public access rejects every changed selector, selector array and non-GET method',()=>{
  const selection=require('../lib/server/completed-reading-packages').loadCompletedPackageDescriptors()[0].selection;
  for(const method of ['HEAD','OPTIONS','POST','PUT','PATCH','DELETE','get',undefined]){
    assert.equal(isPublicCombinedPreviewRead({method},{VERCEL_ENV:'preview'},selection),false);
  }
  for(const key of Object.keys(selection)){
    for(const value of [undefined,null,[selection[key]],selection[key]+'-changed']){
      assert.equal(isPublicCombinedPreviewRead({method:'GET'},{VERCEL_ENV:'preview'},{...selection,[key]:value}),false);
    }
  }
  for(const env of [{},{NODE_ENV:'development'},{NODE_ENV:'production'},
    {VERCEL_ENV:'production',NODE_ENV:'development'},{VERCEL_ENV:'development'}]){
    assert.equal(isPublicCombinedPreviewRead({method:'GET'},env,selection),false);
  }
});

test('protected actions cannot inherit public preview access, even when hosted questions are enabled',async()=>{
  const {createRegisteredCombinedReadingNotesHandler}=require('../lib/server/registered-combined-reading-api');
  const {createRegisteredMeaningAnswerHandler}=require('../lib/server/registered-combined-meaning-answer');
  const {createHostedQuestionHandler}=require('../lib/server/hosted-combined-question-api');
  const selection=require('../lib/server/completed-reading-packages').loadCompletedPackageDescriptors()[0].selection;
  let reads=0;
  const options={environment:()=>({VERCEL_ENV:'preview',STORYLINES_HOSTED_QUESTIONS_ENABLED:'1'}),
    authenticate:()=>{throw Error('AUTH_REQUIRED');},runtimeProvider:()=>{reads++;throw Error('MUST_NOT_READ');},
    storeProvider:()=>{reads++;throw Error('MUST_NOT_WRITE');}};
  for(const create of [createRegisteredCombinedReadingNotesHandler,createRegisteredMeaningAnswerHandler,createHostedQuestionHandler]){
    const handler=create(options);
    for(const method of ['GET','HEAD','POST','PUT','PATCH','DELETE']){
      const res={statusCode:200,setHeader(){},status(n){this.statusCode=n;return this;},json(body){this.body=body;return this;}};
      await handler({method,query:selection,body:selection},res);
      assert.equal(res.statusCode,401);
    }
  }
  assert.equal(reads,0);
});

test('production closes all registered read and action handlers before runtime access, even for an authenticated reviewer',async()=>{
  const api=require('../lib/server/registered-combined-reading-api');
  const {createRegisteredCombinedReadingSearchHandler}=require('../lib/server/registered-combined-reading-search-api');
  const {createRegisteredMeaningAnswerHandler}=require('../lib/server/registered-combined-meaning-answer');
  const {createHostedQuestionHandler}=require('../lib/server/hosted-combined-question-api');
  const {resolveRegisteredCombinedReadingPage}=require('../lib/server/registered-combined-reading-page');
  const {loadCompletedDealSearchPage}=require('../lib/server/completed-deal-search');
  const selection=require('../lib/server/completed-reading-packages').loadCompletedPackageDescriptors()[0].selection;
  const env={VERCEL_ENV:'production',NODE_ENV:'development',STORYLINES_SAVED_PREVIEW_ENABLED:'1',STORYLINES_HOSTED_QUESTIONS_ENABLED:'1'};
  let calls=0;const forbidden=()=>{calls++;throw Error('MUST_NOT_LOAD');};
  const options={environment:()=>env,authenticate:()=>({reviewer_id:'reviewer'}),runtimeProvider:forbidden,storeProvider:forbidden};
  const response=()=>({setHeader(){},status(n){this.statusCode=n;return this;},json(){return this;}});
  for(const create of [api.createRegisteredCombinedReadingDemandHandler,api.createRegisteredCombinedReadingNotesHandler,
    createRegisteredCombinedReadingSearchHandler,createRegisteredMeaningAnswerHandler,createHostedQuestionHandler]){
    for(const method of ['GET','POST','PUT']){
      const res=response();await create(options)({method,query:selection,body:selection},res);assert.equal(res.statusCode,404);
    }
  }
  const {transaction_id:dealId,...selector}=selection;
  assert.deepEqual(await resolveRegisteredCombinedReadingPage({req:{method:'GET'},res:response(),params:{dealId},query:{dealId,...selector},env},options),{notFound:true});
  assert.deepEqual(await loadCompletedDealSearchPage({req:{method:'GET'},res:response(),env},
    {...options,catalogueLoader:forbidden}),{notFound:true});
  assert.equal(require('../lib/server/current-private-readings').loadCurrentPrivateReadings({req:{method:'GET'},res:response(),env},options),null);
  assert.equal(calls,0);
});
