import { useEffect, useState } from 'react';
import EvidenceDrawer from './EvidenceDrawer';
import styles from './RegisteredStory.module.css';

const kinds = { proposal: 'Proposal', board: 'Board', nda: 'Confidentiality', event: 'Process event' };
const views = { process: 'Process chronology', proposal: 'Bid history', complete: 'All events', background: 'Filing background' };

function Passage({ number, passage, linkedEvents, onSelect }) {
  return <section className={styles.passage}>
    <h4>Background passage {Number(number) + 1}</h4>
    <blockquote>{passage.text}</blockquote>
    <a href={passage.url} target="_blank" rel="noopener noreferrer">Read SEC filing</a>
    <small>Source text bytes {passage.start.toLocaleString('en-US')}–{passage.end.toLocaleString('en-US')}</small>
    {!!linkedEvents?.length && <details className={styles.references}><summary>Related events ({linkedEvents.length})</summary>
      <ul>{linkedEvents.map(event => <li key={event.id}><button className={styles.event} type="button" onClick={()=>onSelect(event)}>{event.date} · {event.title}</button></li>)}</ul>
    </details>}
  </section>;
}

export default function RegisteredStory({ story, selectedFact, onShowEvidence }) {
  const [view,setView] = useState('process');
  const [party,setParty] = useState('');
  const [query,setQuery] = useState('');
  const [limit,setLimit] = useState(10);
  const [selected,setSelected] = useState(null);
  useEffect(() => { if (selectedFact?.id) setSelected(null); }, [selectedFact?.id]);
  const events = story.events.filter(event => view === 'process' ? event.process : view === 'proposal' ? event.proposal : true);
  const participants = [...new Set(events.flatMap(event => event.participants))].sort();
  const term = query.trim().toLowerCase();
  const background = view === 'background';
  const matches = background
    ? Object.entries(story.passages).filter(([,passage]) => passage.text.toLowerCase().includes(term))
    : events.filter(event => (!party || event.participants.includes(party)) &&
      (!term || [event.date,event.title,...event.participants,...event.details.map(item => item.text)].join(' ').toLowerCase().includes(term)));
  const refs = selected ? [...new Set([...selected.refs,...selected.details.flatMap(detail => detail.refs)])] : [];
  function selectEvent(event) {
    onShowEvidence?.();
    setSelected(event);
  }
  return <section className={styles.story}>
    <h3>Deal Storylines</h3>
    <div className={styles.views} role="group" aria-label="Storyline views">{Object.entries(views).map(([key,label]) =>
      <button type="button" key={key} aria-pressed={view === key} onClick={()=>{setView(key);setParty('');setQuery('');setLimit(10);}}>{label}</button>
    )}</div>
    <div className={styles.filters}>
      <label>{background ? 'Find in background' : 'Find in events'}<input type="search" value={query} onChange={event=>{setQuery(event.target.value);setLimit(10);}}/></label>
      {!background && participants.length > 0 && <label>Participant<select value={party} onChange={event=>{setParty(event.target.value);setLimit(10);}}>
        <option value="">All participants</option>{participants.map(person=><option key={person}>{person}</option>)}
      </select></label>}
    </div>
    <p className={styles.count} aria-live="polite">{matches.length} {background ? 'background passages' : view === 'proposal' ? 'proposal records' : 'events'}</p>
    {background ? matches.slice(0,limit).map(([number,passage]) => <Passage key={number} number={number} passage={passage}
      linkedEvents={story.events.filter(event => event.refs.includes(Number(number)) || event.details.some(detail => detail.refs.includes(Number(number))))}
      onSelect={selectEvent}/>) :
      <ol className={styles.timeline}>{matches.slice(0,limit).map(event=><li key={event.id}>
        <div className={styles.meta}><span>{event.date}</span><span>{kinds[event.kind]}</span></div>
        <button className={styles.event} type="button" onClick={()=>selectEvent(event)}>{event.title} <span aria-hidden="true">›</span></button>
        {!!event.party && <p className={styles.party}>{event.party}</p>}
        {event.details[0] && <p>{event.details[0].text}</p>}
      </li>)}</ol>}
    {matches.length > limit && <button className={styles.more} type="button" onClick={()=>setLimit(limit+10)}>Show next {Math.min(10,matches.length-limit)}</button>}
    {selected && <EvidenceDrawer title={selected.title} onClose={()=>setSelected(null)}>
      <div className={styles.reading}><p className={styles.meta}>{selected.date} · {kinds[selected.kind]}</p>
        {selected.participants.length > 0 && <section><h4>Participants</h4><p>{selected.participants.join(' · ')}</p></section>}
        {!!selected.details.length && <section><h4>Event detail</h4><ul>{selected.details.map((item,index)=><li key={index}>{item.label && <strong>{item.label} · </strong>}{item.text}
          <small>Background {item.refs.map(ref => Number(ref)+1).join(', ')}</small></li>)}</ul></section>}
        {refs.map(number=><Passage key={number} number={number} passage={story.passages[number]}/>)}
      </div>
    </EvidenceDrawer>}
  </section>;
}
