#!/usr/bin/env python3
"""Export the private seed research SQLite database to one offline HTML file."""
import argparse
import base64
import hashlib
import json
import os
import sqlite3
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def export(database, output):
    if output.resolve().is_relative_to(ROOT) or output.resolve() == database.resolve():
        raise ValueError('Choose a private HTML file outside the repository and separate from the database')
    with sqlite3.connect(database.resolve().as_uri() + '?mode=ro', uri=True) as db:
        db.row_factory = sqlite3.Row
        db.execute('BEGIN')
        def records(query):
            return [dict(row) for row in db.execute(query)]
        data = {
            'deals': records('SELECT id,target,buyer,announced,status,links FROM deals ORDER BY announced DESC,target,id'),
            'facts': records('SELECT id,deal_id,label,value,category,source_id,location,origin,definition,status FROM facts ORDER BY id'),
            'evidence': records('SELECT fact_id,label,value,url,location,kind FROM evidence ORDER BY id'),
            'sources': dict(db.execute('SELECT id,name FROM files')),
        }
    for deal in data['deals']:
        deal['links'] = json.loads(deal['links'])
    data['sources'].setdefault('independent', 'Independent research')
    compare = (ROOT / 'lib/research/compare-seed.js').read_text(encoding='utf-8')
    script = ('const comparison = (() => { const module = {exports: {}};\n' + compare +
              '\nreturn module.exports; })();\n' +
              Path(__file__).with_name('offline-seed-explorer.js').read_text(encoding='utf-8'))
    style = (ROOT / 'pages/research/seed.module.css').read_text(encoding='utf-8')
    digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    payload = json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('<', r'\u003c')
    shell = f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-{digest}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Precedent research</title>
<style>{style}
*{{box-sizing:border-box}}body{{margin:0;background:#fff;font:16px/1.5 Arial,sans-serif}}main{{padding:32px 20px 64px}}
button,select,summary{{cursor:pointer}}button{{font:inherit}}h2,h3,p{{margin:.35em 0}}
nav.views{{display:flex;gap:18px;flex-wrap:wrap;border-bottom:1px solid #cbd4da;margin-bottom:20px}}
.views button,.textLink{{background:none;border:0;color:#0b4774;padding:4px 0}}
.views button{{border-bottom:3px solid transparent}}.views button[aria-pressed=true]{{border-color:#03203d;color:#03203d;font-weight:bold}}
.textLink{{text-decoration:underline;text-underline-offset:3px;text-align:left;font-weight:600}}
.reference{{display:block;overflow-wrap:anywhere;font-size:.9em}}.details ul{{list-style:disc}}
.headerMeta{{margin-bottom:16px;color:#44576b}}.category{{color:#44576b;font-size:.85rem}}.result h3{{margin:0}}
</style></head>
<body><main class="explorer"><h1 id="title">Precedent research</h1>
<div id="header"></div><nav id="views" class="views" aria-label="Research views"></nav>
<form id="filters" class="filters"><label class="search">Search<input type="search" id="search"></label>
<div id="selects" style="display:contents"></div><button class="primary" type="submit">Search</button><button class="secondary" type="button" id="clear">Clear filters</button></form>
<p id="count" class="count" role="status"></p><div id="results"></div><nav id="pages" class="pagination" aria-label="Result pages"></nav>
<noscript>Enable JavaScript to search this offline file.</noscript></main>
<script type="application/json" id="seed">{payload}</script><script>{script}</script></body></html>'''
    with tempfile.NamedTemporaryFile(dir=output.parent, mode='w', encoding='utf-8', prefix='.seed-', delete=False) as tmp:
        name = tmp.name
    try:
        Path(name).write_text(shell, encoding='utf-8')
        os.replace(name, output)
    finally:
        Path(name).unlink(missing_ok=True)
    print(f"{len(data['deals'])} deals, {len(data['facts'])} fields, {len(data['evidence'])} evidence rows")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--database', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    export(**vars(parser.parse_args()))
