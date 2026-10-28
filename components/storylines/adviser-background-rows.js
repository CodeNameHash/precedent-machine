'use strict';

function adviserBackgroundRows(rows,presentation) {
  const background=[];
  const chronological=[];
  for(const row of rows) {
    const marked=row.type==='event'&&
      (row.event.presentation||presentation?.events?.[row.event.id])?.adviser_background===true;
    (marked?background:chronological).push(row);
  }
  return {background,chronological};
}

module.exports={adviserBackgroundRows};
