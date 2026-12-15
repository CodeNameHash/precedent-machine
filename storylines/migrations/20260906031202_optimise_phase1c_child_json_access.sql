do $migration$
declare
  installer regprocedure := 'public.storyline_install_child_workspace(text,text,bigint,text,text,jsonb,text,text,text,jsonb)'::regprocedure;
  definition text;
  changed text;
  declaration_anchor constant text := E'\n  child_document_ids_json text;';
  begin_anchor constant text := E'begin\n  select * into parent_row';
begin
  select pg_get_functiondef(installer) into definition;
  if (length(definition) - length(replace(definition, declaration_anchor, '')))
      / length(declaration_anchor) <> 1
    or (length(definition) - length(replace(definition, begin_anchor, '')))
      / length(begin_anchor) <> 1
    or definition like '%  child_analysis_snapshot jsonb;%'
    or definition like '%  child_documents jsonb;%'
    or definition like '%  child_source_units jsonb;%'
    or definition like '%  child_candidates jsonb;%'
    or definition like '%  child_occurrences jsonb;%'
    or definition like '%  child_revisions jsonb;%'
    or definition like '%  child_unresolved_references jsonb;%'
    or definition like '%  child_processed_source_unit_ids jsonb;%'
    or definition not like '%p_child_state #> ''{analysis_snapshot,source_units}''%'
    or definition not like '%p_child_state #> ''{analysis_snapshot,candidates}''%'
    or definition not like '%p_child_state #> ''{analysis_snapshot,occurrences}''%'
    or definition not like '%p_child_state #> ''{analysis_snapshot,revisions}''%' then
    raise exception 'PHASE1C_INSTALLER_DEFINITION_UNEXPECTED';
  end if;

  changed := replace(definition, declaration_anchor,
    E'\n  child_document_ids_json text;
  child_analysis_snapshot jsonb;
  child_documents jsonb;
  child_source_units jsonb;
  child_candidates jsonb;
  child_occurrences jsonb;
  child_revisions jsonb;
  child_unresolved_references jsonb;
  child_processed_source_unit_ids jsonb;');
  changed := replace(changed, begin_anchor, E'begin\n'
    || E'  child_analysis_snapshot := p_child_state -> ''analysis_snapshot'';\n'
    || E'  child_documents := child_analysis_snapshot -> ''documents'';\n'
    || E'  child_source_units := child_analysis_snapshot -> ''source_units'';\n'
    || E'  child_candidates := child_analysis_snapshot -> ''candidates'';\n'
    || E'  child_occurrences := child_analysis_snapshot -> ''occurrences'';\n'
    || E'  child_revisions := child_analysis_snapshot -> ''revisions'';\n'
    || E'  child_unresolved_references := coalesce(child_analysis_snapshot -> ''unresolved_references'', ''[]''::jsonb);\n'
    || E'  child_processed_source_unit_ids := child_analysis_snapshot #> ''{execution_coverage,processed_source_unit_ids}'';\n\n'
    || E'  select * into parent_row');

  changed := replace(changed, 'p_child_state #> ''{analysis_snapshot,execution_coverage,processed_source_unit_ids}''',
    'child_processed_source_unit_ids');
  changed := replace(changed, 'coalesce(p_child_state #> ''{analysis_snapshot,unresolved_references}'', ''[]''::jsonb)',
    'child_unresolved_references');
  changed := replace(changed, 'p_child_state #> ''{analysis_snapshot,documents}''', 'child_documents');
  changed := replace(changed, 'p_child_state #> ''{analysis_snapshot,source_units}''', 'child_source_units');
  changed := replace(changed, 'p_child_state #> ''{analysis_snapshot,candidates}''', 'child_candidates');
  changed := replace(changed, 'p_child_state #> ''{analysis_snapshot,occurrences}''', 'child_occurrences');
  changed := replace(changed, 'p_child_state #> ''{analysis_snapshot,revisions}''', 'child_revisions');
  changed := replace(changed, 'p_child_state #> ''{analysis_snapshot}''', 'child_analysis_snapshot');

  if changed = definition
    or changed like '%p_child_state #> ''{analysis_snapshot,source_units}''%'
    or changed like '%p_child_state #> ''{analysis_snapshot,candidates}''%'
    or changed like '%p_child_state #> ''{analysis_snapshot,occurrences}''%'
    or changed like '%p_child_state #> ''{analysis_snapshot,revisions}''%' then
    raise exception 'PHASE1C_INSTALLER_OPTIMISATION_INCOMPLETE';
  end if;
  execute changed;
end;
$migration$;

revoke all on function public.storyline_install_child_workspace(text, text, bigint, text, text, jsonb, text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.storyline_install_child_workspace(text, text, bigint, text, text, jsonb, text, text, text, jsonb)
  to service_role;
