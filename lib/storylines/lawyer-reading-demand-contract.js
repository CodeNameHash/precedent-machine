'use strict';

const READING_DEMAND_SCHEMA='storylines-lawyer-reading-demand/1.0.0';
const READING_DEMAND_MAX_BYTES=2000000;
const READING_DEMAND_EVENT_BATCH_SIZE=4;
const READING_DEMAND_SOURCE_BATCH_SIZE=512;
const READING_DEMAND_REVISION=/^[a-f0-9]{64}$/;
const READING_DEMAND_PREVIEW=/^combined-lawyer-reading-preview:[a-f0-9]{64}$/;
const READING_DEMAND_EVENT=/^[a-z][a-z0-9-]*:[a-f0-9]{64}$/;
const READING_DEMAND_VIEWS=Object.freeze(['timeline','proposals','process','board','documents','advisers']);
const READING_DEMAND_DETAIL_VIEWS=Object.freeze(['documents','advisers','process']);
const READING_DEMAND_PROCESS_SUMMARY_SCOPE='PROCESS_VIEW';
const READING_DEMAND_KINDS=Object.freeze(['all','proposal','board','nda']);

function uniqueStrings(values,pattern) {
  return Array.isArray(values)&&new Set(values).size===values.length
    &&values.every(value=>typeof value==='string'&&pattern.test(value));
}

function chunks(values,size) {
  const result=[];
  for(let index=0;index<values.length;index+=size)result.push(values.slice(index,index+size));
  return result;
}

module.exports={READING_DEMAND_SCHEMA,READING_DEMAND_MAX_BYTES,READING_DEMAND_EVENT_BATCH_SIZE,
  READING_DEMAND_SOURCE_BATCH_SIZE,READING_DEMAND_REVISION,READING_DEMAND_PREVIEW,READING_DEMAND_EVENT,
  READING_DEMAND_VIEWS,READING_DEMAND_DETAIL_VIEWS,READING_DEMAND_PROCESS_SUMMARY_SCOPE,READING_DEMAND_KINDS,uniqueStrings,chunks};
