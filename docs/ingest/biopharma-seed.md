# Biopharma precedent research

The Deal Terms index links to **Seed research** when the server has a private research database configured. Browse the deals, open a deal’s fields and expand its evidence. The workbook cell or sheet row identifies the supplied value. For backup-only details the location identifies the JSON collection, deal key and field. The database retains the three original files and their SHA-256 hashes.

## Build and serve

Use Python 3.9+ with `openpyxl` and Node 22.13+ or 24. Place the three exports in a private directory outside the checkout. Create the output directory with permissions appropriate for the supplied material.

```sh
python3 scripts/registry/import-biopharma-seed.py \
  --workbook /private/input/precedents.xlsx \
  --backup /private/input/backup.json \
  --snapshot /private/input/snapshot.html \
  --evidence /private/research/observations.json \
  --links /private/research/product-links.json \
  --output /private/research/precedents.sqlite
SEED_RESEARCH_DATABASE=/private/research/precedents.sqlite npm run dev
```

The database path is server-only. The application uses its existing session authentication. Set its normal login credentials and session secret when serving locally. Visit `/research/seed`. Set the path before building to include the index link on a production build. Rebuilding from the same full set of inputs replaces the private SQLite file atomically. Each successful build checks source identities and database integrity before it becomes visible.

The supported export format is `pw-biopharma-precedents/1`. The importer compares the JSON and HTML collections and checks the workbook’s deal IDs, both parties and announcement dates against the backup. Their export times can differ. An HTML snapshot is read as data. Workbook formulas and formatting remain in the archived original, while sheet rows in SQLite contain cached values. Missing values stay in the preserved source rows and add no observation to the searchable view.

## Add research

Supply zero or more `--evidence` files. Each contains a JSON array. The database preserves the input bytes and SHA-256 for each distinct evidence or link file in `research_inputs`. Every item needs the exact workbook `dealId`, `target` and `buyer`. Supply `announced` for date checking. Use `label` for the exact header being compared or a descriptive name for an additional finding. Give `value` as display text, plus `sourceName`, an HTTPS `url`, and `location` naming a section, page or other precise locator. Optional `quote` and `note` appear alongside the observation.

- `same` in `comparison` requires an existing field with the same displayed value. Check the unit, timing, payor, valuation basis and source identity before submitting it.
- `different` attaches the competing value to the existing field and opens a conflict. The supplied value remains visible.
- `supplement` adds a new observation with its own source. This includes a newly sourced answer to an empty workbook field or a distinct cash component, remedy or obligation.

Supplied checks and independent evidence have separate provenance. A later explicit correction in the workbook can close a historical difference and retains the earlier values. A source-reported open difference survives a new matching observation. Identical collections in the JSON backup and HTML snapshot are one export lineage. An agreement reading keeps its author’s draft status and cited text.

An optional `--links` file contains a JSON array of records with the same deal identity fields and a `links` array of `{ "label": "Sale Process", "url": "/storylines/deals/…" }`. Use the specific registered reading and revision. A buyer in a competing bid has its own deal identity.

## Compare deals and open a field's source

Open **Compare terms** from the research directory. Select a premium benchmark, filter by year, target or buyer, deal status, or adviser role and firm. The table retains separate bids on the same target. Its median counts the numeric values for the selected benchmark and omits disputed and missing values. Each populated cell opens the underlying field. Independently sourced adviser names can fill an empty source field and retain their provenance.

To deliver an offline copy from a completed import, export the SQLite database to a private destination. The resulting HTML embeds deal and field data and can be opened in a browser without a running application. Its public evidence links require internet access when opened.

```sh
python3 scripts/registry/export-seed-explorer.py \
  --database /private/research/precedents.sqlite \
  --output /private/research/precedents.html
```

For the seven BMS agreements, the [agreement reader](bms-2015-2026/export-agreement-readings.py) emits draft observations for matched seed deals. It verifies the canonical document hash and each cited UTF-8 byte range before emitting the wording, summary and source location. Pass the resulting JSON as an additional evidence input.

## Serve an owner-only production copy

Use the product project's `public.seed_research_parts` table. Each snapshot is a single gzip stream of the SQLite bytes. Split that stream into chunks of at most 262,144 bytes, in order from part 0 through 127 at most. Give every part the lowercase SHA-256 of the uncompressed file. Use the administrative connection to insert each part once. For a retry, compare any existing part with the same key and skip it only if its bytes match.

Configure `SEED_RESEARCH_SNAPSHOT_SHA256`, `SEED_RESEARCH_PROJECT_REF` and `SEED_RESEARCH_OWNER_SUB` on the intended deployment. The deployment needs its existing explicit server-only product URL and secret key. The reader checks that URL against the selected project, reads its pinned snapshot with the service role, verifies the reconstructed SQLite bytes and caches them in a private temporary directory. The limit is 32 MiB compressed and 96 MiB uncompressed. A failed read remains retryable. The service role can only read this table. The signed application session must match the owner subject. A local SQLite path continues to support private development.

Rollback selects a previously verified snapshot hash. Leave historical rows in place for consumers still pinned to those hashes.

## Research on the engine branch

On the engine branch, the configured research owner’s bare home URL opens the biopharma directory. Use `/?workspace=corpus` for the original corpus index. Deal Terms workers, review tools, saved URLs with query parameters and Sale Process continue to use their existing routes and databases. The deployment-specific route selection for the standalone biopharma site lives on its release branch.
