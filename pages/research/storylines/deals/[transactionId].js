import {seedAccessStatus} from '../../../../lib/research/seed-access';
import {eligibleStory,selectedDeal} from '../../../../lib/research/native-story';
import {VIEW_NAMES} from '../../../../storylines/lib/storylines/lawyer-reading-views';

export async function getServerSideProps({req,res,params,query}) {
  res.setHeader('Cache-Control','private, no-store');
  if(await seedAccessStatus(req)!==200)return {notFound:true};
  const {transactionId}=params;
  const {transactionId:unused,selection_kind,registration_key,reading_revision,view='timeline',...rest}=query;
  const deal=selectedDeal({transaction_id:transactionId,selection_kind,registration_key,reading_revision});
  if(!await eligibleStory(deal))return {notFound:true};
  const search=view==='search';
  if(!search&&(typeof view!=='string'||!Object.hasOwn(VIEW_NAMES,view)))return {notFound:true};
  const scoped=new URLSearchParams({deal,...(search?{}:{view})});
  for(const [key,value] of Object.entries(rest)){
    if(!search&&key!=='event'||typeof value!=='string'||key==='deal')return {notFound:true};
    scoped.set(key,value);
  }
  const pathname=search?'/research/storyline-search':'/research/storyline';
  return {redirect:{destination:pathname+'?'+scoped,permanent:false}};
}
export default function StorylineBookmark(){return null;}

StorylineBookmark.noLayout = true;
