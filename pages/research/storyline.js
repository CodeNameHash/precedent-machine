import Head from 'next/head';
import StorylineChrome from '../../components/research/StorylineChrome';
import {LawyerReadingAccount} from '../../components/research/native/storylines/storylines/LawyerReadingAccount';
import styles from '../../storylines/components/storylines/prototype/EventConcepts.module.css';
import detailStyles from '../../storylines/components/storylines/LawyerEventDetails.module.css';
import {VIEW_NAMES} from '../../storylines/lib/storylines/lawyer-reading-views';
import {compactReadingPreview,restoreReadingPreview} from '../../storylines/lib/storylines/reading-page-payload';
import {seedAccessStatus} from '../../lib/research/seed-access';
import {storyData,eligibleStory} from '../../lib/research/native-story';

export async function getServerSideProps({req,res,query}) {
  res.setHeader('Cache-Control','private, no-store');
  if(await seedAccessStatus(req)!==200) return {notFound:true};
  const {deal,view='timeline',event=null}=query;
  if(!await eligibleStory(deal))return {notFound:true};
  const page=storyData(deal,'page');
  if(!page) return {notFound:true};
  if(view==='search')return {redirect:{destination:'/research/storyline-search?deal='+deal,permanent:false}};
  if(typeof view!=='string'||!Object.hasOwn(VIEW_NAMES,view)||event&&!page.preview.draft.events.some(row=>row.id===event))return {notFound:true};
  const preview=page.preview;
  const demand={...preview.demand,endpoint:'/api/research/storyline',request_context:page.selection,
    registration_id:page.binding.registration_id,binding_id:page.binding.binding_id};
  if(view==='process')demand.initial_process_view=page.processSummary;
  return {props:{deal,view,event,reading:compactReadingPreview({
    dealName:page.dealName,draft:preview.draft,presentation:preview.presentation??null,
    sourceUnits:preview.sourceUnits,revision:preview.revision,viewSelections:preview.viewSelections,
    viewIssues:preview.viewIssues,demand,hideSearch:page.searchAvailable===false
  })}};
}

export default function Storyline({deal,view,event,reading}){
  const account=restoreReadingPreview(reading);
  return <StorylineChrome><Head><title>{'Corpus - '+account.dealName}</title><meta name="robots" content="noindex,nofollow"/></Head>
    <LawyerReadingAccount key={deal} {...account} styles={styles} detailStyles={detailStyles}
      sourceMode="shared" view={view} initialEventId={event} notes={{available:false}}
      route={{pathname:'/research/storyline',query:{deal},searchHref:'/research/storyline-search?deal='+deal}}/>
  </StorylineChrome>;
}

Storyline.noLayout = true;
