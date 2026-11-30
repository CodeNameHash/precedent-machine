'use strict';

function enrichmentLabels({story, events, readings, precedent}) {
  const labels = [];
  if (story) labels.push({label:'Filing background',section:'process',title:'Registered deal storyline and filing background'});
  else if (events) labels.push({label:'Background chronology',section:'process',title:'Independent, sourced background events'});
  if (precedent) labels.push({label:'Agreement analysis',section:'agreement',title:'Open the matched precedent analysis'});
  else if (readings) labels.push({label:'Agreement readings',section:'agreement',title:'Selected draft readings from the signed agreement'});
  return labels;
}
function dealEnrichments(rows,story,precedent) {
  return enrichmentLabels({story,precedent,events:rows.some(row=>row.category==='Process chronology'),
    readings:rows.some(row=>row.label.startsWith('Agreement wording · '))});
}
module.exports = {enrichmentLabels,dealEnrichments};
