import React from 'react';
import Link from 'next/link';
import styles from './CompanyInsights.module.css';

const money = value => value === null || value === undefined ? '—'
  : value >= 1000 ? `$${(value / 1000).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}bn`
    : `$${Math.round(value).toLocaleString('en-US')}m`;
const round = value => Number(value).toLocaleString('en-US', { maximumFractionDigits: 1 });
const share = value => `${Math.round(value)}%`;
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

function measured(value, unit) {
  if (value === null || value === undefined) return '—';
  if (unit === '%') return `${round(value)}%`;
  if (unit === 'days') return `${round(value)} ${value === 1 ? 'day' : 'days'}`;
  return round(value);
}

function longDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
  if (!match) return value || '—';
  return new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(+match[1], +match[2] - 1, +match[3])));
}

const DEPARTURE = { more: 'More often than market', less: 'Less often than market', higher: 'Above the market range', lower: 'Below the market range' };

function Exceptions({ row }) {
  if (!row.exceptions.length) return null;
  return <span className={styles.exceptions}>{row.exceptions[0].value ? 'Only in ' : 'Not in '}
    {row.exceptions.map((item, index) => <React.Fragment key={item.id}>{index > 0 && (index === row.exceptions.length - 1 ? ' and ' : ', ')}
      <Link href={item.href} prefetch={false}>{item.target}</Link></React.Fragment>)}</span>;
}

function Finding({ row, name }) {
  const { company, market } = row;
  return <li className={styles.finding}>
    <p className={styles.findingLabel}>{row.label}</p>
    <p className={styles.findingFigures}><strong>{row.kind === 'share' ? share(company.value) : measured(company.value, row.unit)}</strong>
      <span>against {row.kind === 'share' ? share(market.value) : measured(market.value, row.unit)}</span></p>
    <p className={styles.findingText}>{row.kind === 'share'
      ? <>{company.count} of {plural(company.n, `${name} deal`)}, against {market.count} of {market.n} other deals.</>
      : <>Median of {plural(company.n, `${name} deal`)}. The middle half of {market.n} other deals runs from {measured(market.q1, row.unit)} to {measured(market.q3, row.unit)}.</>}
      {' '}<Exceptions row={row} /></p>
  </li>;
}

function ShareBars({ row, name }) {
  return <div className={styles.bars} role="img"
    aria-label={`${name} ${share(row.company.value)}, other deals ${share(row.market.value)}`}>
    <span className={styles.barOwn} style={{ width: `${row.company.value}%` }} />
    <span className={styles.barMarket} style={{ width: `${row.market.value}%` }} />
  </div>;
}

function MarketTable({ comparisons, name }) {
  const groups = [...new Set(comparisons.map(row => row.group))];
  return <div className={styles.tableScroll} tabIndex={0} role="region" aria-label={`${name} against other deals`}>
    <table className={styles.market}>
      <thead><tr><th>Term</th><th>{name}</th><th>Other deals</th><th aria-hidden="true"><span className={styles.key}><i className={styles.keyOwn} />{name}<i className={styles.keyMarket} />Other deals</span></th><th>Reading</th></tr></thead>
      {groups.map(group => <tbody key={group}>
        <tr className={styles.group}><th colSpan={5} scope="colgroup">{group}</th></tr>
        {comparisons.filter(row => row.group === group).map(row => <tr key={row.key} data-departure={row.departure || undefined}>
          <th scope="row">{row.label}<Exceptions row={row} /></th>
          <td className={styles.numeric}>{row.kind === 'share'
            ? <><strong>{share(row.company.value)}</strong><span>{row.company.count} of {row.company.n}</span></>
            : <><strong>{measured(row.company.value, row.unit)}</strong><span>median of {row.company.n}</span></>}</td>
          <td className={styles.numeric}>{row.market.n ? row.kind === 'share'
            ? <><strong>{share(row.market.value)}</strong><span>{row.market.count} of {row.market.n}</span></>
            : <><strong>{measured(row.market.value, row.unit)}</strong><span>middle half {measured(row.market.q1, row.unit)} to {measured(row.market.q3, row.unit)}</span></>
            : '—'}</td>
          <td>{row.kind === 'share' && row.market.n > 0 && <ShareBars row={row} name={name} />}</td>
          <td>{row.departure ? <span className={styles.flag}>{DEPARTURE[row.departure]}</span> : <span className={styles.inline}>In line</span>}</td>
        </tr>)}
      </tbody>)}
    </table></div>;
}

function YearChart({ byYear, name }) {
  const peak = Math.max(...byYear.map(row => row.count), 1), slot = 64, height = 120, top = 24;
  const width = byYear.length * slot;
  return <svg className={styles.years} viewBox={`0 0 ${width} ${height + top + 44}`} role="img"
    aria-label={`${name} deals by year announced: ${byYear.filter(row => row.count).map(row => `${row.year}, ${row.count}`).join('; ')}`}>
    <line x1="0" x2={width} y1={height + top} y2={height + top} className={styles.axis} />
    {byYear.map((row, index) => {
      const bar = row.count / peak * height, x = index * slot + 12;
      return <g key={row.year}>
        {row.count > 0 && <><rect x={x} y={top + height - bar} width={slot - 24} height={bar} className={styles.yearBar} />
          <text x={x + (slot - 24) / 2} y={top + height - bar - 7} className={styles.yearCount}>{row.count}</text></>}
        <text x={x + (slot - 24) / 2} y={top + height + 18} className={styles.yearLabel}>{row.year}</text>
        {row.count > 0 && <text x={x + (slot - 24) / 2} y={top + height + 35} className={styles.yearValue}>{money(row.equity)}</text>}
      </g>;
    })}
  </svg>;
}

function Advisers({ advisers }) {
  return <div className={styles.advisers}>{advisers.map(role => <div key={role.key} className={styles.panel}>
    <h3>{role.label}</h3>
    <ol>{role.firms.map((firm, index) => <li key={firm.name}>
      <span className={styles.firm}>{index + 1}. {firm.name}</span>
      <span className={styles.firmBar}><i style={{ width: `${firm.count / role.recorded * 100}%` }} /></span>
      <span className={styles.firmCount}>{firm.count}</span></li>)}</ol>
    <p className={styles.note}>{plural(role.recorded, 'deal')} with a named adviser{role.more > 0 && `; ${plural(role.more, 'other firm')} with one each`}.</p>
  </div>)}</div>;
}

function DealTable({ deals, name }) {
  return <div className={styles.tableScroll} tabIndex={0} role="region" aria-label={`${name} deals`}>
    <table className={styles.deals}>
      <thead><tr><th>Target</th><th>Announced</th><th>Equity value</th><th>Premium</th><th>Structure</th><th>CVR</th><th>Break fee</th><th>Signing to closing</th></tr></thead>
      <tbody>{deals.map(deal => <tr key={deal.id} id={`company-deal-${deal.key}`}>
        <th scope="row"><Link href={deal.href} prefetch={false}>{deal.target}</Link>
          {deal.status && deal.status !== 'Completed' && <span className={styles.status}>{deal.status}</span>}
          {deal.agreement && <span className={styles.sub}>Merger agreement in the library</span>}</th>
        <td>{longDate(deal.announced)}</td>
        <td className={styles.figure}>{money(deal.equity)}</td>
        <td className={styles.figure}>{deal.premium === null ? '—' : `${round(deal.premium)}%`}</td>
        <td>{deal.structure || '—'}</td>
        <td>{deal.cvr === null ? '—' : deal.cvr ? 'Yes' : 'No'}</td>
        <td className={styles.figure}>{deal.breakFee === null ? '—' : `${round(deal.breakFee)}%`}</td>
        <td className={styles.figure}>{deal.signToClose === null ? '—' : measured(deal.signToClose, 'days')}</td>
      </tr>)}</tbody>
    </table></div>;
}

export default function CompanyInsights({ company, insights }) {
  const { summary, market, comparisons, advisers, byYear, deals } = insights;
  const name = company.name.replace(/,? (?:Inc\.?|Incorporated|Corporation|Corp\.?|plc|PLC|SA|S\.A\.|AG|A\/S|N\.V\.|Ltd\.?|Limited|LLC|LP|and Company|& Co\.?,? Inc\.?|Company)$/u, '') || company.name;
  const departures = comparisons.filter(row => row.departure);
  const statuses = [['completed', 'completed'], ['pending', 'pending'], ['withdrawn', 'withdrawn']]
    .filter(([key]) => summary[key] > 0).map(([key, word]) => `${summary[key]} ${word}`).join(', ');
  const others = Math.max(0, company.counts.buyer - summary.deals);
  const span = summary.firstYear === summary.lastYear ? summary.firstYear : `${summary.firstYear} to ${summary.lastYear}`;
  return <div className={styles.insights}>
    <dl className={styles.tiles}>
      <div><dt>Deals tracked as buyer</dt><dd>{summary.deals + others}</dd>
        <p>{others > 0 ? `${summary.deals} public-company acquisitions` : 'Public-company acquisitions'}, {span}. {statuses}.
          {others > 0 && ` ${others} more without a public deal record, listed below.`}</p></div>
      <div><dt>Total equity value</dt><dd>{money(summary.totalEquity)}</dd>
        <p>Median {money(summary.medianEquity)}.{summary.largest && <> Largest: <Link href={summary.largest.href} prefetch={false}>{summary.largest.target}</Link>, {money(summary.largest.equity)}.</>}</p></div>
      <div><dt>Departures from market</dt><dd>{departures.length}</dd>
        <p>Of {comparisons.length} terms measured against {market.deals} other deals.</p></div>
      <div><dt>Merger agreements read</dt><dd>{summary.agreements}</dd>
        <p>Of {plural(summary.deals, 'deal')}, with the full agreement text in the library.</p></div>
    </dl>

    {departures.length > 0 && <section className={styles.section}>
      <h2>Where {name} departs from market</h2>
      <ul className={styles.findings}>{departures.map(row => <Finding key={row.key} row={row} name={name} />)}</ul>
    </section>}

    <section className={styles.section}>
      <h2>{name} against the market</h2>
      <MarketTable comparisons={comparisons} name={name} />
      <p className={styles.note}>Source: the deal records in this library (Deal Point Data export and Paul, Weiss review of the filings).
        Other deals are the {market.deals} other public biopharma acquisitions here, announced {market.firstYear} to {market.lastYear}; each
        figure counts only the deals that record it. A share is marked when it sits 20 points or more from the other deals, a median when it
        falls outside their middle half, and nothing is marked on fewer than three deals. A blank reverse fee is read as none.</p>
    </section>

    <section className={styles.section}>
      <h2>Deals by year</h2>
      <div className={styles.tableScroll}><YearChart byYear={byYear} name={name} /></div>
      <p className={styles.note}>Deals by year announced, with equity value including any CVR at its maximum.</p>
    </section>

    {advisers.length > 0 && <section className={styles.section}>
      <h2>Advisers</h2>
      <Advisers advisers={advisers} />
    </section>}

    <section className={styles.section}>
      <h2>Deals</h2>
      <DealTable deals={deals} name={name} />
    </section>
  </div>;
}
