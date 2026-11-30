'use strict';

const directory = require('./original-adviser-directory.json');

function originalAdviserRows(deal, rows) {
  const record = directory.deals[deal.id];
  if (!record || record.target !== deal.target || record.buyer !== deal.buyer || record.announced !== deal.announced) return [];
  const signing = rows.find(row => row.label === 'Signed' && row.category === 'Deal and timing');
  if (!signing || signing.value !== record.signed || signing.status === 'conflict') return [];
  const sourceName = 'Original Precedent Machine deal directory';
  return ['seller', 'buyer'].map(side => {
    const sideLabel = side === 'seller' ? 'Target' : 'Buyer';
    const firms = record.advisors[side + '_firms'];
    const people = record.advisors[side + '_lawyers'];
    const label = sideLabel + ' counsel listed in the original directory';
    const value = firms.join('; ') + ' · ' + people.join('; ');
    const location = record.originalName + ' · signed ' + record.signed;
    const evidence = [{kind:'record', label:sourceName, location, value, url:'', quote:'',
      note:'home-deal-directory/v1 · ' + record.originalId + ' · advisors.' + side + '_firms and advisors.' + side + '_lawyers'}];
    if (record.quotes) evidence.push({kind:'independent', label:'Filed merger agreement', location:'Notices · ' + sideLabel + ' counsel',
      value:'', quote:record.quotes[side], url:record.filing, note:''});
    return {id:'original-advisers-' + deal.id + '-' + side, label, value, location, sourceName,
      sourceId:'original-directory', origin:'Historic directory · source digest ' + directory.sourceDigest,
      definition:'Firm and lawyer names recorded for this side in the original deal directory.',
      status:'reported', dossierOnly:true, category:'Advisers', evidence};
  });
}

module.exports = { originalAdviserRows };
