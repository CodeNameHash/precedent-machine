import {signedPriceMatches} from '../../lib/research/process-source-checks';
import { financialView, displayValue } from '../../lib/research/seed-deal-financials';
import styles from './SeedDealFinancials.module.css';

const labels = {
  'Price per share ($)': 'Reported price per share',
  'Equity value ($M)': 'Equity value',
  'Enterprise value ($M)': 'Enterprise value',
  'Break fee ($M)': 'Break fee',
  'Reverse fee ($M)': 'Reverse fee',
  CVR: 'Contingent value right',
};

function SourceValue({ row, selected, onRead, children }) {
  if (!row) return <span className={styles.absent}>Not recorded</span>;
  return <button type="button" className={styles.value} aria-label={`Read evidence for ${labels[row.label] || row.label}: ${row.value}`}
    aria-pressed={selected?.id === row.id} onClick={() => onRead(row)}>
    {children || displayValue(row)}{row.status === 'conflict' && <small>Conflicting sources</small>}
  </button>;
}

export default function SeedDealFinancials({ active, all, selected, onRead }) {
  const { consideration, metrics, groups } = financialView(all, active);
  const actions = { selected, onRead };
  const signedPrices = active === 'economics' ? all.filter(row=>signedPriceMatches(row, metrics[0]?.row)) : [];
  return <div className={styles.financials}>
    {active === 'economics' && metrics.some(item => item.row) && <dl className={styles.figures}>{metrics.filter(item => item.row).map(({ label, row }) =>
      <div key={label}><dt>{labels[label] || label}</dt><dd><SourceValue row={row} {...actions}/></dd>
        {label === 'Price per share ($)' && signedPrices.map(source=><dd key={source.id} className={styles.sourceCheck}>
          <SourceValue row={source} {...actions}>Bid history source →</SourceValue>
        </dd>)}</div>
    )}</dl>}
    {active === 'economics' && consideration && <section className={styles.terms}><h3>Consideration</h3>
      <p>{consideration.value}</p>
      <SourceValue row={consideration} {...actions}>Read consideration source →</SourceValue>
    </section>}
    {groups.map(({ title, rows }) => <section key={title} className={styles.group}>
      <h3>{title}</h3><dl>{rows.map(row => <div key={row.id}>
        <dt>{labels[row.label] || row.label}</dt><dd><SourceValue row={row} {...actions}/></dd>
      </div>)}</dl>
    </section>)}
    {active === 'overview' && !groups.length && <p className={styles.absent}>No transaction profile is recorded.</p>}
  </div>;
}
