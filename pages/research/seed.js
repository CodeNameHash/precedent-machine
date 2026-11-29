import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import BiotechDirectory from '../../components/research/BiotechDirectory';
import SeedDealDetail from '../../components/research/SeedDealDetail';
import ResearchShell from '../../components/research/ResearchShell';
import { seedDatabaseConfigured, resolveSeedDatabase } from '../../lib/research/seed-database';
import { seedAccessStatus } from '../../lib/research/seed-access';
import { search } from '../../lib/research/seed-store';
import css from './research-tools.module.css';

const path = '/research/seed';
const statuses = { reported: 'Reported', corroborated: 'Corroborated', supplemented: 'Supplemented', conflict: 'Conflicting values' };
const kinds = { independent: 'Independent source', supplied: 'Supplied source' };
const topics = ['Economics','Deal protection','Sale process','Process chronology','Advisers'];
const string = value => typeof value === 'string' ? value.slice(0,1000) : '';

export async function getServerSideProps({ req, res, query = {} }) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (await seedAccessStatus(req) !== 200 || !seedDatabaseConfigured()) return { notFound: true };
  if (query.deal) return { props: {} };
  if (query.view !== 'fields') {
    const { getInitialDirectory } = require('../../lib/research/biotech-directory');
    const initialDirectory = await getInitialDirectory(query);
    if (!initialDirectory) res.statusCode = 503;
    return { props: { initialDirectory } };
  }
  try {
    const safe = Object.fromEntries(['q','status','evidence','category','source','page','fact','field'].map(key => [key,string(query[key])]));
    return { props: { evidence: search(await resolveSeedDatabase(),safe) } };
  } catch {
    res.statusCode = 503;
    return { props: { evidence: null } };
  }
}

function address(query, edits = {}) {
  const params = Object.fromEntries(Object.entries({ ...query, ...edits }).filter(([,v]) => typeof v==='string' && v));
  return { pathname:path, query:params };
}
function Selector({ name, current, caption, all, pairs }) {
  return <label>{caption}<select name={name} defaultValue={current || ''} key={current || ''} onChange={e=>e.currentTarget.form.requestSubmit()}>
    <option value="">{all}</option>{pairs.map(([id,text])=><option key={id} value={id}>{text}</option>)}</select></label>;
}

function Citation({ item, deal }) {
  let parsed;
  try { parsed = new URL(item.url); } catch { /* A workbook cell can have no external URL. */ }
  const url = parsed && ['http:','https:'].includes(parsed.protocol) ? parsed.href : '';
  let observation = item.value || '';
  for (const separate of [item.note,item.quote]) {
    if (separate && observation.endsWith('\n' + separate)) observation = observation.slice(0, -(separate.length+1));
  }
  return <li><strong>{kinds[item.kind] || 'Source'}</strong> · {url ? <a href={url} target="_blank" rel="noopener noreferrer">{item.label || parsed.hostname}</a> : item.label}
    {item.location && <p>{item.location}</p>}
    {Number.isInteger(item.agreementAt) && <Link prefetch={false} href={{pathname:'/research/agreement',query:{deal,at:item.agreementAt}}}>Open filed clause</Link>}
    {observation && observation !== item.quote && <p className={css.observation}>{observation}</p>}
    {item.quote && <blockquote><strong>Source quotation</strong><br/>{item.quote}</blockquote>}
    {item.note && <p><strong>Research note</strong><br/>{item.note}</p>}</li>;
}
function EvidenceSearch({ result }) {
  const router = useRouter(), query = router.query;
  const rows = result?.rows || [];
  const hasFilters = ['q','status','category','source','evidence','field','fact'].some(k=>Boolean(query[k]));
  const pages = result ? Math.ceil(result.total / result.pageSize) : 0;
  function submit(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    router.push(address({ view:'fields', ...fields }));
  }
  const jump = (changes)=>address(query,{...changes,view:'fields',page:'',fact:'',field:''});
  return <ResearchShell active="evidence"><Head><title>Evidence search · Biopharma precedents</title><meta name="robots" content="noindex,nofollow" /></Head>
    <div className={css.page}><header className={css.header}><h1>Evidence search</h1><p>Find a deal term, filing passage or adviser, then trace the result to its source.</p></header>
      <form className={css.filters} onSubmit={submit}>
        <label className={css.wide}>Search evidence<input type="search" name="q" placeholder="Company, clause or filing text" maxLength="1000" defaultValue={string(query.q)} key={query.q}/></label>
        <Selector name="category" current={query.category} caption="Category" all="All categories" pairs={(result?.categories || []).map(x=>[x,x])}/>
        <Selector name="source" current={query.source} caption="Field source" all="All field sources" pairs={(result?.sources || []).map(x=>[x.id,x.name])}/>
        <Selector name="evidence" current={query.evidence} caption="Supporting evidence" all="All evidence" pairs={Object.entries({...kinds,quoted:'Verbatim quotation'})}/>
        <Selector name="status" current={query.status} caption="Review status" all="All statuses" pairs={Object.entries(statuses)}/>
        <button className={css.primary}>Search</button>
        {hasFilters && <Link href={address({view:'fields'})}>Reset</Link>}
      </form>
      <nav className={css.topics} aria-label="Research topics">{topics.filter(x=>result?.categories.includes(x)).map(x=>
        <Link key={x} href={jump({category:query.category===x?'':x})} aria-current={query.category===x?'page':undefined}>{x}</Link>)}
        <Link href={address({view:'fields',q:'Agreement wording',source:'independent'})}>Agreement wording</Link>
        <Link href={jump({status:query.status==='conflict'?'':'conflict'})} aria-current={query.status==='conflict'?'page':undefined}>Conflicting values</Link></nav>
      {!result ? <p role="alert">The evidence could not be loaded. <a href={router.asPath}>Try again</a></p> :
        <><p role="status" className={css.resultCount}>{result.total.toLocaleString()} matching field{result.total===1?'':'s'}</p>
          {!rows.length && <div className={css.empty}><h2>No matching fields</h2><Link href={address({view:'fields'})}>Clear filters</Link></div>}
          {rows.map(row=><article className={css.hit} key={row.id}>
            <div className={css.hitMeta}><span>{row.category}</span><span className={row.status==='conflict'?css.warning:''}>{statuses[row.status] || row.status}</span></div>
            <h2><Link prefetch={false} href={address(query,{deal:row.deal,field:row.label,fact:String(row.id)})}>{row.label}</Link></h2>
            <Link className={css.dealLink} prefetch={false} href={address(query,{deal:row.deal})}>{row.target} · {row.buyer}</Link>
            <p className={css.observation}>{row.value}</p>
            <small className={css.origin}>{[row.sourceName,row.location,row.origin].filter(Boolean).join(' · ')}</small>
            {(row.evidence.length>0 || row.definition) && <details className={css.citations} open={row.status==='conflict'}>
              <summary>{row.evidence.length ? `Evidence (${row.evidence.length})` : 'Field definition'}</summary>
              {row.definition && <p>{row.definition}</p>}{!!row.evidence.length && <ul>{row.evidence.map((item,index)=><Citation key={index} item={item} deal={row.deal}/>)}</ul>}
            </details>}
          </article>)}
          {pages>1 && <nav className={css.pager} aria-label="Evidence pages"><span>Page {result.page} of {pages.toLocaleString()}</span>
            {result.page>1 && <Link href={address(query,{page:String(result.page-1)})}>Previous</Link>}
            {result.page<pages && <Link href={address(query,{page:String(result.page+1)})}>Next</Link>}</nav>}
        </>}
    </div></ResearchShell>;
}

export default function SeedResearch({ initialDirectory, evidence }) {
  const { query } = useRouter();
  if (typeof query.deal==='string' && query.deal) {
    const back = address(query,{deal:'',field:'',fact:'',section:''});
    return <ResearchShell active="deals"><SeedDealDetail dealId={query.deal} initialField={string(query.field)} factId={string(query.fact)} backHref={back}/></ResearchShell>;
  }
  if (query.view==='fields') return <EvidenceSearch result={evidence}/>;
  return <BiotechDirectory initial={initialDirectory}/>;
}
SeedResearch.noLayout = true;
