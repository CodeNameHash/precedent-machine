'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compile,validate}=require('../lib/server/compiled-company-profiles');
function fixture(){return {catalogue:{deals:[{key:'one',label:'Target / Buyer',state:'ready',revision:'a'.repeat(64),selection:{reading_revision:'a'.repeat(64)}}]},
 intake:{schema:'acquisition-intake/1',deals:[]},hashes:{helper:'b'.repeat(64)},
 profiles:{humanReview:'NOT_REVIEWED',availableDeals:1,unavailableDeals:[{key:'orbital',state:'source_limited'}],
 companies:[{id:'buyer',name:'Buyer',deals:[],counts:{deals:1,available:1,rivalToppings:null}}]}};}
test('saved company profiles exactly preserve the verified calculation and return isolated copies',()=>{
 const f=fixture(),saved=compile(f),read=validate(saved,f);assert.deepEqual(read,f.profiles);
 read.companies[0].name='Changed';assert.equal(validate(saved,f).companies[0].name,'Buyer');
 assert.equal(read.unavailableDeals[0].state,'source_limited');assert.equal(read.companies[0].counts.rivalToppings,null);
});
test('changed catalogue, intake or calculation code cannot reuse the saved summary',()=>{
 const f=fixture(),saved=compile(f);
 for(const mutate of [x=>x.catalogue.deals[0].revision='c'.repeat(64),x=>x.catalogue.deals[0].label='Other / Buyer',
 x=>x.catalogue.deals[0].selection.reading_revision='c'.repeat(64),x=>x.intake.deals.push({key:'new'}),x=>x.hashes.helper='d'.repeat(64)]){
  const changed=structuredClone(f);mutate(changed);assert.equal(validate(saved,changed),null);
 }
});
test('malformed or altered summaries fail closed and unavailable ready deals cannot be compiled',()=>{
 const f=fixture(),saved=compile(f);
 for(const mutate of [x=>x.profiles.companies[0].name='Forged',x=>x.schema='old',x=>x.profiles.availableDeals=-1,
 x=>x.profiles.companies[0].counts.rivalToppings=0,x=>x.profiles.companies[0].counts.deals=null]){
  const changed=structuredClone(saved);mutate(changed);assert.equal(validate(changed,f),null);
 }
 const unavailable=structuredClone(f);unavailable.profiles.availableDeals=0;assert.throws(()=>compile(unavailable),/READY_DEAL_UNAVAILABLE/);
});
