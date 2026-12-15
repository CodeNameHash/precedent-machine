"""Stream a CSV snapshot from stdin as JSON records for the local match preview."""
import csv
import io
import json
import sys

csv.field_size_limit(sys.maxsize)
reader = csv.reader(io.TextIOWrapper(sys.stdin.buffer, encoding="utf-8-sig", newline=""), strict=True)
header = next(reader, [])
if not header or any(not key.strip() for key in header) or len(header) != len(set(header)):
    sys.exit("CSV requires distinct nonempty column headers")
missing = sorted(set(sys.argv[1:]).difference(header))
if missing:
    sys.exit("Missing configured CSV headers: " + json.dumps(missing, ensure_ascii=False))
for row in reader:
    if not row:
        continue
    if len(row) != len(header):
        sys.exit(f"CSV record ending on line {reader.line_num} has the wrong number of fields")
    print(json.dumps(dict(zip(header, row)), ensure_ascii=False))
