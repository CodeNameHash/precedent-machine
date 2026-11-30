'use strict';
const checks={
 contingentScheduleReview:({detail,review})=>require('./contingent-consideration-schedule').reviewedContingentSchedule(detail,review),
 adviceListReview:({detail,review})=>require('./reviewed-advice-list').reviewedAdviceList(detail,review),
 proposalTermCollapseReview:input=>require('./reviewed-proposal-term-collapse').reviewedProposalTermCollapse(input)
};
const names={contingentScheduleReview:'schedule',adviceListReview:'adviceList',proposalTermCollapseReview:'termCollapse'};
function reviewedDetailPresentation({detail,event,reviews}){
 const explicit=reviews!==undefined;
 if(!explicit)reviews={contingentScheduleReview:require('../../server-data/metsera-aug17-contingent-schedule-review.json'),
  adviceListReview:require('../../server-data/metsera-aug12-open-items-review.json'),
  proposalTermCollapseReview:require('../../server-data/metsera-aug11-proposal-term-collapse-review.json')};
 if(!reviews||typeof reviews!=='object'||Array.isArray(reviews)||!Object.keys(reviews).length
  ||Object.keys(reviews).some(key=>!Object.hasOwn(checks,key)))throw Error('EXPLICIT_DETAIL_PRESENTATION_REVIEW_INVALID');
 const result={schedule:null,adviceList:null,termCollapse:null};
 for(const [key,review]of Object.entries(reviews)){
  const value=checks[key]({detail,event,review});
  if(explicit&&!value)throw Error('EXPLICIT_DETAIL_PRESENTATION_REVIEW_INVALID');
  result[names[key]]=value;
 }
 return result;
}
module.exports={reviewedDetailPresentation};
