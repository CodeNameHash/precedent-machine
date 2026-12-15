'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
function harness(props){
  const filename=path.resolve('components/storylines/SearchSourceQuotation.js');
  const cells=[];let cursor=0;
  const fake={...React,useId:()=>':quote-test:',useMemo:fn=>fn(),useState:initial=>{
    const i=cursor++;if(!(i in cells))cells[i]=initial;return[cells[i],value=>{cells[i]=value;}];}};
  const loaded=new Module(filename,module),actual=Module.createRequire(filename);
  loaded.filename=filename;loaded.paths=Module._nodeModulePaths(path.dirname(filename));
  loaded.require=id=>id==='react'?fake:actual(id);loaded._compile(fs.readFileSync(filename,'utf8'),filename);
  return {render(next=props){cursor=0;return loaded.exports({...next,styles:new Proxy({},{get:(_,key)=>key})});}};
}
function nodes(node,predicate,out=[]){if(!node||typeof node!=='object')return out;
  if(predicate(node))out.push(node);React.Children.forEach(node.props?.children,c=>nodes(c,predicate,out));return out;}
const html=tree=>cheerio.load(renderToStaticMarkup(tree));
const longText='The parties discussed their other arrangements. '.repeat(9)
  +'The board did not accept the bidder’s claims about closing certainty. '
  +'It asked for firm financing before accepting the proposed terms. '.repeat(7);

test('initial result is a short marked excerpt, never the full long paragraph',()=>{
  const app=harness({text:longText,query:'closing certainty'}),view=html(app.render());
  assert(view('blockquote').text().length<450);assert.match(view('blockquote').text(),/did not accept/);
  assert.deepEqual(view('mark').map((_,el)=>view(el).text()).get(),['closing','certainty']);
  assert.equal(view('button').text(),'Show full paragraph');
  assert.equal(view('button').attr('aria-expanded'),'false');
  assert.equal(view('button').attr('aria-controls'),view('blockquote').attr('id'));
  assert.equal(view('blockquote').attr('data-source-view'),'snippet');
});
test('expansion reveals exact full source in place and collapse restores the snippet',()=>{
  const app=harness({text:longText,query:'closing certainty'}),initial=html(app.render())('blockquote').text();
  nodes(app.render(),n=>n.type==='button')[0].props.onClick();
  let tree=app.render(),view=html(tree);
  assert.equal(view('blockquote').text(),longText);assert.equal(view('blockquote').attr('data-source-view'),'full');
  assert.equal(view('button[aria-expanded]').text(),'Show less');assert.match(view.text(),/Copy paragraph/);
  nodes(tree,n=>n.type==='button')[0].props.onClick();
  assert.equal(html(app.render())('blockquote').text(),initial);
});
test('short result can expand into its containing paragraph but cannot borrow unrelated context',()=>{
  const quote='The board questioned closing certainty.',full='Earlier, advisers spoke. '+quote+' The board then adjourned.';
  const app=harness({text:quote,fullText:full,query:'certainty'});
  assert.equal(html(app.render())('blockquote').text(),quote);
  nodes(app.render(),n=>n.type==='button')[0].props.onClick();
  assert.equal(html(app.render())('blockquote').text(),full);
  const unrelated=harness({text:quote,fullText:'A different source says the opposite.'});
  assert.equal(html(unrelated.render())('blockquote').text(),quote);
  assert.equal(html(unrelated.render())('button[aria-expanded]').length,0);
});
test('changing the source does not leave the next result expanded',()=>{
  const props={text:longText,query:'closing certainty'},app=harness(props);
  nodes(app.render(),n=>n.type==='button')[0].props.onClick();
  const next=html(app.render({...props,text:'A different paragraph. '+longText}));
  assert.equal(next('button[aria-expanded]').attr('aria-expanded'),'false');
  assert(next('blockquote').text().length<450);
});
