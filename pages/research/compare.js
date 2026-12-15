import Head from 'next/head';
import { dateValue } from '../../lib/research/seed-deal-sections';
import Link from 'next/link';
import { useRouter } from 'next/router';
import ResearchShell from '../../components/research/ResearchShell';
import { premiumLabels, feeLabels, advisorLabels, processLabels, shortLabels, compareRows, metric, medianLabel } from '../../lib/research/compare-seed';
import { seedDatabaseConfigured, resolveSeedDatabase } from '../../lib/research/seed-database';
import loadSeedComparison from '../../lib/research/load-seed-comparison';
import { seedAccessStatus } from '../../lib/research/seed-access';
import css from './research-tools.module.css';

export async function getServerSideProps({ req, res, query = {} }) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (await seedAccessStatus(req) !== 200 || !seedDatabaseConfigured()) return { notFound: true };
  try {
    const filters = Object.fromEntries(Object.entries(query).map(([key,value]) => [key,str(value).slice(0,1000)]));
    const view = Object.hasOwn(views,filters.view) ? filters.view : 'premiums';
    const deals = loadSeedComparison(await resolveSeedDatabase(),view);
    const basis = labels[view].includes(filters.basis) ? filters.basis : labels[view][0];
    if (view==='advisers') { filters.review=''; filters.order=''; }
    const { selected, ...stats } = compareRows(deals, { ...filters, basis });
    const count = selected.length, size = 20, pages = Math.max(1,Math.ceil(count / size));
    const page = Math.min(pages, Math.max(1,Number.parseInt(filters.page,10) || 1));
    const rows = selected.slice((page-1)*size,page*size).map(({id,target,buyer,announced,fields}) => ({
      id,target,buyer,announced, fields:Object.fromEntries(labels[view].filter(name=>fields[name]).map(name=>[name,fields[name]])),
    }));
    const years = [...new Set(deals.map(d=>d.announced?.slice(0,4)).filter(Boolean))].sort().reverse();
    const statuses = [...new Set(deals.map(d=>d.status).filter(Boolean))].sort();
    return { props: { result:{...stats,view,basis,count,page,pages,size,rows,years,statuses} } };
  } catch {
    res.statusCode = 503;
    return { props: { result: null } };
  }
}

const path = '/research/compare';
const views = { premiums: 'Premiums', fees: 'Termination fees', advisers: 'Advisers', process: 'Sale process' };
const labels = { premiums: premiumLabels, fees: feeLabels, advisers: advisorLabels, process: processLabels };
const reviewLabels = { reported: 'Reported', corroborated: 'Corroborated', supplemented: 'Supplemented', conflict: 'Conflicting' };
const str = value => typeof value === 'string' ? value : '';
function href(query, changes) {
  return { pathname: path, query: Object.fromEntries(Object.entries({ ...query, ...changes }).filter(([,value]) => typeof value === 'string' && value)) };
}
function fieldLink(deal, label, id, section) {
  return { pathname: '/research/seed', query: { deal: deal.id, ...(section ? {section} : {}), ...(label ? { field: label, fact: id } : {}) } };
}
function Choice({ name, title, options, value, defaultText }) {
  const choices = Array.isArray(options) ? options.map(option => [option, shortLabels[option] || option]) : Object.entries(options);
  return <label>{title}<select name={name} defaultValue={value} key={value} onChange={e => e.currentTarget.form.requestSubmit()}>
    {defaultText && <option value="">{defaultText}</option>}
    {choices.map(([id,text]) => <option key={id} value={id}>{text}</option>)}
  </select></label>;
}

export default function CompareDeals({ result }) {
  const router = useRouter();
  const query = Object.fromEntries(Object.entries(router.query).map(([k,v]) => [k,str(v)]));
  const { view='premiums', basis=premiumLabels[0], count:qtd=0, rows=[], median=null, numericCount=0,
    conflicts=0, evidenced=0, missing=0, page=1, pages=1, size:pageSize=20, years=[], statuses=[] } = result || {};
  const fields = labels[view];
  const numeric = view !== 'advisers';
  const displayMedian = medianLabel(median,basis);
  const update = event => {
    event.preventDefault();
    const params = Object.fromEntries(new FormData(event.currentTarget));
    router.push(href({}, { ...params, view }), undefined, { scroll:false });
  };
  const adviserFields = <>
          <Choice name="role" title="Adviser role" options={advisorLabels} value={query.role || ''} defaultText="All four roles"/>
          <label className={css.wide}>Adviser firm<input name="advisor" type="search" placeholder="Search firms" defaultValue={query.advisor || ''} key={query.advisor} maxLength={250}/></label>
  </>;
  return <ResearchShell active="compare"><Head><title>Compare transactions · Biopharma precedents</title><meta name="robots" content="noindex,nofollow" /></Head>
    <div className={css.page}>
      <header className={css.header}><h1>Compare transactions</h1><p>Benchmark premiums, termination fees, advisers and sale processes across biopharma transactions.</p></header>
      {!result ? <p role="alert">The comparison data is unavailable. <a href={router.asPath}>Retry</a></p> : <>
        <nav className={css.tabs} aria-label="Comparison measures">{Object.entries(views).map(([id,name]) =>
          <Link scroll={false} prefetch={false} key={id} href={href(query,{view:id,basis:'',review:'',order:'',page:''})} aria-current={view === id ? 'page' : undefined}>{name}</Link>)}</nav>
        <section className={css.summary} aria-label="Cohort summary">
          {numeric && <div className={css.metric}><span>Median · {shortLabels[basis]}</span><strong>{displayMedian}</strong></div>}
          <div><span>Transactions</span><strong>{qtd.toLocaleString()}</strong></div>
          {numeric && <><div><span>Numeric values</span><strong>{numericCount.toLocaleString()}</strong></div>
            <div><span>Source-checked values</span><strong>{evidenced.toLocaleString()}</strong></div></>}
        </section>
        <p className={css.note}>{numeric ? `${missing} missing or invalid · ${conflicts} disputed. The median uses numeric, undisputed observations. Source-checked values are corroborated or supplemented. ` : 'Advisers are grouped by the side they represented. '}{view === 'process' && 'Signing to closing uses calendar days. Winning buyer bids count that buyer’s bids before signing. '}Competing transactions for the same target count separately.</p>
        <form className={css.filters} onSubmit={update}>
          <label className={css.wide}>Buyer or target<input type="search" placeholder="Search companies" name="query" defaultValue={query.query || ''} key={query.query} maxLength={250}/></label>
          <Choice name="year" title="Announcement year" options={years} value={query.year || ''} defaultText="All years"/>
          <Choice name="status" title="Deal status" options={statuses} value={query.status || ''} defaultText="All statuses"/>
          {numeric && <><Choice name="basis" title={view==='fees'?'Fee benchmark':view==='process'?'Process benchmark':'Premium benchmark'} options={fields} value={basis}/>
            <Choice name="review" title="Benchmark evidence" options={reviewLabels} value={query.review || ''} defaultText="All evidence"/>
            <Choice name="order" title="Sort by" options={{high:'Highest value',low:'Lowest value'}} value={query.order || ''} defaultText="Latest announcement"/></>}
          {!numeric && adviserFields}
          <button type="submit" className={css.primary}>Apply filters</button>
          {Object.keys(query).some(k=>!['view','page'].includes(k) && query[k]) && <Link prefetch={false} scroll={false} href={href({},{view})}>Reset</Link>}
          {numeric && <details className={css.optional} open={Boolean(query.role || query.advisor)}>
            <summary>Filter by adviser</summary><div>{adviserFields}<button className={css.primary}>Apply adviser filter</button></div>
          </details>}
        </form>
        {!qtd ? <div className={css.empty}><h2>No matching transactions</h2><Link prefetch={false} href={href({},{view})}>Clear filters</Link></div> :
          <><div className={css.tableBox} role="region" aria-label="Scrollable comparison results" tabIndex="0"><table className={css.table}>
            <caption className={css.sr}>Transaction comparison with links to supporting evidence</caption>
            <thead><tr><th scope="col">Target / buyer</th><th scope="col">Announced</th>{fields.map(l=><th scope="col" className={numeric && l===basis?css.focusCol:''} key={l}>{shortLabels[l] || l}</th>)}</tr></thead>
            <tbody>{rows.map(deal=><tr key={deal.id}><th scope="row"><Link prefetch={false} href={fieldLink(deal)}>{deal.target}</Link><small>{deal.buyer}</small></th><td className={css.date}><time dateTime={deal.announced || undefined}>{dateValue(deal.announced || '') || deal.announced || '—'}</time></td>
              {fields.map(label=>{const field=deal.fields[label];return <td key={label} className={numeric && label===basis?css.focusCol:''}>{field ? <>
                <Link prefetch={false} href={fieldLink(deal,label,field.id,view === 'process' ? 'process' : undefined)} aria-label={deal.target+' · '+label+' · '+field.value}>{field.value}</Link>
                {view === 'process' && field.calculated && <small>Calculated from dates</small>}
                {view === 'process' && field.status !== 'conflict' && metric(field,label) === null && <small>Excluded from median</small>}
                {field.status !== 'reported' && <small className={field.status==='conflict'?css.warning:''}>{reviewLabels[field.status]}</small>}</> : <span aria-label="Value unavailable">—</span>}</td>;})}
            </tr>)}</tbody></table></div>
            <nav className={css.pager} aria-label="Comparison pages"><span>{(page-1)*pageSize+1}–{Math.min(page*pageSize,qtd)} of {qtd} transactions</span>
              {page>1 && <Link prefetch={false} scroll={false} href={href(query,{page:String(page-1)})}>Previous</Link>}
              {page<pages && <Link prefetch={false} scroll={false} href={href(query,{page:String(page+1)})}>Next</Link>}</nav></>}
      </>}
    </div></ResearchShell>;
}
CompareDeals.noLayout = true;
