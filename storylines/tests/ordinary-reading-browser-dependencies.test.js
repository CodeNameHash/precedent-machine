'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {builtinModules}=require('node:module');

test('ordinary reading browser callers cannot reach server-only correction code',()=>{
 const builtins=new Set(builtinModules.flatMap(name=>[name,'node:'+name.replace(/^node:/,'')]));
 const visited=new Set(),stack=['../components/storylines/ReadScopeView','../lib/client/ordinary-analysis-client',
  '../lib/client/ordinary-inspection-issue-client'].map(name=>require.resolve(name));
 while(stack.length){
  const filename=stack.pop();if(visited.has(filename)||!filename.endsWith('.js'))continue;visited.add(filename);
  for(const match of fs.readFileSync(filename,'utf8').matchAll(/require\((['"])([^'"]+)\1\)/g)){
   const request=match[2];
   assert.equal(builtins.has(request),false,`${path.relative(process.cwd(),filename)} imports ${request}`);
   if(request.startsWith('.'))stack.push(require.resolve(path.resolve(path.dirname(filename),request)));
  }
 }
});
