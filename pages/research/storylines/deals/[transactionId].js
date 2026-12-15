import {seedAccessStatus} from '../../../../lib/research/seed-access';
import {eligibleStory,selectedDeal} from '../../../../lib/research/native-story';
import {storyDestination} from '../../../../lib/research/registered-process-section';

export async function getServerSideProps({req,res,params,query}) {
  res.setHeader('Cache-Control','private, no-store');
  if(await seedAccessStatus(req)!==200)return {notFound:true};
  const {transactionId}=params;
  const {transactionId:unused,selection_kind,registration_key,reading_revision,view='timeline',...rest}=query;
  const deal=selectedDeal({transaction_id:transactionId,selection_kind,registration_key,reading_revision});
  if(!await eligibleStory(deal))return {notFound:true};
  const destination=storyDestination(deal,{view,...rest});
  return destination?{redirect:{destination,permanent:false}}:{notFound:true};
}
export default function StorylineBookmark(){return null;}

StorylineBookmark.noLayout = true;
