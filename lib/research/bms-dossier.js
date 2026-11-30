'use strict';

const inventory = require('./bms-acquisitions.json');
const { inventoryRecords } = require('./bms-acquisitions');
const buyer = 'Bristol-Myers Squibb Company';
const sourceName = 'Bristol Myers Squibb acquisition research';

function evidence(record, keys, location) {
  return [...new Set(keys)].filter(key => record.sources[key]).map(key => ({
    ...record.sources[key], kind:'independent', location:sourceName + ' · ' + location, quote:'', note:'',
  }));
}

function field(record, label, value, category, keys, suffix = label) {
  return {id:'bms-' + record.slug + '-' + suffix.toLowerCase().replace(/[^a-z0-9]+/g,'-'),
    label,value,category,sourceId:'bms-inventory',sourceName,origin:sourceName,location:record.target,
    status:'reported',definition:'',dossierOnly:true,evidence:evidence(record,keys,label)};
}

function privateDossier(id) {
  const r = inventory.find(record => record.targetType === 'private' && id === 'bms-' + record.slug);
  if (!r) return null;
  const rows = [];
  const add = (label,value,category,keys) => {if (value) rows.push(field(r,label,value,category,keys));};
  const closing = r.notes.find(n=>/completion|signing, closing/i.test(n.label));
  const coverage = r.notes.find(n=>/agreement research/i.test(n.label));
  add('Target ownership','Privately held','Deal and timing',['announcement']);
  if (coverage) add('Source coverage','This collection does not include an executed agreement. ' + coverage.text,'Deal and timing',coverage.sourceKeys);
  add('Structure',r.structure,'Deal and timing',['announcement','filing']);
  const considerationSources = {flexus:['flexus-ann'],cardioxyl:['filing'],padlock:['court'],
    cormorant:['filing'],ifm:['ifm-sec','announcement'],forbius:['forbius-sec'],orbital:['announcement','orbital-sec']};
  add('Consideration',r.consideration,'Economics',considerationSources[r.slug]);
  add('Announced',r.announced,'Deal and timing',['announcement']);
  add('Signed',r.agreementDate,'Deal and timing',coverage?.sourceKeys || ['announcement']);
  add('Closed',r.closed,'Deal and timing',closing?.sourceKeys || ['closing','filing']);
  // Private companies frequently disclose completion without dating the signing.
  // Only derive this measure when both transaction dates have sourced day precision.
  const signed = rows.find(row=>row.label==='Signed');
  const closed = rows.find(row=>row.label==='Closed');
  if (signed?.evidence.length && closed?.evidence.length &&
      [signed.value,closed.value].every(value=>/^\d{4}-\d{2}-\d{2}$/.test(value))) {
    const days = (Date.parse(closed.value) - Date.parse(signed.value)) / 86400000;
    if (Number.isSafeInteger(days) && days >= 0) {
      const elapsed = field(r,'Signing to closing (days)',String(days),'Sale process',
        [...(coverage?.sourceKeys || ['announcement']),...(closing?.sourceKeys || ['closing','filing'])]);
      elapsed.definition = 'Calendar days from signing to closing.';
      elapsed.status = 'supplemented';
      elapsed.calculated = true;
      for (const source of elapsed.evidence) source.note = 'Calculated from the signing date ' + signed.value + ' and the completion date ' + closed.value + '.';
      rows.push(elapsed);
    }
  }
  for (const n of r.notes) {
    if (n === coverage) continue;
    if (n === closing) {
      const closed = rows.find(row=>row.label === 'Closed');
      if (closed?.evidence.length) closed.evidence[0].note = n.text;
      continue;
    }
    const category = /programs|perimeter|scope and separation/i.test(n.label) ? 'Sources and checks' : 'Economics';
    // Keep the detailed, attributed consideration under its own label.
    rows.push(field(r,n.label === 'Consideration' ? 'Acquisition accounting' : n.label,n.text,category,n.sourceKeys));
  }
  return {deal:{id,target:r.target,buyer,targetType:'private',announced:r.announced,status:'Closed',links:Object.values(r.sources),hasAgreement:false},rows};
}

function supplementPublic(db, deal, links, rows) {
  if (deal.buyer !== buyer) return;
  const match = inventoryRecords(db).find(row=>row.targetType === 'public' && row.dealId === deal.id);
  if (!match) return;
  const r = inventory.find(record=>record.slug === match.slug);
  for (const source of Object.values(r.sources)) if (!links.some(link=>link.url === source.url)) links.push(source);
  const structure = rows.find(row=>row.label === 'Structure');
  if (structure) {
    const detail = evidence(r,['agreement'],'Transaction structure')[0];
    detail.note = r.structure;
    structure.evidence.push(detail);
  }
  const basis = {myokardia:['Acquisition value including equity award settlements','$13.1 billion','filing'],
    'turning-point':['Acquisition value including equity award settlements','$4.1 billion','filing'],
    '2seventy':['Announced equity value','Approximately $286 million','announcement']}[r.slug];
  if (basis) rows.push(field(r,basis[0],basis[1],'Economics',[basis[2]]));
}

module.exports = {privateDossier,supplementPublic};
