"""Create a tiny synthetic workbook and its paired backup and snapshot."""
from pathlib import Path
import json
import sys

from openpyxl import Workbook


dest = Path(sys.argv[1])
book = Workbook()
deals = book.active
deals.title = 'Deals'
deals.append(['Deal ID', 'Target', 'Acquirer', 'Announced', 'Status', 'Premium, 1 day before', 'Break fee ($M)'])
records = {}
for key, buyer, day, fee in [('offer-a', 'First Buyer', '2020-05-01', 0),
                              ('offer-b', 'Rival Buyer', '2020-05-04', None)]:
    target = 'Example Target'
    records[key] = {'target': target, 'acquirer': buyer, 'ann': day}
    deals.append([key, target, buyer, day, 'Pending', 0.15, fee])
    deals.cell(deals.max_row, 6).number_format = '0.00%'
checks = book.create_sheet('Sources and checks')
checks.append(['Deal ID', 'Item', 'Original source', 'Checked against', 'Result', 'Other source shows', 'Prior value'])
checks.append(['offer-a','Premium, 1 day before','Seed','Earlier review','Differs','17%',None])
checks.append(['offer-a','Break fee ($M)','Seed','First review','Differs','2',None])
checks.append(['offer-a','Break fee ($M)','Seed','Updated review','Corrected',None,'2'])
for sheet, header in [('Data dictionary', ['Sheet', 'Column', 'Definition']),
                      ('Antitrust and MAE terms', ['Deal ID']), ('Bid history', ['Deal ID']),
                      ('Executive pay', ['Deal ID']), ('Sign-offs', ['Deal ID'])]:
    book.create_sheet(sheet).append(header)
book.save(dest / 'workbook.xlsx')
snapshot = {'format':'pw-biopharma-precedents/1', 'collections':{'deals':records}, 'names':{}, 'page':'synthetic'}
(dest / 'backup.json').write_text(json.dumps(snapshot))
(dest / 'snapshot.html').write_text('<script>window.__SNAP=' + json.dumps(snapshot) + ';</script>')
