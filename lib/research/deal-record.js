'use strict';

const {sectionFor,dateLabels,dateValue} = require('./seed-deal-sections');
const {economicField} = require('./seed-deal-financials');
const {legalGroup} = require('./legal-terms');

const recordSections = [
  ['overview','Overview'], ['economics','Economics'], ['process','Sale process'],
  ['agreement','Deal terms'], ['advisers','Advisers'], ['compensation','Executive pay'], ['sources','Sources'],
];
const families = ['agreement','protections','regulatory','closing'];
const familyTitles = {agreement:'Structure and consideration',protections:'Deal protection',regulatory:'Antitrust',closing:'Closing conditions'};
function canonicalSection(section) {
  return section === 'legal-summary' || families.includes(section) ? 'agreement' : section;
}
function recordOwner(row) {
  if (row.label === 'Signing to closing (days)' || (dateLabels.includes(row.label) && dateValue(row.value)) || ['Bid history','Process chronology'].includes(row.category)) return 'process';
  if (row.sourceId === 'precedent' || row.label.startsWith('Agreement wording · ')) return 'agreement';
  if (economicField(row)) return 'economics';
  return legalGroup(row) ? 'agreement' : canonicalSection(sectionFor(row));
}
function availableSections(deal,rows) {
  const available = new Set(['overview']);
  for (const row of rows) if (row.value != null && String(row.value).trim()) available.add(recordOwner(row));
  if (deal.hasAgreement) {available.add('agreement');available.add('sources');}
  if (deal.story) {available.add('process');available.add('advisers');}
  if (deal.precedent) available.add('agreement');
  if (deal.links?.length || rows.some(row=>row.evidence?.length)) available.add('sources');
  return recordSections.filter(([section])=>available.has(section));
}
function canonicalQuery(query) {
  const result = {...query};
  if (families.slice(1).includes(result.section)) {
    result.family = result.section;
    result.section = 'agreement';
  }
  if (result.section === 'legal-summary') result.section = 'agreement';
  if (result.section === 'process' && result.view === 'advisers') {
    result.section = 'advisers'; delete result.view;
  }
  return result;
}
module.exports = {recordSections,recordOwner,availableSections,canonicalSection,canonicalQuery,families,familyTitles};
