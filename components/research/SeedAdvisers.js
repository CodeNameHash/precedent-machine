import {roleRows} from '../../lib/research/adviser-supplement';
import styles from './SeedAdvisers.module.css';

const sides = ['Target', 'Buyer'];
const roles = [['bank', 'Financial advisers'], ['counsel', 'Legal counsel']];

function SourceButton({ row, selected, onRead, children, label }) {
  return <button type="button" className={styles.source} onClick={() => onRead(row)}
    aria-label={'Inspect source for ' + label} aria-pressed={selected?.id === row.id}>
    <span>{children}</span><span aria-hidden="true" className={styles.arrow}>›</span>
  </button>;
}

export default function SeedAdvisers({ rows, deal, selected, onRead, registered = false, registeredMatrix }) {
  const roleLabels = sides.flatMap(side => roles.map(([role]) => side + ' ' + role));
  const fees = rows.filter(row => row.adviserFee);
  const notes = rows.filter(row => !roleLabels.includes(row.label) && !row.adviserFee);
  const action = {selected,onRead};
  const {additions,covered} = roleRows(rows,registeredMatrix);
  const showSupplement = registered && Boolean(registeredMatrix);
  const sourceRows = registeredMatrix ? covered : rows.filter(row => roleLabels.includes(row.label));
  return <div className={styles.root}>
    {!registered && <table className={styles.matrix}>
      <caption>Advisers by party</caption>
      <thead><tr><th scope="col">Role</th>{sides.map(side => <th scope="col" key={side}>
        <span className={styles.side}>{side}</span>{deal?.[side.toLowerCase()] || side}
      </th>)}</tr></thead>
      <tbody>{roles.map(([role, title]) => <tr key={role}>
        <th scope="row">{title}</th>
        {sides.map(side => {
          const records = rows.filter(row => row.label === side + ' ' + role);
          return <td key={side}>{records.length ? records.map(row =>
            <SourceButton key={row.id} row={row} {...action} label={row.label}>
              {row.value.split(';').map((firm, index) => <span className={styles.firm} key={index}>{firm.trim()}</span>)}
              {row.status === 'conflict' && <small>Conflicting sources</small>}
            </SourceButton>) : <span className={styles.empty}>Not recorded</span>}</td>;
        })}
      </tr>)}</tbody>
    </table>}
    {showSupplement && additions.length > 0 && <section className={styles.supplement}><h3>Additional reported advisers</h3>
      {additions.map(({row,firms})=><SourceButton key={row.id} row={row} {...action} label={row.label}>
        <span className={styles.side}>{row.label}</span><strong>{firms.join('; ')}</strong>
        {row.status === 'conflict' && <small>Conflicting sources</small>}
      </SourceButton>)}
    </section>}
    {registered && sourceRows.length > 0 && <label className={styles.checks}>Adviser source records
      <select value="" onChange={e=>{const row=sourceRows.find(item=>String(item.id)===e.target.value);if(row)onRead(row);}}>
        <option value="">Inspect a supplied role</option>
        {sourceRows.map(row=><option key={row.id} value={row.id}>{row.label} · {row.sourceName || 'Source record'}</option>)}
      </select>
    </label>}
    {notes.map(row => {
      const contacts = row.sourceId === 'original-directory' && row.value.split(' · ')[1];
      return <section key={row.id}><h3>{contacts ? row.label.replace(' listed in the original directory',' contacts') : row.label}</h3>
        <SourceButton row={row} {...action} label={row.label}>{contacts || row.value}</SourceButton></section>;
    })}
    {fees.length > 0 && <section className={styles.fees}><h3>Financial adviser fees</h3>
      {fees.map(row => <SourceButton key={row.id} row={row} {...action} label={row.label}>
        <span className={styles.side}>{row.adviserFee.side}</span>
        <strong>{row.adviserFee.firm}</strong><span className={styles.terms}>{row.value}</span>
      </SourceButton>)}
    </section>}
  </div>;
}
