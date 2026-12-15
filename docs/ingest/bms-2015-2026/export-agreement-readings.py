"""Attach the quoted BMS draft findings to matching private seed deals.

Usage: python export-agreement-readings.py /path/to/seed.sqlite /path/to/bms-prep > readings.json
Supply readings.json as an --evidence input when rebuilding the seed store.
"""
import argparse
import csv
import hashlib
import json
from pathlib import Path
import sqlite3

COHORT = Path(__file__).resolve().parent
BUYER = "Bristol-Myers Squibb Company"


def read_findings(path):
    findings = {}
    for line in path.read_text().splitlines():
        if line.startswith("| "):
            topic, value, _ = [cell.strip() for cell in line.strip("|").split("|")]
            if topic != "Term":
                findings[topic] = value
    return findings


def verified_location(entry, source):
    offsets = []
    for start, end in entry["spans"]:
        if start < 0 or end <= start or source[start:end].decode("utf-8") != entry["text"]:
            raise ValueError(f'Quote mismatch in {entry["topic"]} at {start}:{end}')
        offsets.append(f"{start}–{end}")
    if not offsets:
        raise ValueError("Missing quote offsets")
    return f'{entry["locator"]} · UTF-8 bytes {", ".join(offsets)}'


def observations(db, prep):
    sources = json.loads((COHORT / "evidence-index.json").read_text())["deals"]
    by_url = {source["url"]: source for source in sources}
    with (COHORT / "acquisitions.csv").open() as handle:
        inventory = list(csv.DictReader(handle))
    records = []
    for row in inventory:
        if not row["deal_terms_draft"]:
            continue
        target, date = row["target"], row["announced"]
        matches = db.execute("SELECT id FROM deals WHERE target=? AND buyer=? AND announced=?",
                             (target, BUYER, date)).fetchall()
        if not matches:
            continue
        if len(matches) != 1:
            raise ValueError(f"Ambiguous seed deal for {target} on {date}")
        indexed = by_url[row["agreement_url"]]
        source = (prep / indexed["deal"] / "canonical.txt").read_bytes()
        digest = hashlib.sha256(source).hexdigest()
        if digest != indexed["canonical_text_sha256"]:
            raise ValueError(f"Canonical source changed for {target}")
        findings = read_findings(COHORT / row["deal_terms_draft"])
        grouped = {}
        for entry in indexed["excerpts"]:
            topic = entry["topic"]
            if indexed["deal"] == "karuna-therapeutics" and topic == "End date during a specific-enforcement action":
                topic = "End date"
            grouped.setdefault(topic, []).append((entry["text"], verified_location(entry, source)))
        for topic, citations in grouped.items():
            records.append(dict(dealId=matches[0][0], target=target, buyer=BUYER, announced=date,
                                label="Agreement wording · " + topic, value=findings[topic],
                                comparison="supplement", sourceName="Signed SEC agreement · draft legal reading",
                                url=indexed["url"], quote=citations[0][0], verbatim=citations[0][0],
                                location=citations[0][1],
                                additionalPassages=[dict(url=indexed["url"], verbatim=q, location=loc)
                                                    for q, loc in citations[1:]],
                                note=f"Draft for lawyer review. Quoted spans checked against canonical SHA-256 {digest}."))
    return records


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    parser.add_argument("prepared", type=Path)
    args = parser.parse_args()
    with sqlite3.connect(args.database.resolve().as_uri() + "?mode=ro", uri=True) as connection:
        print(json.dumps(observations(connection, args.prepared), ensure_ascii=False, indent=2))
