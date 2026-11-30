import styles from './ExecutivePay.module.css';

const columns = [
  ['Total ($)', 'Total'], ['Cash ($)', 'Cash'], ['Equity ($)', 'Equity'],
  ['Perquisites and benefits ($)', 'Benefits & perquisites'], ['Total (% of equity value)', '% of deal equity value'],
];
const summary = [
  ['CEO', 'CEO change-in-control payout ($M)', 'CEO payout (% of equity value)'],
  ['All named executives', 'Named executives payout ($M)', 'Named executives payout (% of equity value)'],
];
const awardLabels = ['Equity award treatment','Equity award rollover','Single-trigger equity vesting','Equity award note'];
const taxLabels = ['280G gross-up','Gross-up cap','Retention pool'];
const dollars = new Intl.NumberFormat('en-US', { style:'currency', currency:'USD', maximumFractionDigits:2 });

function amount(value, scale=1) {
  return /^-?\d+(\.\d+)?$/.test(value) ? dollars.format(Number(value)*scale) : value;
}

export default function ExecutivePay({ rows, selected, onRead }) {
  const byLabel = new Map(rows.map(row => [row.label,row]));
  const people = rows.filter(row => row.category === 'Executive pay').map(row => {
    const cells = new Map();
    const other = [];
    for (const line of row.value.split('\n')) {
      const split = line.indexOf(' · ');
      const key = line.slice(0,split);
      if (split >= 0 && columns.some(([k]) => k === key)) cells.set(key,line.slice(split+3));
      else other.push(line);
    }
    return {row,cells,other};
  });
  const visible = columns.filter(([key]) => people.some(p => p.cells.has(key)));
  const covered = new Set([...summary.flatMap(([,a,b]) => [a,b]), ...awardLabels,...taxLabels,'Compensation note']);
  const groups = [
    ['Equity award treatment',awardLabels.map(k => byLabel.get(k)).filter(Boolean)],
    ['Tax protection and retention',taxLabels.map(k => byLabel.get(k)).filter(Boolean)],
    ['Other compensation terms',rows.filter(r => r.category !== 'Executive pay' && !covered.has(r.label))],
  ];
  function source(row, children, extraClass='') {
    return <button type="button" className={styles.source+' '+extraClass} aria-label={'View evidence for '+row.label} aria-pressed={selected?.id===row.id} onClick={() => onRead(row)}>{children}</button>;
  }
  if (!rows.length) return <p>No executive compensation records are available for this deal.</p>;
  return <div className={styles.pay}>
    {summary.some(([,a,b]) => byLabel.has(a) || byLabel.has(b)) && <section><h3>Change-in-control payouts</h3>
      <p>Amounts recorded in the golden parachute table. The all-executive figure includes the CEO where reported.</p>
      <div className={styles.summary}>{summary.map(([label,total,share]) => (byLabel.has(total) || byLabel.has(share)) && <div key={label}>
        <h4>{label}</h4>
        {byLabel.has(total) && source(byLabel.get(total),amount(byLabel.get(total).value,1000000),styles.amount)}
        {byLabel.has(share) && source(byLabel.get(share),byLabel.get(share).value+' of deal equity value')}
      </div>)}</div></section>}
    {byLabel.has('Compensation note') && <div className={styles.note}><strong>Compensation note</strong>{source(byLabel.get('Compensation note'),byLabel.get('Compensation note').value)}</div>}
    {!!people.length && <section><h3>Individual payouts</h3>
      <p>Select a name or role to inspect its source record.</p>
      <div className={styles.scroll} role="region" aria-label="Individual payouts in US dollars" tabIndex={0}><table><thead><tr><th scope="col">Name or role</th>
        {visible.map(([key,label]) => <th scope="col" key={key}>{label}</th>)}</tr></thead><tbody>
        {people.map(({row,cells,other}) => <tr key={row.id}><th scope="row">{source(row,row.label)}{other.map((v,i) => <small key={i}>{v}</small>)}</th>
          {visible.map(([key]) => <td key={key}>{cells.has(key) ? (key.includes('($)') ? amount(cells.get(key)) : cells.get(key)) : <span aria-label="Not recorded">—</span>}</td>)}</tr>)}
      </tbody></table></div>{people.some(p => visible.some(([key]) => !p.cells.has(key))) && <small>— indicates a component was not recorded.</small>}</section>}
    {groups.map(([title,terms]) => !!terms.length && <section key={title}><h3>{title}</h3><dl className={styles.terms}>
      {terms.map(row => <div key={row.id}><dt>{row.label}</dt><dd>{source(row,row.label==='Gross-up cap' ? amount(row.value) : row.value)}</dd></div>)}
    </dl></section>)}
  </div>;
}
