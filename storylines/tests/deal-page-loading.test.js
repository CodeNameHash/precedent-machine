'use strict';

const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const swc=require('next/dist/build/swc');
const h=React.createElement;
const stub=name=>({children})=>h('div',{'data-component':name},children);

function compile(relative,aliases){
  const filename=path.resolve(__dirname,'..',relative),source=fs.readFileSync(filename,'utf8');
  const {code}=swc.transformSync(source,{filename,jsc:{parser:{syntax:'ecmascript',jsx:true},
    transform:{react:{runtime:'automatic'}},target:'es2020'},module:{type:'commonjs'}});
  const original=Module._load;
  Module._load=function(request,parent,isMain){
    if(Object.hasOwn(aliases,request))return aliases[request];
    if(request.startsWith('@/'))throw Error('Unexpected eager dependency: '+request);
    return original.call(this,request,parent,isMain);
  };
  try{const loaded=new Module(filename,module);loaded.filename=filename;
    loaded.paths=Module._nodeModulePaths(path.dirname(filename));loaded._compile(code,filename);return loaded.exports;
  }finally{Module._load=original;}
}

test('registered and scoped readers do not load or render the legacy merger bundle',()=>{
  const deferred=[];let legacyRenders=0,readerDraft;
  const Page=compile('../pages/storylines/deals/[dealId].js',{
    'next/head':stub('head'),'next/link':stub('link'),
    'next/dynamic':(loader,options)=>{deferred.push({loader,options});return props=>{
      legacyRenders++;return h('main',{'data-legacy-deal':props.deal.deal_id});};},
    '@/components/chrome/ProductNavigation':stub('navigation'),
    '@/components/storylines/LawyerReadingAccount':{LawyerReadingAccount:props=>{readerDraft=props.draft;return h('div',{'data-component':'reading'});}},
    '@/lib/storylines/reading-page-payload':require('../lib/storylines/reading-page-payload'),
    '@/components/storylines/CombinedReadingSearch':{CombinedReadingSearch:stub('search')},
    '@/components/storylines/ScopedSaleProcessView':{ScopedSaleProcessView:stub('scoped'),scopedSaleProcessViewKey:()=>''},
    '@/components/storylines/prototype/EventConcepts.module.css':{},
    '@/components/storylines/LawyerEventDetails.module.css':{},
    '@/components/storylines/CombinedReadingSearch.module.css':{}
  }).default;
  assert.equal(deferred.length,1);assert.equal(deferred[0].options.ssr,true);
  assert.match(deferred[0].loader.toString(),/components\/merger\/LegacyStorylinesDealPage/);
  for(const props of [
    {registeredCombinedReading:{dealName:'Inphi / Marvell',binding:{transaction_id:'deal'},draft:{events:[{id:'event',detail:null}]}}},
    {registeredCombinedSearch:{dealName:'Inphi / Marvell',metadata:{requestContext:{transaction_id:'deal'}}}},
    {registeredCombinedUnavailable:'Sign in'},
    {scopedSaleProcess:{jobId:'job',initialAccountPage:{transaction_id:'deal'}}},
    {scopedUnavailable:'Unavailable'}
  ])renderToStaticMarkup(h(Page,props));
  assert.deepEqual(readerDraft.events[0].detail,{discussion:[],advice:[],decisions:[],terms:[],follow_up:[]});
  assert.equal(legacyRenders,0);
  assert.match(renderToStaticMarkup(h(Page,{deal:{deal_id:'legacy-deal'}})),/data-legacy-deal="legacy-deal"/);
  assert.equal(legacyRenders,1);
});

test('the isolated legacy component still renders its initial HTML on the server',()=>{
  const placeholder=stub('legacy-widget'),aliases={
    'next/head':stub('head'),'next/link':({href,children,...props})=>h('a',{href,...props},children),
    '@/components/chrome/brief/BriefMasthead':({target,acquirer,actions})=>h('header',null,h('h1',null,target+' / '+acquirer),actions),
    '@/components/chrome/brief/BriefBanner':{releaseSentence:()=>''},
    '@/components/chrome/brief/RetractableTray':placeholder,
    '@/components/merger/categories':{categories:{}},
    '@/components/ui/tabs':Object.fromEntries(['Tabs','TabsContent','TabsList','TabsTrigger'].map(name=>[name,placeholder])),
    '@/components/chrome/fidelity/TrustStrip':{TrustStrip:placeholder},
    '@/components/storylines/deal/ActionList':{ActionList:placeholder},
    '@/components/storylines/deal/ActionInspector':{ActionInspector:placeholder},
    '@/lib/ui/format':{usd:String,pct:String},
    'lucide-react':Object.fromEntries(['BarChart3','Users','AlertTriangle','FileText','Filter','Scale'].map(name=>[name,placeholder])),
    'date-fns':{format:String,parseISO:String}
  };
  for(const name of ['Timeline','CategoryFilter','TabPlaceholder','MetricsTab','PeopleTab','ConflictsTab','DocumentsTab','ProcessTab','TermsTab']){
    aliases['@/components/merger/'+name]=placeholder;
  }
  const Legacy=compile('components/merger/LegacyStorylinesDealPage.jsx',aliases).default;
  const html=renderToStaticMarkup(h(Legacy,{deal:{deal_id:'saved-deal',target:'Target',acquirer:'Buyer'},plumbing:null,release:null}));
  assert.match(html,/<h1>Target \/ Buyer<\/h1>/);
  assert.match(html,/href="\/storylines\/legacy\/deals\/saved-deal\/background"/);
  assert.match(html,/No background events extracted for this deal yet/);
});
