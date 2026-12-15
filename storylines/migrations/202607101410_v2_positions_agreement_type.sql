-- Positions layer follow-up: documentation events carry the extractor's
-- agreement_type (v0.4.0 "documentation verbs x agreement_type"). Span
-- language stays the R3 classifier's primary signal; this column preserves
-- the extraction-time reading for lineage assembly and the exporter.
alter table events add column if not exists agreement_type text;
alter table events drop constraint if exists events_agreement_type_valid;
alter table events add constraint events_agreement_type_valid
  check (agreement_type is null or agreement_type in
    ('merger_agreement', 'nda', 'exclusivity', 'process_letter', 'disclosure_letter',
     'voting_support', 'financing_commitment', 'cvr_agreement', 'other'));
