"""Export source-linked process events for exact existing seed/reading matches.

Run from any directory with the path to the existing private SQLite database.
Writes observations for import-biopharma-seed.py to standard output.
"""
import argparse
import base64
import csv
import gzip
import hashlib
import json
from pathlib import Path
import re
import sqlite3
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[2]
STORIES = ROOT / 'storylines'
COHORT = ROOT / 'docs/ingest/bms-2015-2026'


def read_object(directory, receipt, object_name):
    digest = receipt['files'][object_name]
    entry = receipt['objects'][digest]
    stored = (directory / entry['path']).read_bytes()
    if hashlib.sha256(stored).hexdigest() != entry['sha256']:
        raise ValueError('Compressed source object changed: ' + object_name)
    raw = gzip.decompress(stored)
    if hashlib.sha256(raw).hexdigest() != digest:
        raise ValueError('Source object changed: ' + object_name)
    return json.loads(raw)


def registered_reading(package):
    directory = STORIES / package['directory']
    receipt = json.loads((directory / 'receipt.json').read_text())
    compiled = read_object(directory, receipt, receipt['compiled']['path'])
    details = {row['event']['event_id']: row for row in compiled['event_details']}
    documents = {}
    for name in receipt['files']:
        if name.endswith('local-source-bundle.json'):
            doc = read_object(directory, receipt, name)['package_document']
            raw = base64.b64decode(doc['canonical_utf8_base64'], validate=True)
            if hashlib.sha256(raw).hexdigest() != doc['canonical_sha256']:
                raise ValueError('Invalid canonical filing bytes')
            url = doc['validated_final_url']
            if urlsplit(url).hostname != 'www.sec.gov':
                raise ValueError('Unexpected filing host')
            documents[doc['document_id']] = (raw, url)
    return details, documents


def event_observation(identity, event, detail, documents, revision):
    card = event['card']
    title = card['title']
    lines = [claim['text'] for claim in event['preparedDetail']['display_claims'] if claim.get('text')]
    source_ids = {span for claim in event['preparedDetail']['display_claims']
                  for ref in claim.get('references', []) for span in ref['evidence_span_ids']}
    citations = []
    for evidence in detail['evidence_bank']:
        if evidence['evidence_span_id'] not in source_ids:
            continue
        raw, url = documents[evidence['document_id']]
        start, end = evidence['start_byte'], evidence['end_byte']
        text = evidence['quotation']
        if not 0 <= start < end <= len(raw) or raw[start:end].decode() != text:
            raise ValueError('Process quote differs from its original SEC filing')
        citation = dict(url=url, verbatim=text, location=f'Background of the transaction · UTF-8 bytes {start}–{end}')
        if citation not in citations:
            citations.append(citation)
    if not citations:
        return None
    primary = citations[0]
    return dict(**identity, comparison='supplement', category='Process chronology',
                label=event['date']['label'] + ' · ' + title,
                value='\n'.join(dict.fromkeys(line for line in lines if line != title)) or title,
                url=primary['url'], location=primary['location'], quote=primary['verbatim'],
                verbatim=primary['verbatim'], additionalPassages=citations[1:],
                sourceName='SEC filing · sale process reading',
                note=f'Source-linked reading. Revision {revision}. Lawyer acceptance is not recorded here.')


def draft_events(db):
    with (COHORT / 'acquisitions.csv').open() as f:
        rows = list(csv.DictReader(f))
    for row in rows:
        relative = row['sale_process']
        if not relative.startswith('process/'):
            continue
        matches = list(db.execute('SELECT id,target,buyer,announced FROM deals WHERE target=? AND buyer=? AND announced=?',
                       (row['target'], 'Bristol-Myers Squibb Company', row['announced'])))
        if len(matches) != 1:
            raise ValueError('Draft target has an ambiguous or missing seed match')
        identity = dict(zip(('dealId','target','buyer','announced'), matches[0]))
        draft = (COHORT / relative).read_text()
        url = re.search(r'\((https://www\.sec\.gov/Archives/[^)]+)\)', draft).group(1)
        for line in draft.splitlines():
            if not line.startswith('| ') or line.startswith('| Date'):
                continue
            date, description, pages = [col.strip() for col in line.strip('|').split('|')]
            yield dict(**identity, comparison='supplement', category='Process chronology',
                       label=date + ' · Negotiation milestone', value=description,
                       sourceName='SEC filing · draft chronology', url=url,
                       location='Background of the transaction · pp. ' + pages,
                       note='Draft reading of the cited filing pages.')


def export(db):
    packages = json.loads((STORIES / 'server-data/completed-reading-packages.json').read_text())['packages']
    by_identity = {(p['selection']['transaction_id'],p['selection']['reading_revision'],
                    p['selection']['registration_key']): p for p in packages}
    rows = []
    for did, target, buyer, ann, links in db.execute('SELECT id,target,buyer,announced,links FROM deals ORDER BY id'):
        identity = dict(dealId=did, target=target, buyer=buyer, announced=ann)
        for link in json.loads(links):
            if link['label'] != 'Sale Process':
                continue
            url = urlsplit(link['url'])
            query = parse_qs(url.query)
            package = by_identity[(url.path.rsplit('/',1)[1],query['reading_revision'][0],query['registration_key'][0])]
            prepared = json.loads((STORIES / f"server-data/prepared-process-summaries/{package['key']}.json").read_text())
            if prepared['selection'] != package['selection']:
                raise ValueError('Reading selection drift')
            details, docs = registered_reading(package)
            for event in prepared['process']['events']:
                obs = event_observation(identity, event, details[event['id']], docs, prepared['process']['revision'])
                if obs:
                    rows.append(obs)
    rows.extend(draft_events(db))
    return rows


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('database', type=Path)
    args = ap.parse_args()
    with sqlite3.connect(args.database.resolve().as_uri() + '?mode=ro', uri=True) as db:
        print(json.dumps(export(db), ensure_ascii=False, indent=2))
