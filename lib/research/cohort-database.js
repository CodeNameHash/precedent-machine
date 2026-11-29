'use strict';

// The supplied export is a transaction-level selection of public biopharma
// targets. Authenticate the selection by its own record identity (parties and
// date as well as the export key); a shared acquirer grants no membership.
// These views exist on this reader only. Archived tables and original bytes
// remain available to the operator for reconciliation or a wider future site.
function openCohortDatabase(filename) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(filename, { readOnly: true });
  try {
    db.exec(`
      BEGIN;
      CREATE TEMP TABLE cohort_ids (id TEXT PRIMARY KEY) WITHOUT ROWID;
      INSERT INTO cohort_ids
        SELECT d.id
          FROM main.deals d JOIN main.source_records s
            ON s.collection='deals' AND s.record_key=d.id
           AND json_extract(s.record,'$.target')=d.target
           AND json_extract(s.record,'$.acquirer')=d.buyer
           AND json_extract(s.record,'$.ann')=d.announced;
      CREATE TEMP VIEW deals AS
        SELECT d.* FROM main.deals d JOIN cohort_ids c ON c.id=d.id;
      CREATE TEMP VIEW facts AS
        SELECT f.* FROM main.facts f JOIN cohort_ids c ON c.id=f.deal_id;
      CREATE TEMP VIEW evidence AS
        SELECT e.* FROM main.evidence e JOIN facts f ON f.id=e.fact_id;

    `);
    // Older pinned snapshots predate native agreement text. Only expose an
    // archived document or section through a selected transaction identity.
    for (const name of ['research_agreements', 'research_agreement_sections']) {
      if (db.prepare("SELECT 1 FROM main.sqlite_master WHERE type='table' AND name=?").get(name)) {
        db.exec(`CREATE TEMP VIEW ${name} AS SELECT a.* FROM main.${name} a JOIN cohort_ids c ON c.id=a.deal_id`);
      }
    }
    db.exec('PRAGMA query_only=ON');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

module.exports = { openCohortDatabase };
