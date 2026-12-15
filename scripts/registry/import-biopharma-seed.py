"""Build a private SQLite research database from a biopharma precedents export.

Requires Python 3 and openpyxl. All source files and the database belong outside
the repository. An interrupted build leaves the previous database intact.
"""
import argparse
from datetime import date, datetime
from decimal import Decimal
import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
import sqlite3
import tempfile
from urllib.parse import urlsplit

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter


SCHEMA = """
PRAGMA foreign_keys=ON;
CREATE TABLE files(id TEXT PRIMARY KEY, name TEXT NOT NULL, sha256 TEXT NOT NULL, original BLOB NOT NULL);
CREATE TABLE research_inputs(role TEXT, name TEXT, sha256 TEXT, original BLOB NOT NULL,
  PRIMARY KEY(role,sha256));
CREATE TABLE source_rows(sheet TEXT, row_number INTEGER, cells TEXT, PRIMARY KEY(sheet,row_number));
CREATE TABLE source_records(collection TEXT, record_key TEXT, record TEXT, PRIMARY KEY(collection,record_key));
CREATE TABLE deals(id TEXT PRIMARY KEY,target TEXT NOT NULL,buyer TEXT NOT NULL,announced TEXT,status TEXT,links TEXT NOT NULL DEFAULT '[]');
CREATE TABLE facts(id INTEGER PRIMARY KEY, deal_id TEXT NOT NULL REFERENCES deals, label TEXT NOT NULL,
  value TEXT NOT NULL, category TEXT NOT NULL, source_id TEXT NOT NULL, location TEXT NOT NULL,
  origin TEXT NOT NULL, definition TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'reported');
CREATE INDEX facts_deal ON facts(deal_id,status);
CREATE INDEX facts_source ON facts(source_id);
CREATE TABLE evidence(id INTEGER PRIMARY KEY, fact_id INTEGER NOT NULL REFERENCES facts,
  label TEXT NOT NULL,value TEXT NOT NULL,url TEXT NOT NULL,location TEXT NOT NULL,kind TEXT NOT NULL,
  quote TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '');
CREATE INDEX evidence_fact ON evidence(fact_id);
"""
SOURCE_LABELS = {
    'Equity value': 'Equity value ($M)', 'Reverse fee': 'Reverse fee ($M)',
    'Sign to close': 'Signing to closing (days)', 'Buyer bids': 'Buyer bids before signing',
    'Initial match period': 'Initial match period (days)', 'Later match period': 'Later match period (days)',
    'MAE: trial results or FDA actions carved out': 'MAE carve-out for trial results or FDA actions',
}
DEAL_CATEGORIES = [
    (16, 'Deal and timing'), (24, 'Economics'), (32, 'Deal protection'),
    (36, 'Deal and timing'), (43, 'Sale process'), (46, 'Antitrust and MAE'),
    (54, 'Executive compensation'), (58, 'Advisers'), (59, 'Sale process'),
    (63, 'Export details'),
]
EXTRA_FIELDS = {
    'deals': {'was_topped': 'Earlier agreement displaced'},
    'terms': {'pct_stock': 'Stock (% of consideration)', 'goshop_days': 'Go-shop period (days)',
              'goshop_fee_pct': 'Go-shop fee (%)', 'intervening_event': 'Intervening event',
              'rollover_investors': 'Rollover investors'},
    'process': {'first_approach': 'First approach', 'initial_bid': 'Initial bid', 'first_bid': 'First bid',
                'final_losing_bid': 'Final losing bid', 'premkt_total': 'Parties contacted before signing',
                'premkt_strategic': 'Strategic parties contacted', 'premkt_sponsor': 'Sponsors contacted',
                'outreach': 'Outreach', 'bids_received': 'Bids received', 'nda': 'Confidentiality agreement',
                'nda_date': 'NDA date', 'excl_start': 'Exclusivity start', 'excl_end': 'Exclusivity end',
                'excl_ext': 'Exclusivity extension', 'pw_draft': 'Draft process extraction'},
    'comp': {'award_rollover': 'Equity award rollover', 'award_note': 'Equity award note',
             'gross_up_cap': 'Gross-up cap', 'note': 'Compensation note'},
}
EXTRA_CATEGORIES = {'deals': 'Deal and timing', 'terms': 'Deal protection',
                    'process': 'Sale process', 'comp': 'Executive compensation'}


def encode_json(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), default=str, allow_nan=False)


def display(value, fmt=''):
    if value is None:
        return ''
    if isinstance(value, datetime):
        return value.date().isoformat() if not value.time().isoformat().strip('0:') else value.isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, bool):
        return 'Yes' if value else 'No'
    if isinstance(value, (float, int)):
        number = Decimal(format(value, '.15g')) * (100 if '%' in fmt else 1)
        return format(number.normalize(), 'f') + ('%' if '%' in fmt else '')
    return str(value)


def reading(value):
    if isinstance(value, dict):
        return '\n'.join(f'{key.replace("_", " ")} · {reading(v)}' for key, v in value.items() if v is not None and v != '')
    if isinstance(value, list):
        return '\n'.join(reading(v) for v in value)
    return display(value)


def add_fact(db, deal, label, value, category, source, location, origin='', definition='', status='reported'):
    cursor = db.execute('INSERT INTO facts(deal_id,label,value,category,source_id,location,origin,definition,status) VALUES(?,?,?,?,?,?,?,?,?)',
                        (deal, label, value, category, source, location, origin, definition, status))
    return cursor.lastrowid


def attach(db, fid, label, value, location, kind='supplied', url='', quote='', note=''):
    db.execute('INSERT INTO evidence(fact_id,label,value,url,location,kind,quote,note) VALUES(?,?,?,?,?,?,?,?)',
               (fid, label, value, url, location, kind, quote, note))


def imported_file(db, role, path):
    data = path.read_bytes()
    db.execute('INSERT INTO files VALUES(?,?,?,?)', (role, path.name, hashlib.sha256(data).hexdigest(), data))
    return data


def research_input(db, role, path):
    data = path.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    stored = db.execute('INSERT OR IGNORE INTO research_inputs VALUES(?,?,?,?)',
                        (role, path.name, digest, data))
    return json.loads(data) if stored.rowcount else []


def snapshots(db, backup, snapshot):
    data = json.loads(imported_file(db, 'backup', backup))
    html = imported_file(db, 'snapshot', snapshot).decode('utf-8-sig')
    marker = 'window.__SNAP='
    if marker not in html or data.get('format') != 'pw-biopharma-precedents/1':
        raise ValueError('Unsupported snapshot or backup format')
    embedded, _ = json.JSONDecoder().raw_decode(html.split(marker, 1)[1].lstrip())
    for field in ('format', 'collections', 'names', 'page'):
        if embedded.get(field) != data.get(field):
            raise ValueError(f'HTML and JSON differ in {field}; reconcile versions before importing together')
    collections = data['collections']
    for group, records in collections.items():
        for key, record in records.items():
            db.execute('INSERT INTO source_records VALUES(?,?,?)', (group, key, encode_json(record)))
    return collections


def source_origin(collections, did, column):
    # Use the collection that owns the workbook field. For derived review counts
    # and summaries with mixed inputs, the workbook cell itself is the source.
    if 1 <= column <= 15 or 18 <= column <= 20 or 33 <= column <= 36 or 55 <= column <= 59:
        group = 'deals'
    elif column in (16, 17) or 21 <= column <= 30:
        group = 'terms'
    elif 37 <= column <= 43:
        group = 'process'
    elif 49 <= column <= 54:
        group = 'comp'
    else:
        return ''
    return (collections.get(group, {}).get(did) or {}).get('_src', '')


def read_workbook(db, workbook, collections):
    book = load_workbook(BytesIO(imported_file(db, 'workbook', workbook)), read_only=True, data_only=True)
    sheets = {}
    for sheet in book:
        rows = list(sheet.rows)
        for number, row in enumerate(rows, 1):
            db.execute('INSERT INTO source_rows VALUES(?,?,?)',
                       (sheet.title, number, encode_json([c.value for c in row])))
        sheets[sheet.title] = rows
    book.close()
    definitions = {row[1].value: row[2].value for row in sheets['Data dictionary'] if len(row) >= 3 and row[0].value == 'Deals'}
    deal_rows = sheets['Deals']
    headers = [c.value for c in deal_rows[0]]
    by_label = {}
    for number, row in enumerate(deal_rows[1:], 2):
        values = {label: display(cell.value, cell.number_format or '') for label, cell in zip(headers, row)}
        did, target, buyer = (values[k] for k in ('Deal ID', 'Target', 'Acquirer'))
        source = collections['deals'].get(did, {})
        if (target, buyer, values['Announced']) != (source.get('target'), source.get('acquirer'), source.get('ann')):
            raise ValueError(f'Workbook and backup deal identities differ at Deals row {number}')
        db.execute('INSERT INTO deals(id,target,buyer,announced,status) VALUES(?,?,?,?,?)',
                   (did, target, buyer, values['Announced'], values['Status']))
        for col, (label, value) in enumerate(values.items(), 1):
            if not value or label in ('Live record', 'Deal ID', 'Target', 'Acquirer'):
                continue
            cat = next(category for upper, category in DEAL_CATEGORIES if col <= upper)
            loc = f'Deals!{get_column_letter(col)}{number}'
            fid = add_fact(db, did, label, value, cat, 'workbook', loc, source_origin(collections, did, col), definitions.get(label, ''))
            by_label[did, label] = fid
    if len(deal_rows)-1 != len(collections['deals']):
        raise ValueError('Workbook and JSON have different deal counts')
    return sheets, by_label


def detail_rows(db, sheets, by_label):
    term_rows = {}
    term_conflicts = set()
    for sheet in ('Antitrust and MAE terms', 'Executive pay', 'Bid history', 'Sources and checks', 'Sign-offs'):
        rows = sheets[sheet]
        headers = [c.value for c in rows[0]]
        for number, row in enumerate(rows[1:], 2):
            v = {key: display(c.value, c.number_format or '') for key, c in zip(headers, row)}
            did = v.get('Deal ID')
            if not did:  # The empty sign-off sheet includes an explanatory line.
                continue
            location = f'{sheet} · row {number}'
            origin = v.get('Source') or v.get('Original source', '')
            if sheet == 'Sources and checks':
                label, result = v['Item'], v['Result']
                fid = term_rows.get((did, label)) or by_label.get((did, SOURCE_LABELS.get(label, label)))
                if not fid:
                    fid = add_fact(db, did, label, result, sheet, 'workbook', location, origin,
                                   'Review recorded in the supplied workbook.')
                if result == 'Differs':
                    db.execute("UPDATE facts SET status='conflict' WHERE id=?", (fid,))
                elif result == 'Corrected' and fid not in term_conflicts:
                    # A later explicit correction retires a historical difference.
                    # Keep both evidence entries and any concurrent term disagreement.
                    db.execute("UPDATE facts SET status='reported',origin=COALESCE(NULLIF(?,''),origin) WHERE id=?",
                               (v.get('Checked against', ''), fid))
                check = [f'{k} · {v[k]}' for k in ('Result', 'Original source', 'Other source shows', 'Prior value', 'Note', 'Checked by', 'Check date') if v.get(k)]
                attach(db, fid, v.get('Checked against') or 'Supplied source check', '\n'.join(check), location)
                continue
            if sheet == 'Antitrust and MAE terms':
                label = v['Term']
                value = '\n'.join(filter(None, (v['Category'], v['Description'])))
                if v.get('Section reference'):
                    origin = ' · '.join(filter(None, (origin, v['Section reference'])))
                fid = add_fact(db, did, label, value, sheet, 'workbook', location, origin)
                term_rows[did, label] = fid
                if v.get('Also recorded'):
                    attach(db, fid, 'Also recorded in the supplied export', v['Also recorded'], location)
                    if v.get('Review status') == 'Open difference':
                        term_conflicts.add(fid)
                        db.execute("UPDATE facts SET status='conflict' WHERE id=?", (fid,))
            else:
                name = {'Executive pay': 'Executive', 'Bid history': 'Bid date', 'Sign-offs': 'Section'}[sheet]
                label = v.get(name) or ('Undated bid' if sheet == 'Bid history' else sheet)
                ignore = {'Deal ID', 'Target', 'Acquirer', 'Announced', 'Source', name}
                value = '\n'.join(f'{k} · {val}' for k, val in v.items() if k not in ignore and val)
                add_fact(db, did, label, value, sheet, 'workbook', location, origin)


def backup_details(db, collections):
    for group, fields in EXTRA_FIELDS.items():
        for did, row in collections.get(group, {}).items():
            for field, label in fields.items():
                val = row.get(field)
                if val is None or val == '' or val == [] or val == {}:
                    continue
                source = row.get('_src', '')
                if field == 'pw_draft':
                    source = 'Draft extraction · ' + str(val.get('source') or 'supplied background reading')
                add_fact(db, did, label, reading(val), EXTRA_CATEGORIES[group], 'backup',
                         f'collections.{group}.{did}.{field}', source)


def check_identity(db, item):
    row = db.execute('SELECT target,buyer,announced FROM deals WHERE id=?', (item['dealId'],)).fetchone()
    if not row or row[:2] != (item['target'], item['buyer']) or (item.get('announced') and row[2] != item['announced']):
        raise ValueError('External observation does not match supplied deal identity: ' + item['dealId'])


def enrich(db, by_label, evidence_paths, links_path):
    for path in evidence_paths:
        for item in research_input(db, 'evidence', path):
            check_identity(db, item)
            did, label, value = item['dealId'], item['label'], str(item['value'])
            where, url, result = item['location'], item['url'], item['comparison']
            uri = urlsplit(url)
            if uri.scheme != 'https' or not uri.hostname or not where:
                raise ValueError('Independent evidence requires an HTTPS source and a location')
            if result not in ('same', 'different', 'supplement'):
                raise ValueError('Unknown comparison')
            fid = by_label.get((did, label))
            if result == 'supplement':
                category = item.get('category', 'Independent research')
                if category not in ('Independent research', 'Process chronology'):
                    raise ValueError('Unknown research category')
                fid = add_fact(db, did, label, value, category, 'independent', where,
                               item['sourceName'], status='supplemented')
            else:
                if not fid:
                    raise ValueError(f'Cannot compare absent workbook field {did}/{label}')
                if result == 'same' and value != db.execute('SELECT value FROM facts WHERE id=?',(fid,)).fetchone()[0]:
                    raise ValueError(f'Corroboration values differ at {did}/{label}')
                db.execute("UPDATE facts SET status=CASE WHEN status='conflict' OR ?='different' THEN 'conflict' ELSE 'corroborated' END WHERE id=?",
                           (result, fid))
            context = '\n'.join(str(s) for s in (item.get('quote'), item.get('note')) if s)
            attach(db, fid, item['sourceName'], '\n'.join(filter(None,(value, context))), where, 'independent', url,
                   item.get('verbatim', ''), item.get('note', ''))
            for source in item.get('additionalPassages', []):
                uri = urlsplit(source['url'])
                if uri.scheme != 'https' or not uri.hostname or not source['location'] or not source['verbatim']:
                    raise ValueError('A supporting passage requires an HTTPS source, locator and transcription')
                attach(db, fid, item['sourceName'], source['verbatim'], source['location'], 'independent',
                       source['url'], source['verbatim'])
    if links_path:
        for row in research_input(db, 'links', links_path):
            check_identity(db, row)
            for link in row['links']:
                url = link['url']
                if not url.startswith('/') or url.startswith('//') or '\\' in url or not link['label']:
                    raise ValueError('Expected an internal product link')
            db.execute('UPDATE deals SET links=? WHERE id=?', (encode_json(row['links']),row['dealId']))


def build(output, workbook, backup, snapshot, evidence=(), links=None):
    if output.resolve().is_relative_to(Path(__file__).resolve().parents[2]):
        raise ValueError('Choose a private output directory outside the repository')
    with tempfile.NamedTemporaryFile(dir=output.parent, prefix='.seed-', suffix='.sqlite', delete=False) as tmp:
        name = tmp.name
    try:
        db = sqlite3.connect(name)
        try:
            db.executescript(SCHEMA)
            collections = snapshots(db, backup, snapshot)
            sheets, by_label = read_workbook(db, workbook, collections)
            detail_rows(db, sheets, by_label)
            backup_details(db, collections)
            enrich(db, by_label, evidence, links)
            db.commit()
            if db.execute('PRAGMA integrity_check').fetchone() != ('ok',):
                raise ValueError('SQLite integrity check failed')
            summary = dict(db.execute('SELECT status,count(*) FROM facts GROUP BY status').fetchall())
            summary['deals'] = db.execute('SELECT count(*) FROM deals').fetchone()[0]
        finally:
            db.close()
        os.replace(name, output)
        return summary
    finally:
        Path(name).unlink(missing_ok=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ('output', 'workbook', 'backup', 'snapshot'):
        parser.add_argument('--' + arg, required=True, type=Path)
    parser.add_argument('--evidence', action='append', default=[], type=Path)
    parser.add_argument('--links', type=Path)
    print(json.dumps(build(**vars(parser.parse_args())), indent=2))
