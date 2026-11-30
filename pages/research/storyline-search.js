import Head from 'next/head';
import StorylineChrome from '../../components/research/StorylineChrome';
import {CombinedReadingSearch} from '../../components/research/native/storylines/storylines/CombinedReadingSearch';
import reading from '../../storylines/components/storylines/prototype/EventConcepts.module.css';
import search from '../../storylines/components/storylines/CombinedReadingSearch.module.css';
import {seedAccessStatus} from '../../lib/research/seed-access';
import {eligibleStory} from '../../lib/research/native-story';
import {getSearchRuntime} from '../../lib/research/storyline-search';

export async function getServerSideProps({req,res,query}) {
  res.setHeader('Cache-Control','private, no-store');
  if (await seedAccessStatus(req) !== 200 || typeof query.deal !== 'string' || !await eligibleStory(query.deal)) return {notFound:true};
  const runtime = getSearchRuntime(query.deal);
  if (!runtime) return {notFound:true};
  const metadata = runtime.metadata(runtime.selection);
  return {props:{metadata:{...metadata,endpoint:'/api/research/storyline-search',searchPath:'/research/storyline-search',
    route:{pathname:'/research/storyline',query:{deal:query.deal}}}}};
}
export default function StorylineSearch({metadata}) {
  return <StorylineChrome>
    <Head><title>{metadata.dealName} · Search this deal</title><meta name="robots" content="noindex,nofollow"/></Head>
    <CombinedReadingSearch key={metadata.indexId} metadata={metadata} styles={{...reading,...search}}/>
  </StorylineChrome>;
}

StorylineSearch.noLayout = true;
