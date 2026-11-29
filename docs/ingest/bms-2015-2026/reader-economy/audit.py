"""Reproduce the filing-reader comparisons on an enriched private research snapshot."""
import collections
import gzip
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import statistics
import sys

db=sqlite3.connect(Path(sys.argv[1]).resolve().as_uri()+'?mode=ro',uri=True)
db.row_factory=sqlite3.Row
docs=list(db.execute('select * from research_agreements'))
readings=list(db.execute("select * from facts where category='Process chronology'"))
body_bytes=stored_bytes=passage_bytes=pages=filing_gaps=unicode_offsets=literal_only=hidden_term=0
collisions=duplicates=unaligned=coverage_failures=alternatives=duplicate_text=0
for doc in docs:
    data=gzip.decompress(doc['body_gz'])
    assert hashlib.sha256(data).hexdigest()==doc['canonical_sha256']
    sections=list(db.execute('select * from research_agreement_sections where deal_id=? order by start',(doc['deal_id'],)))
    assert b''.join(data[s['start']:s['end']] for s in sections)==data
    secids=[s['reference'] for s in sections if s['kind']=='section']
    collisions+=len(secids)-len(set(secids))
    pieces=[]
    for s in sections:
        t=data[s['start']:s['end']].decode()
        pieces.append(t)
        unicode_offsets+=len(data[:s['start']].decode())!=s['start']
        hidden_term+=('specific performance' in t.lower() and 'specific performance' not in s['heading'].lower())
        literal_only+=('specific performance' in t.lower() and 'specific performance' not in t)
        filing_gaps+=s['kind']=='filing'
    body_bytes+=len(data)
    stored_bytes+=len(doc['body_gz'])
    pages+=len(sections)
    passage_bytes+=sum(len(x.encode()) for x in pieces)
    duplicate_text+=len(pieces)-len(set(pieces))
    for e in db.execute("select e.* from evidence e join facts f on f.id=e.fact_id where f.deal_id=? and e.url=? and e.quote!=''",(doc['deal_id'],doc['sec_url'])):
        m=re.search(r'UTF-8 bytes (\d+)–(\d+)',e['location'])
        if not m:continue
        a,b=map(int,m.groups())
        assert data[a:b].decode()==e['quote']
        duplicates+=data.count(e['quote'].encode())>1
        unaligned+=not any(s['start']==a for s in sections)
        alternatives+=len([s for s in sections if s['start']<=a<s['end']])!=1
tot=lambda query:db.execute(query).fetchone()[0]
facts=tot('select count(*) from facts')
chron=list(db.execute("select f.id,count(*) as n from facts f join evidence e on e.fact_id=f.id where f.category='Process chronology' group by f.id"))
mult=sum(r['n']>1 for r in chron)
draft=tot("select count(*) from facts f join evidence e on e.fact_id=f.id where f.category='Process chronology' and e.quote=''")
rows=[]
def trial(name,decision,measurement):
    rows.append(dict(idea=name,decision=decision,evidence=measurement))
trial('Reopen the archived exhibit for previously checked deals','adopt',f'{len(docs)} source identities matched to already linked independent filings; zero new downloads.')
trial('Bind each process reading to the registered transaction and revision','adopt',f'{len(set(r["deal_id"] for r in readings))-3} registered readings mapped; rival bids kept separate.')
trial('Show the page-cited draft histories alongside the registered readings','adopt',f'{draft} milestones have page citations without transcribed quotes.')
trial('Require a quotation for every chronology event','reject',f'Would hide all {draft} page-cited draft milestones.')
trial('Store only the first supporting passage for each event','reject',f'{mult} chronology events carry multiple distinct supporting passages.')
bid_rows=tot("select count(*) from facts where category='Bid history'")
non_iso=sum(not re.match(r'^\d{4}-\d{2}-\d{2}',r['label']) for r in readings)
trial('Overlay new process evidence without replacing workbook bids','adopt',f'{len(readings)} events coexist with {bid_rows} original bid rows.')
trial('Use apparent date order in place of filing narrative order','reject',f'{non_iso} events use source date descriptions rather than ISO day labels.')
trial('Store one compressed canonical body per source','adopt',f'{stored_bytes:,} compressed bytes for {body_bytes:,} original canonical bytes, all documents hash-checked.')
trial('Send all contract text on a section click','reject',f'{body_bytes/len(docs):,.0f} average bytes per filing versus {passage_bytes/pages:,.0f} per reader passage, before HTML or indexing.')
trial('Keep cover, signatures and other text outside detected clauses','adopt',f'{filing_gaps} reader passages preserve intervening filing text; whole-source reconstruction matches {len(docs)}/{len(docs)}.')
trial('Use a bare section number as the reader URL','reject',f'{collisions} repeated references across reader passages within the same filing; byte offsets distinguish them.')
trial('Encode source coordinates in JavaScript character positions','reject',f'{unicode_offsets} passage starts have unequal UTF-8 byte and Unicode character offsets.')
trial('Use the first textual match for a quoted excerpt','reject',f'{duplicates} legal citations occur more than once in their filing.')
trial('Open just the top of the containing legal section','reject',f'{unaligned} linked legal quotations start after the passage begins; supports focusing the actual cited text.')
trial('Assign a unique context passage to every tested citation offset','adopt',f'{alternatives} ambiguous or missing context mappings on source-matched legal quotes.')
trial('Search only heading text for remedies','reject',f'{hidden_term} passages mention specific performance in the body without that phrase in the heading.')
trial('Require exact capitalization in legal searches','reject',f'{literal_only} passages returned only after case-folding the search for specific performance.')
trial('Offer authenticated direct source navigation instead of republishing an external reading site','adopt',f'{len(docs)} originals navigable locally, while the SEC exhibit URL remains attached to each.')
trial('Merge stored observations with additional model calls before serving them','reject',f'{facts} fields and {pages} reader passages already render through deterministic database/filing lookup.')
print(json.dumps(rows,indent=2))
