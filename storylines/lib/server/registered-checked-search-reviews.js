'use strict';
const catalogues=[require('../../server-data/metsera-checked-search-questions.json'),
  require('../../server-data/metsera-board-clarity-checked-search-questions.json')];
const supplements=[require('../../server-data/metsera-checked-search-supplements.json'),
  require('../../server-data/metsera-board-clarity-checked-search-supplements.json')];
function exactIndex(rows,indexId){const found=rows.filter(row=>row.current_index_id===indexId);
  if(found.length>1)throw Error('REGISTERED_CHECKED_SEARCH_REVIEW_AMBIGUOUS');
  return found.length?structuredClone(found[0]):null;}
module.exports={checkedQuestionsForIndex:indexId=>exactIndex(catalogues,indexId),
  checkedSupplementForIndex:indexId=>exactIndex(supplements,indexId),
  knownCheckedQuestion:id=>catalogues.some(row=>row.questions.some(question=>question.id===id))};
