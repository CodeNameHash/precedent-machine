'use strict';

function hasSelectedFactEvidence(referenceIds,selectedIds) {
  return Array.isArray(referenceIds)&&referenceIds.length>0&&Array.isArray(selectedIds)
    &&referenceIds.every(id=>typeof id==='string'&&id.trim()&&selectedIds.includes(id))
    &&new Set(referenceIds).size===referenceIds.length;
}
module.exports={hasSelectedFactEvidence};
