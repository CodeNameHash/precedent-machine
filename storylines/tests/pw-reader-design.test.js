'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),postcss=require('postcss');
const read=file=>fs.readFileSync(file,'utf8');
function declaration(file,selector,property){
  let value;postcss.parse(read(file)).walkRules(rule=>{
    if(rule.selectors.includes(selector))rule.walkDecls(property,decl=>{value=decl.value;});
  });return value;
}
const reader='components/storylines/prototype/EventConcepts.module.css';
const library='components/storylines/CompletedDealLibrary.module.css';

test('PW structural and reading fonts are local WOFF2 assets with their licence',()=>{
  // The host application owns the font faces and binaries for both modules.
  const css=read('../styles/pw-fonts.css');
  for(const name of ['inter-tight','source-serif-4']){
    const bytes=fs.readFileSync(`../public/fonts/pw/${name}.woff2`);
    assert.equal(bytes.subarray(0,4).toString(),'wOF2');
    assert(css.includes(`url('/fonts/pw/${name}.woff2')`));
  }
  assert(!/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(css));
  const licence=read('../public/fonts/pw/OFL.txt');
  assert.match(licence,/Inter Project Authors/);assert.match(licence,/Source Serif 4 Project Authors/);
  assert.match(licence,/SIL OPEN FONT LICENSE Version 1\.1/);
});

test('reading copy follows the requested sans-serif design without a universal override',()=>{
  assert.doesNotMatch(read(reader),/\.root,\.root \*\s*\{font-family/);
  assert.match(declaration(reader,'.ordinaryEventPoints p','font-family'),/Inter Tight/);
  assert.match(declaration(reader,'.root','font-family'),/Inter Tight/);
  assert.equal(declaration(reader,'.root .identityHeading strong','font-size'),'15px');
});

test('reader card variants use the same navy and wash palette',()=>{
  assert.equal(declaration(reader,'.root .eventBox .identityB[data-kind]','color'),'var(--navy)');
  assert.equal(declaration(reader,'.root .eventBox .identityB[data-kind]','background'),'var(--wash)');
  assert.equal(declaration(reader,'.root .eventBox[data-event-kind=board] .boardMoreCue','color'),'var(--blue)');
  assert.equal(declaration(reader,'.root .conclusionFacts dd','color'),'var(--navy)');
});

test('catalogue, search and navigation share the PW palette and square panels',()=>{
  assert.equal(declaration(library,'.shell','color'),'#03203d');
  assert.equal(declaration(library,'.form','background'),'#f1f4f8');
  assert.equal(declaration(library,'.heading','border-bottom'),'10px solid #b9c8da');
  assert.equal(declaration('components/chrome/ProductNavigation.module.css','.reading','background'),'#f1f4f8');
  assert.equal(declaration('components/chrome/ProductNavigation.module.css','.reading .brand','color'),'#03203d');
  assert.equal(declaration('components/storylines/CombinedReadingSearch.module.css','.result','border-radius'),'0');
  assert.equal(declaration('components/storylines/LawyerAdvisersView.module.css','.matrix thead th','background'),'#03203d');
});

test('keyboard focus and reduced motion remain visible and bounded',()=>{
  assert.equal(declaration(reader,'.root button:focus-visible','outline'),'3px solid var(--steel)');
  assert.equal(declaration(library,'.shell input:focus-visible','outline'),'3px solid #5d7da3');
  assert.match(read(reader),/@media\(prefers-reduced-motion:reduce\)/);
  assert.equal(declaration('components/storylines/LawyerAdvisersView.module.css','.tableWrap','overflow-x'),'auto');
});

test('all desktop sidebar tracks share one width, including the open detail panel',()=>{
  assert.equal(declaration('styles/globals.css','.sale-process','--storylines-sidebar-width'),'224px');
  const selectors=[
    [reader,['.root','.withPanel']],
    [library,['.searchLayout']],
    ['components/storylines/CompanyProfiles.module.css',['.layout']],
    ['components/storylines/LawyerEventDetails.module.css',['.layout.layout']],
    ['components/storylines/ScopedSaleProcessView.module.css',['.shell']],
  ];
  for(const [file,names] of selectors){
    for(const name of names){
      const tracks=[];
      postcss.parse(read(file)).walkRules(rule=>{
        if(rule.selectors.includes(name))rule.walkDecls('grid-template-columns',decl=>{
          if(decl.value.includes('px'))tracks.push(decl.value);
        });
      });
      assert(tracks.length,`${file}: ${name} has a sidebar track`);
      assert(tracks.every(value=>value.startsWith('var(--storylines-sidebar-width, 224px)')),`${file}: ${name}`);
    }
  }
});
